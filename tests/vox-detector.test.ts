import { describe, expect, it } from 'vitest';
import { VoxDetector } from '../src/offscreen/vox-detector';
import { DEFAULT_VOX_SETTINGS, type VoxSettings } from '../src/shared/types';

function makeSettings(overrides: Partial<VoxSettings> = {}): VoxSettings {
  return {
    ...DEFAULT_VOX_SETTINGS,
    thresholdDb: -45,
    minSoundMs: 120,
    silenceTimeoutMs: 3500,
    minClipDurationMs: 1500,
    silenceAction: 'split',
    ...overrides,
  };
}

describe('VoxDetector', () => {
  it('không kích hoạt ghi khi chỉ có tiếng ồn thoáng qua ngắn hơn minSoundMs', () => {
    const vox = new VoxDetector(makeSettings());
    vox.start('vox', 0);

    expect(vox.tick(-30, 50)).toEqual([]);
    expect(vox.tick(-30, 120)).toEqual([]); // mới 70ms liên tục
    expect(vox.tick(-60, 140)).toEqual([]); // im lặng reset
    expect(vox.getSnapshot(140).phase).toBe('standby');
  });

  it('tự động bắt đầu ghi khi có âm thanh đủ lâu và tách clip sau khoảng im lặng', () => {
    const vox = new VoxDetector(makeSettings());
    vox.start('vox', 0);

    // Bắt đầu có tiếng tại t=100 -> đủ 120ms tại t=220
    expect(vox.tick(-25, 100)).toEqual([]);
    expect(vox.tick(-25, 220)).toEqual([{ type: 'start-clip' }]);
    expect(vox.getSnapshot(220).phase).toBe('recording');

    // Tiếp tục nói trong 4 giây
    expect(vox.tick(-22, 4220)).toEqual([]);

    // Bắt đầu im lặng tại t=4300
    expect(vox.tick(-65, 4300)).toEqual([]);
    expect(vox.getSnapshot(5300).phase).toBe('silence-countdown');
    expect(vox.getSnapshot(5300).silenceRemainingMs).toBe(2500);

    // Hết 3.5s im lặng tại t=7800 -> tự chốt clip và quay lại standby
    const actions = vox.tick(-65, 7800);
    expect(actions).toHaveLength(1);
    expect(actions[0].type).toBe('finalize-clip');
    if (actions[0].type === 'finalize-clip') {
      expect(actions[0].durationMs).toBeGreaterThanOrEqual(4000);
    }
    expect(vox.getSnapshot(7800).phase).toBe('standby');

    // Có đợt âm thanh thứ 2 -> tự động ghi clip #2
    expect(vox.tick(-20, 9000)).toEqual([]);
    expect(vox.tick(-20, 9150)).toEqual([{ type: 'start-clip' }]);
  });

  it('tự hủy clip rác nếu phần âm thanh thực tế ngắn hơn minClipDurationMs', () => {
    const vox = new VoxDetector(makeSettings({ minClipDurationMs: 1500, silenceTimeoutMs: 3500 }));
    vox.start('vox', 0);

    // Tiếng thông báo ngắn 400ms (từ t=220 đến t=620)
    vox.tick(-20, 100);
    expect(vox.tick(-20, 220)).toEqual([{ type: 'start-clip' }]);
    expect(vox.tick(-70, 620)).toEqual([]);

    // Sau 3.5s im lặng -> dù tổng thời gian là 3.9s nhưng phần có tiếng chỉ 400ms -> hủy!
    expect(vox.tick(-70, 4120)).toEqual([{ type: 'discard-clip', reason: 'too-short' }]);
    expect(vox.getSnapshot(4120).phase).toBe('standby');
  });

  it('tiếp tục ghi bình thường nếu âm thanh quay lại trước khi hết thời gian đếm ngược im lặng', () => {
    const vox = new VoxDetector(makeSettings());
    vox.start('vox', 0);

    vox.tick(-20, 100);
    vox.tick(-20, 220);
    vox.tick(-70, 2000); // bắt đầu đếm ngược
    expect(vox.getSnapshot(3000).phase).toBe('silence-countdown');

    // Có tiếng lại sau 1.5s im lặng -> quay lại recording, không tách
    expect(vox.tick(-25, 3500)).toEqual([]);
    expect(vox.getSnapshot(3500).phase).toBe('recording');
    expect(vox.getSnapshot(3500).silenceRemainingMs).toBeNull();
  });

  it('hỗ trợ chế độ pause (gộp 1 file) khi im lặng và tự ghi tiếp khi có tiếng lại', () => {
    const vox = new VoxDetector(makeSettings({ silenceAction: 'pause' }));
    vox.start('vox', 0);

    vox.tick(-20, 100);
    expect(vox.tick(-20, 220)).toEqual([{ type: 'start-clip' }]);
    vox.tick(-70, 3000);
    expect(vox.tick(-70, 6500)).toEqual([{ type: 'pause-clip' }]);
    expect(vox.getSnapshot(6500).phase).toBe('paused');

    // Có tiếng trở lại -> tự động resume cùng clip
    vox.tick(-20, 8000);
    expect(vox.tick(-20, 8150)).toEqual([{ type: 'resume-clip' }]);
    expect(vox.getSnapshot(8150).phase).toBe('recording');
  });

  it('hỗ trợ forceSplit để chủ động chốt clip ngay lập tức', () => {
    const vox = new VoxDetector(makeSettings());
    vox.start('vox', 0);
    vox.tick(-20, 100);
    vox.tick(-20, 220);

    const actions = vox.forceSplit(3220);
    expect(actions).toEqual([{ type: 'finalize-clip', durationMs: 3000 }]);
    expect(vox.getSnapshot(3220).phase).toBe('standby');
  });
});
