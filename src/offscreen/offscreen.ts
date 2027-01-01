import {
  appendClipChunk,
  createClip,
  discardClip,
  finalizeClip,
  recoverIncompleteClips,
} from '../shared/db';
import {
  DEFAULT_VOX_SETTINGS,
  INITIAL_RECORDER_STATUS,
  type AudioClip,
  type OffscreenRequest,
  type RecorderStatus,
  type RecordMode,
  type RuntimeBroadcast,
  type VoxSettings,
} from '../shared/types';
import { createId } from '../shared/utils';
import { AudioMixer } from './audio-mixer';
import { VoxDetector, type VoxAction } from './vox-detector';

interface ActiveClipRecorder {
  clipId: string;
  recorder: MediaRecorder;
  seq: number;
  totalBytes: number;
  writeChain: Promise<void>;
  stopPromise: Promise<void>;
  resolveStop: () => void;
}

class OffscreenRecordingEngine {
  private mixer = new AudioMixer();
  private detector = new VoxDetector(DEFAULT_VOX_SETTINGS);
  private mixedStream: MediaStream | null = null;
  private activeClip: ActiveClipRecorder | null = null;

  private tickTimer: number | null = null;
  private lastBroadcastMs = 0;
  private clipCounter = 0;
  private status: RecorderStatus = { ...INITIAL_RECORDER_STATUS };
  private actionQueue: Promise<void> = Promise.resolve();

  constructor() {
    void recoverIncompleteClips().catch(() => {});
  }

  public async start(params: {
    streamId: string | null;
    tabId: number | null;
    tabTitle: string;
    tabUrl: string;
    sessionId: string;
    recordMode: RecordMode;
    settings: VoxSettings;
  }): Promise<RecorderStatus> {
    await this.stop();

    this.status = {
      ...INITIAL_RECORDER_STATUS,
      recordMode: params.recordMode,
      activeTabId: params.tabId,
      activeTabTitle: params.tabTitle,
      activeTabUrl: params.tabUrl,
      activeSessionId: params.sessionId,
      settings: { ...params.settings },
      error: null,
    };
    this.clipCounter = 0;
    this.detector.updateSettings(params.settings);

    try {
      this.mixedStream = await this.mixer.init(params.streamId, params.settings);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể khởi tạo nguồn âm thanh.';
      this.status.error = msg;
      this.status.phase = 'idle';
      this.broadcastStatus(true);
      this.broadcast({ type: 'OFFSCREEN_ERROR', error: msg });
      throw new Error(msg);
    }

    const now = Date.now();
    const initialActions = this.detector.start(params.recordMode, now);
    await this.enqueueActions(initialActions);

    this.syncStatusFromDetector(now, -100);
    this.broadcastStatus(true);

    this.tickTimer = window.setInterval(() => {
      this.onTick();
    }, 50);

    return this.getStatus();
  }

  public async stop(): Promise<RecorderStatus> {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    const now = Date.now();
    const actions = this.detector.stop(now);
    await this.enqueueActions(actions);

    this.mixer.dispose();
    this.mixedStream = null;

    this.status = {
      ...this.status,
      phase: 'idle',
      activeTabId: null,
      activeTabTitle: '',
      activeTabUrl: '',
      currentClipId: null,
      currentClipElapsedMs: 0,
      silenceRemainingMs: null,
      currentDb: -100,
    };
    this.broadcastStatus(true);
    return this.getStatus();
  }

  public async forceSplit(): Promise<RecorderStatus> {
    const now = Date.now();
    const actions = this.detector.forceSplit(now);
    await this.enqueueActions(actions);
    this.syncStatusFromDetector(now, this.mixer.getCurrentDb());
    this.broadcastStatus(true);
    return this.getStatus();
  }

  public async togglePause(): Promise<RecorderStatus> {
    const now = Date.now();
    const actions = this.detector.toggleManualPause(now);
    await this.enqueueActions(actions);
    this.syncStatusFromDetector(now, this.mixer.getCurrentDb());
    this.broadcastStatus(true);
    return this.getStatus();
  }

  public updateSettings(settings: VoxSettings): RecorderStatus {
    this.status.settings = { ...settings };
    this.detector.updateSettings(settings);
    this.mixer.updateSettings(settings);
    this.broadcastStatus(true);
    return this.getStatus();
  }

  public getStatus(): RecorderStatus {
    return { ...this.status, settings: { ...this.status.settings } };
  }

  private onTick(): void {
    const now = Date.now();
    if (!this.mixer.isActive()) {
      void this.stop();
      return;
    }

    const db = this.mixer.getCurrentDb();
    const prevPhase = this.status.phase;
    const actions = this.detector.tick(db, now);
    if (actions.length > 0) {
      void this.enqueueActions(actions);
    }

    this.syncStatusFromDetector(now, db);
    const phaseChanged = prevPhase !== this.status.phase;
    if (phaseChanged || now - this.lastBroadcastMs >= 100) {
      this.broadcastStatus(phaseChanged);
    }
  }

  private syncStatusFromDetector(now: number, currentDb: number): void {
    const snap = this.detector.getSnapshot(now);
    this.status.phase = snap.phase;
    this.status.currentClipElapsedMs = snap.elapsedMs;
    this.status.silenceRemainingMs = snap.silenceRemainingMs;
    this.status.currentDb = Math.round(currentDb * 10) / 10;
  }

  private enqueueActions(actions: VoxAction[]): Promise<void> {
    for (const action of actions) {
      this.actionQueue = this.actionQueue
        .then(() => this.handleAction(action))
        .catch((err) => {
          console.error('[VoxStudy Offscreen] Action error:', err);
        });
    }
    return this.actionQueue;
  }

