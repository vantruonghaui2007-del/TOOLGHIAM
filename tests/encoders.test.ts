import { describe, expect, it } from 'vitest';
import { encodePcmToMp3 } from '../src/shared/exporters/mp3-encoder';
import { encodePcmToWav } from '../src/shared/exporters/wav-encoder';
import {
  calculateRmsDb,
  dbToNormalized,
  formatDuration,
  sanitizeFilename,
} from '../src/shared/utils';

function makeSineWave(sampleRate: number, seconds: number, freq = 440): Float32Array {
  const len = Math.floor(sampleRate * seconds);
  const data = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    data[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return data;
}

describe('Audio Encoders & Utilities', () => {
  it('encodePcmToWav sinh header RIFF/WAVE 16-bit hợp lệ', async () => {
    const sampleRate = 44100;
    const mono = makeSineWave(sampleRate, 0.25);
    const wavBlob = encodePcmToWav([mono], sampleRate);

    expect(wavBlob.type).toBe('audio/wav');
    const buf = await wavBlob.arrayBuffer();
    expect(buf.byteLength).toBe(44 + mono.length * 2);

    const view = new DataView(buf);
    const riff = String.fromCharCode(
      view.getUint8(0),
      view.getUint8(1),
      view.getUint8(2),
      view.getUint8(3),
    );
    const wave = String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11),
    );
    expect(riff).toBe('RIFF');
    expect(wave).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(sampleRate);
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
  });

  it('encodePcmToMp3 sinh dữ liệu MP3 hợp lệ cho cả mono và stereo', async () => {
    const sampleRate = 44100;
    const left = makeSineWave(sampleRate, 0.5, 440);
    const right = makeSineWave(sampleRate, 0.5, 660);

    const mp3Blob = encodePcmToMp3([left, right], sampleRate, 128);
    expect(mp3Blob.type).toBe('audio/mpeg');
    expect(mp3Blob.size).toBeGreaterThan(1000);

    const bytes = new Uint8Array(await mp3Blob.arrayBuffer());
    // Frame sync header của MP3 bắt đầu bằng 0xFF và 3 bit cao của byte kế là 111 (>= 0xE0)
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1] & 0xe0).toBe(0xe0);
  });

  it('các hàm tiện ích tính dB, formatDuration và sanitizeFilename hoạt động chính xác', () => {
    expect(calculateRmsDb(new Float32Array(256))).toBe(-100);
    const loud = makeSineWave(16000, 0.1);
    expect(calculateRmsDb(loud)).toBeGreaterThan(-10);

    expect(dbToNormalized(-70)).toBe(0);
    expect(dbToNormalized(0)).toBe(1);
    expect(dbToNormalized(-35)).toBeCloseTo(0.5, 2);

    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65_000)).toBe('01:05');
    expect(formatDuration(3_661_000)).toBe('01:01:01');

    expect(sanitizeFilename('Part 1: Question #2? / Test*')).toBe('Part 1 Question #2 Test');
  });
});
