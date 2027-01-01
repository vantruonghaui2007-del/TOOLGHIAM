/**
 * Encode dữ liệu PCM Float32 (-1..1) sang file WAV 16-bit chuẩn RIFF/WAVE.
 * Không phụ thuộc thư viện ngoài, chạy 100% offline trong Extension.
 */
export function encodePcmToWav(channels: Float32Array[], sampleRate: number): Blob {
  const numChannels = Math.max(1, Math.min(2, channels.length));
  const length = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i] ?? 0));
      const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

export async function decodeBlobToPcm(
  blob: Blob,
): Promise<{ channels: Float32Array[]; sampleRate: number }> {
  const arrayBuffer = await blob.arrayBuffer();
  const audioCtx = new AudioContext();
  try {
    const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const numChannels = Math.min(2, decoded.numberOfChannels);
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < numChannels; ch += 1) {
      channels.push(new Float32Array(decoded.getChannelData(ch)));
    }
    return { channels, sampleRate: decoded.sampleRate };
  } finally {
    await audioCtx.close();
  }
}

export async function convertAudioBlobToWav(blob: Blob): Promise<Blob> {
  const { channels, sampleRate } = await decodeBlobToPcm(blob);
  return encodePcmToWav(channels, sampleRate);
}
