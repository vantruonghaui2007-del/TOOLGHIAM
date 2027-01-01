import { Mp3Encoder } from '@breezystack/lamejs';
import { decodeBlobToPcm } from './wav-encoder';

function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/**
 * Encode dữ liệu PCM Float32 sang MP3 hoàn toàn offline bằng @breezystack/lamejs.
 */
export function encodePcmToMp3(
  channels: Float32Array[],
  sampleRate: number,
  kbps = 128,
): Blob {
  const numChannels = channels.length >= 2 ? 2 : 1;
  const encoder = new Mp3Encoder(numChannels, sampleRate, kbps);
  const left = floatToInt16(channels[0] ?? new Float32Array(0));
  const right = numChannels === 2 ? floatToInt16(channels[1]) : undefined;
  const blockSize = 1152;
  const mp3Parts: Uint8Array[] = [];

  for (let i = 0; i < left.length; i += blockSize) {
    const leftChunk = left.subarray(i, i + blockSize);
    const encoded =
      numChannels === 2 && right
        ? encoder.encodeBuffer(leftChunk, right.subarray(i, i + blockSize))
        : encoder.encodeBuffer(leftChunk);
    if (encoded.length > 0) {
      mp3Parts.push(new Uint8Array(encoded));
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Parts.push(new Uint8Array(flushed));
  }

  return new Blob(mp3Parts as BlobPart[], { type: 'audio/mpeg' });
}

export async function convertAudioBlobToMp3(blob: Blob, kbps = 128): Promise<Blob> {
  const { channels, sampleRate } = await decodeBlobToPcm(blob);
  return encodePcmToMp3(channels, sampleRate, kbps);
}