  private async handleAction(action: VoxAction): Promise<void> {
    switch (action.type) {
      case 'start-clip':
        await this.startNewClipRecorder();
        break;
      case 'pause-clip':
        if (this.activeClip && this.activeClip.recorder.state === 'recording') {
          this.activeClip.recorder.pause();
        }
        break;
      case 'resume-clip':
        if (this.activeClip && this.activeClip.recorder.state === 'paused') {
          this.activeClip.recorder.resume();
        }
        break;
      case 'finalize-clip':
        await this.finishActiveClip(false, action.durationMs);
        break;
      case 'discard-clip':
        await this.finishActiveClip(true, 0);
        break;
    }
  }

  private pickSupportedMimeType(): string {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
    ];
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
    return '';
  }

  private async startNewClipRecorder(): Promise<void> {
    if (!this.mixedStream || !this.status.activeSessionId) return;
    if (this.activeClip) {
      await this.finishActiveClip(false, this.status.currentClipElapsedMs);
    }

    const mimeType = this.pickSupportedMimeType();
    const clipId = createId('clip');
    const nextIndex = this.clipCounter + 1;

    const clip: AudioClip = {
      id: clipId,
      sessionId: this.status.activeSessionId,
      indexInSession: nextIndex,
      title: `Đoạn #${nextIndex}`,
      sourceTitle: this.status.activeTabTitle || 'Trang web',
      sourceUrl: this.status.activeTabUrl,
      mimeType: mimeType || 'audio/webm',
      durationMs: 0,
      sizeBytes: 0,
      createdAt: Date.now(),
      starred: false,
      note: '',
      sourceMode: this.status.settings.sourceMode,
      status: 'recording',
    };

    await createClip(clip);

    const recorder = new MediaRecorder(
      this.mixedStream,
      mimeType ? { mimeType, audioBitsPerSecond: 128000 } : { audioBitsPerSecond: 128000 },
    );

    let resolveStop!: () => void;
    const stopPromise = new Promise<void>((resolve) => {
      resolveStop = resolve;
    });

    const holder: ActiveClipRecorder = {
      clipId,
      recorder,
      seq: 0,
      totalBytes: 0,
      writeChain: Promise.resolve(),
      stopPromise,
      resolveStop,
    };

    recorder.ondataavailable = (event) => {
      if (!event.data || event.data.size === 0) return;
      const chunkSeq = holder.seq++;
      const chunkBlob = event.data;
      holder.totalBytes += chunkBlob.size;
      holder.writeChain = holder.writeChain.then(async () => {
        const buffer = await chunkBlob.arrayBuffer();
        await appendClipChunk(clipId, chunkSeq, buffer);
      });
    };

    recorder.onstop = () => {
      holder.resolveStop();
    };

    this.activeClip = holder;
    this.status.currentClipId = clipId;
    recorder.start(1000);
    this.broadcastStatus(true);
  }

  private async finishActiveClip(discard: boolean, durationMs: number): Promise<void> {
    const holder = this.activeClip;
    if (!holder) return;
    this.activeClip = null;
    this.status.currentClipId = null;

    if (holder.recorder.state !== 'inactive') {
      holder.recorder.stop();
      await holder.stopPromise;
    }

    // Đảm bảo mọi chunk cuối cùng đã được ghi xong vào IndexedDB
    await holder.writeChain;

    if (discard || holder.totalBytes === 0) {
      await discardClip(holder.clipId);
      this.broadcastStatus(true);
      return;
    }

    this.clipCounter += 1;
    const saved = await finalizeClip(holder.clipId, durationMs, holder.totalBytes);
    this.status.clipsCapturedInSession = this.clipCounter;
    if (saved) {
      this.broadcast({ type: 'CLIP_SAVED', clip: saved });
    }
    this.broadcastStatus(true);
  }

  private broadcastStatus(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastBroadcastMs < 90) return;
    this.lastBroadcastMs = now;
    this.broadcast({ type: 'RECORDER_STATUS_UPDATE', status: this.getStatus() });
  }

  private broadcast(message: RuntimeBroadcast): void {
    chrome.runtime.sendMessage(message).catch(() => {
      // Không có listener đang mở (VD popup đang đóng) — bỏ qua an toàn.
    });
  }
}

const engine = new OffscreenRecordingEngine();

chrome.runtime.onMessage.addListener((message: OffscreenRequest, _sender, sendResponse) => {
  if (!message || typeof message !== 'object' || !('type' in message)) return false;

  switch (message.type) {
    case 'OFFSCREEN_PING':
      sendResponse({ ok: true, status: engine.getStatus() });
      return false;

    case 'OFFSCREEN_START':
      engine
        .start({
          streamId: message.streamId,
          tabId: message.tabId,
          tabTitle: message.tabTitle,
          tabUrl: message.tabUrl,
          sessionId: message.sessionId,
          recordMode: message.recordMode,
          settings: message.settings,
        })
        .then((status) => sendResponse({ ok: true, status }))
        .catch((err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Lỗi khởi chạy ghi âm.',
          }),
        );
      return true;

    case 'OFFSCREEN_STOP':
      engine
        .stop()
        .then((status) => sendResponse({ ok: true, status }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;

    case 'OFFSCREEN_FORCE_SPLIT':
      engine
        .forceSplit()
        .then((status) => sendResponse({ ok: true, status }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;

    case 'OFFSCREEN_TOGGLE_PAUSE':
      engine
        .togglePause()
        .then((status) => sendResponse({ ok: true, status }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;

    case 'OFFSCREEN_UPDATE_SETTINGS':
      sendResponse({ ok: true, status: engine.updateSettings(message.settings) });
      return false;

    default:
      return false;
  }
});
