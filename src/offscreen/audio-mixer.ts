import type { VoxSettings } from '../shared/types';
import { calculateRmsDb } from '../shared/utils';

type TabCaptureConstraints = MediaStreamConstraints & {
  audio: {
    mandatory: {
      chromeMediaSource: 'tab';
      chromeMediaSourceId: string;
    };
  };
};

/**
 * Quản lý luồng âm thanh Tab và Micro bằng Web Audio API.
 * Đảm bảo âm thanh Tab luôn phát bình thường ra loa (trừ khi người dùng bật muteTabPlayback),
 * đồng thời cấp luồng đã trộn cho MediaRecorder và AnalyserNode để đo mức dB thời gian thực.
 */
export class AudioMixer {
  private audioContext: AudioContext | null = null;
  private tabStream: MediaStream | null = null;
  private micStream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private tabGain: GainNode | null = null;
  private micGain: GainNode | null = null;
  private playbackGain: GainNode | null = null;
  private timeDomainBuffer: Float32Array<ArrayBuffer> | null = null;

  public async init(streamId: string | null, settings: VoxSettings): Promise<MediaStream> {
    this.dispose();

    const ctx = new AudioContext();
    this.audioContext = ctx;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const mixBus = ctx.createGain();
    mixBus.gain.value = 1.0;

    const destination = ctx.createMediaStreamDestination();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.25;

    mixBus.connect(destination);
    mixBus.connect(analyser);

    this.analyser = analyser;
    this.timeDomainBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));

    if (settings.sourceMode === 'tab' || settings.sourceMode === 'tab-mic') {
      if (!streamId) {
        throw new Error('Không lấy được streamId của tab để ghi âm.');
      }
      const constraints: TabCaptureConstraints = {
        audio: {
          mandatory: {
            chromeMediaSource: 'tab',
            chromeMediaSourceId: streamId,
          },
        },
        video: false,
      };
      this.tabStream = await navigator.mediaDevices.getUserMedia(constraints);
      const tabSource = ctx.createMediaStreamSource(this.tabStream);

      this.tabGain = ctx.createGain();
      this.tabGain.gain.value = settings.tabVolume;

      // Nhánh ghi âm & phân tích VOX
      tabSource.connect(this.tabGain);
      this.tabGain.connect(mixBus);

      // Nhánh phát lại ra loa để người dùng vẫn nghe bài bình thường
      this.playbackGain = ctx.createGain();
      this.playbackGain.gain.value = settings.muteTabPlayback ? 0 : 1;
      tabSource.connect(this.playbackGain);
      this.playbackGain.connect(ctx.destination);
    }

    if (settings.sourceMode === 'mic' || settings.sourceMode === 'tab-mic') {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } catch {
        this.dispose();
        throw new Error(
          'Chưa được cấp quyền Micro. Hãy bấm "Cấp quyền Micro" trong popup rồi thử lại.',
        );
      }
      const micSource = ctx.createMediaStreamSource(this.micStream);
      this.micGain = ctx.createGain();
      this.micGain.gain.value = settings.micVolume;
      micSource.connect(this.micGain);
      this.micGain.connect(mixBus);
    }

    return destination.stream;
  }

  public updateSettings(settings: VoxSettings): void {
    if (this.tabGain) {
      this.tabGain.gain.value = settings.tabVolume;
    }
    if (this.micGain) {
      this.micGain.gain.value = settings.micVolume;
    }
    if (this.playbackGain) {
      this.playbackGain.gain.value = settings.muteTabPlayback ? 0 : 1;
    }
  }

  public getCurrentDb(): number {
    if (!this.analyser || !this.timeDomainBuffer) return -100;
    this.analyser.getFloatTimeDomainData(this.timeDomainBuffer);
    return calculateRmsDb(this.timeDomainBuffer);
  }

  public isActive(): boolean {
    const tabLive = this.tabStream?.getAudioTracks().some((t) => t.readyState === 'live') ?? false;
    const micLive = this.micStream?.getAudioTracks().some((t) => t.readyState === 'live') ?? false;
    return tabLive || micLive;
  }

  public dispose(): void {
    this.tabStream?.getTracks().forEach((t) => t.stop());
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.tabStream = null;
    this.micStream = null;
    this.tabGain = null;
    this.micGain = null;
    this.playbackGain = null;
    this.analyser = null;
    this.timeDomainBuffer = null;
    if (this.audioContext) {
      void this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
  }
}
