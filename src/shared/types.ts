export type AudioSourceMode = 'tab' | 'tab-mic' | 'mic';
export type SilenceAction = 'split' | 'pause';
export type RecordMode = 'vox' | 'manual';
export type VoxPhase = 'idle' | 'standby' | 'recording' | 'silence-countdown' | 'paused';

export interface VoxSettings {
  /** Ngưỡng phát hiện âm thanh tính theo dB (mặc định -45 dB). */
  thresholdDb: number;
  /** Thời gian âm thanh liên tục tối thiểu (ms) để bắt đầu ghi (tránh nhiễu thoáng qua). */
  minSoundMs: number;
  /** Thời gian im lặng (ms) để tự chốt/tách clip hoặc tạm dừng. */
  silenceTimeoutMs: number;
  /** Thời lượng tối thiểu của 1 clip (ms); ngắn hơn sẽ tự bỏ qua (tránh tiếng click/bíp). */
  minClipDurationMs: number;
  /** Hành vi khi hết thời gian im lặng: tách thành clip mới hoặc tạm dừng gộp 1 file. */
  silenceAction: SilenceAction;
  /** Nguồn âm thanh: chỉ Tab (mặc định cho Listening), Tab + Mic, hoặc Chỉ Mic (Speaking). */
  sourceMode: AudioSourceMode;
  /** Tắt tiếng phát ra loa của tab trong khi ghi (mặc định false để vẫn nghe bài bình thường). */
  muteTabPlayback: boolean;
  /** Âm lượng đầu vào Tab (0.0 -> 1.5). */
  tabVolume: number;
  /** Âm lượng đầu vào Mic (0.0 -> 1.5). */
  micVolume: number;
}

export const DEFAULT_VOX_SETTINGS: VoxSettings = {
  thresholdDb: -45,
  minSoundMs: 120,
  silenceTimeoutMs: 3500,
  minClipDurationMs: 1500,
  silenceAction: 'split',
  sourceMode: 'tab',
  muteTabPlayback: false,
  tabVolume: 1.0,
  micVolume: 1.0,
};

export interface StudySession {
  id: string;
  title: string;
  sourceUrl: string;
  sourceHost: string;
  createdAt: number;
  updatedAt: number;
}

export interface AudioClip {
  id: string;
  sessionId: string;
  indexInSession: number;
  title: string;
  sourceTitle: string;
  sourceUrl: string;
  mimeType: string;
  durationMs: number;
  sizeBytes: number;
  createdAt: number;
  starred: boolean;
  note: string;
  sourceMode: AudioSourceMode;
  status: 'recording' | 'complete';
}

export interface AudioChunkRecord {
  id?: number;
  clipId: string;
  seq: number;
  data: ArrayBuffer;
}

export interface RecorderStatus {
  phase: VoxPhase;
  recordMode: RecordMode;
  activeTabId: number | null;
  activeTabTitle: string;
  activeTabUrl: string;
  activeSessionId: string | null;
  currentClipId: string | null;
  currentClipElapsedMs: number;
  silenceRemainingMs: number | null;
  clipsCapturedInSession: number;
  currentDb: number;
  settings: VoxSettings;
  error: string | null;
}

export const INITIAL_RECORDER_STATUS: RecorderStatus = {
  phase: 'idle',
  recordMode: 'vox',
  activeTabId: null,
  activeTabTitle: '',
  activeTabUrl: '',
  activeSessionId: null,
  currentClipId: null,
  currentClipElapsedMs: 0,
  silenceRemainingMs: null,
  clipsCapturedInSession: 0,
  currentDb: -100,
  settings: { ...DEFAULT_VOX_SETTINGS },
  error: null,
};

export interface AudibleTabInfo {
  id: number;
  title: string;
  url: string;
  favIconUrl?: string;
  audible: boolean;
  active: boolean;
}

export type ExportFormat = 'webm' | 'wav' | 'mp3';

export type BackgroundRequest =
  | { type: 'BG_GET_STATUS' }
  | { type: 'BG_START_WATCH'; tabId?: number; recordMode: RecordMode; settings: VoxSettings }
  | { type: 'BG_STOP_WATCH' }
  | { type: 'BG_FORCE_SPLIT_CLIP' }
  | { type: 'BG_TOGGLE_PAUSE' }
  | { type: 'BG_UPDATE_SETTINGS'; settings: Partial<VoxSettings> }
  | { type: 'BG_LIST_AUDIBLE_TABS' }
  | { type: 'BG_FOCUS_TAB'; tabId: number }
  | { type: 'BG_OPEN_LIBRARY'; sessionId?: string }
  | { type: 'BG_OPEN_MIC_PERMISSIONS' };

export type OffscreenRequest =
  | {
      type: 'OFFSCREEN_START';
      streamId: string | null;
      tabId: number | null;
      tabTitle: string;
      tabUrl: string;
      sessionId: string;
      recordMode: RecordMode;
      settings: VoxSettings;
    }
  | { type: 'OFFSCREEN_STOP' }
  | { type: 'OFFSCREEN_FORCE_SPLIT' }
  | { type: 'OFFSCREEN_TOGGLE_PAUSE' }
  | { type: 'OFFSCREEN_UPDATE_SETTINGS'; settings: VoxSettings }
  | { type: 'OFFSCREEN_PING' };

export type RuntimeBroadcast =
  | { type: 'RECORDER_STATUS_UPDATE'; status: RecorderStatus }
  | { type: 'CLIP_SAVED'; clip: AudioClip }
  | { type: 'OFFSCREEN_ERROR'; error: string };
