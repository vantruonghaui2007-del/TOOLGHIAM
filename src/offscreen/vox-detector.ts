import type { RecordMode, VoxPhase, VoxSettings } from '../shared/types';

export type VoxAction =
  | { type: 'start-clip' }
  | { type: 'pause-clip' }
  | { type: 'resume-clip' }
  | { type: 'finalize-clip'; durationMs: number }
  | { type: 'discard-clip'; reason: 'too-short' };

export interface VoxSnapshot {
  phase: VoxPhase;
  elapsedMs: number;
  silenceRemainingMs: number | null;
}

/**
 * Máy trạng thái phát hiện âm thanh (VOX) thuần túy, dễ kiểm thử unit test.
 * Hỗ trợ:
 * - Chế độ VOX: tự động bắt đầu ghi khi âm thanh vượt ngưỡng >= minSoundMs,
 *   tự tách clip (hoặc tạm dừng) khi im lặng >= silenceTimeoutMs,
 *   và tự loại bỏ clip quá ngắn (< minClipDurationMs) để tránh tiếng click/bíp rác.
 * - Chế độ Manual: ghi liên tục cho tới khi người dùng dừng hoặc tách clip thủ công.
 */
export class VoxDetector {
  private phase: VoxPhase = 'idle';
  private recordMode: RecordMode = 'vox';
  private settings: VoxSettings;

  private soundStartMs: number | null = null;
  private silenceStartMs: number | null = null;
  private lastResumeMs: number | null = null;
  private accumulatedActiveMs = 0;

  constructor(settings: VoxSettings) {
    this.settings = { ...settings };
  }

  public updateSettings(next: VoxSettings): void {
    this.settings = { ...next };
  }

  public start(mode: RecordMode, nowMs: number): VoxAction[] {
    this.recordMode = mode;
    this.resetClipTimers();
    if (mode === 'manual') {
      this.phase = 'recording';
      this.lastResumeMs = nowMs;
      return [{ type: 'start-clip' }];
    }
    this.phase = 'standby';
    return [];
  }

  public tick(currentDb: number, nowMs: number): VoxAction[] {
    if (this.phase === 'idle') return [];
    if (this.recordMode === 'manual') return [];

    const isLoud = currentDb >= this.settings.thresholdDb;

    if (this.phase === 'standby') {
      if (isLoud) {
        if (this.soundStartMs === null) {
          this.soundStartMs = nowMs;
        }
        if (nowMs - this.soundStartMs >= this.settings.minSoundMs) {
          this.phase = 'recording';
          this.soundStartMs = null;
          this.silenceStartMs = null;
          this.accumulatedActiveMs = 0;
          this.lastResumeMs = nowMs;
          return [{ type: 'start-clip' }];
        }
      } else {
        this.soundStartMs = null;
      }
      return [];
    }

    if (this.phase === 'recording') {
      if (!isLoud) {
        this.phase = 'silence-countdown';
        this.silenceStartMs = nowMs;
      }
      return [];
    }

    if (this.phase === 'silence-countdown') {
      if (isLoud) {
        this.phase = 'recording';
        this.silenceStartMs = null;
        return [];
      }

      const silenceElapsed = this.silenceStartMs !== null ? nowMs - this.silenceStartMs : 0;
      if (silenceElapsed >= this.settings.silenceTimeoutMs) {
        // Tính thời lượng phần có âm thanh thực tế (không tính đuôi im lặng cuối cùng)
        const activeSegmentMs =
          this.lastResumeMs !== null && this.silenceStartMs !== null
            ? Math.max(0, this.silenceStartMs - this.lastResumeMs)
            : 0;
        const effectiveActiveMs = this.accumulatedActiveMs + activeSegmentMs;

        if (this.settings.silenceAction === 'split') {
          this.phase = 'standby';
          this.resetClipTimers();
          if (effectiveActiveMs < this.settings.minClipDurationMs) {
            return [{ type: 'discard-clip', reason: 'too-short' }];
          }
          // Giữ lại thêm một chút đệm nhẹ (~400ms) cho thời lượng hiển thị tự nhiên
          return [{ type: 'finalize-clip', durationMs: effectiveActiveMs + 400 }];
        }

        // Chế độ 'pause': tạm dừng MediaRecorder, giữ nguyên clip để nối tiếp khi có tiếng lại
        this.accumulatedActiveMs = effectiveActiveMs;
        this.lastResumeMs = null;
        this.silenceStartMs = null;
        this.soundStartMs = null;
        this.phase = 'paused';
        return [{ type: 'pause-clip' }];
      }
      return [];
    }

    if (this.phase === 'paused') {
      if (isLoud) {
        if (this.soundStartMs === null) {
          this.soundStartMs = nowMs;
        }
        if (nowMs - this.soundStartMs >= this.settings.minSoundMs) {
          this.phase = 'recording';
          this.soundStartMs = null;
          this.silenceStartMs = null;
          this.lastResumeMs = nowMs;
          return [{ type: 'resume-clip' }];
        }
      } else {
        this.soundStartMs = null;
      }
    }

    return [];
  }

  public toggleManualPause(nowMs: number): VoxAction[] {
    if (this.phase === 'recording' || this.phase === 'silence-countdown') {
      if (this.lastResumeMs !== null) {
        this.accumulatedActiveMs += Math.max(0, nowMs - this.lastResumeMs);
      }
      this.lastResumeMs = null;
      this.silenceStartMs = null;
      this.phase = 'paused';
      return [{ type: 'pause-clip' }];
    }
    if (this.phase === 'paused') {
      this.lastResumeMs = nowMs;
      this.silenceStartMs = null;
      this.phase = 'recording';
      return [{ type: 'resume-clip' }];
    }
    return [];
  }

  /**
   * Người dùng chủ động chốt clip hiện tại ngay lập tức và sẵn sàng cho clip tiếp theo.
   */
  public forceSplit(nowMs: number): VoxAction[] {
    if (
      this.phase !== 'recording' &&
      this.phase !== 'silence-countdown' &&
      this.phase !== 'paused'
    ) {
      return [];
    }
    const durationMs = this.computeElapsedMs(nowMs);
    this.resetClipTimers();

    if (this.recordMode === 'manual') {
      this.phase = 'recording';
      this.lastResumeMs = nowMs;
      return [{ type: 'finalize-clip', durationMs }, { type: 'start-clip' }];
    }

    this.phase = 'standby';
    return [{ type: 'finalize-clip', durationMs }];
  }

  /**
   * Dừng toàn bộ phiên giám sát / ghi âm.
   */
  public stop(nowMs: number): VoxAction[] {
    const actions: VoxAction[] = [];
    if (
      this.phase === 'recording' ||
      this.phase === 'silence-countdown' ||
      this.phase === 'paused'
    ) {
      const durationMs = this.computeElapsedMs(nowMs);
      const minThreshold = this.recordMode === 'vox' ? this.settings.minClipDurationMs : 300;
      if (durationMs >= minThreshold) {
        actions.push({ type: 'finalize-clip', durationMs });
      } else {
        actions.push({ type: 'discard-clip', reason: 'too-short' });
      }
    }
    this.phase = 'idle';
    this.resetClipTimers();
    return actions;
  }

  public getSnapshot(nowMs: number): VoxSnapshot {
    const silenceRemainingMs =
      this.phase === 'silence-countdown' && this.silenceStartMs !== null
        ? Math.max(0, this.settings.silenceTimeoutMs - (nowMs - this.silenceStartMs))
        : null;

    return {
      phase: this.phase,
      elapsedMs: this.computeElapsedMs(nowMs),
      silenceRemainingMs,
    };
  }

  private computeElapsedMs(nowMs: number): number {
    if (this.phase === 'idle' || this.phase === 'standby') return 0;
    if (this.phase === 'paused' || this.lastResumeMs === null) {
      return this.accumulatedActiveMs;
    }
    return this.accumulatedActiveMs + Math.max(0, nowMs - this.lastResumeMs);
  }

  private resetClipTimers(): void {
    this.soundStartMs = null;
    this.silenceStartMs = null;
    this.lastResumeMs = null;
    this.accumulatedActiveMs = 0;
  }
}
