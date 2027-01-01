import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  appendClipChunk,
  createClip,
  createSession,
  deleteSession,
  finalizeClip,
  getClip,
  getClipBlob,
  getStorageStats,
  listClipsBySession,
  listSessions,
  recoverIncompleteClips,
  resetDbConnectionForTests,
  updateClip,
} from '../src/shared/db';
import type { AudioClip, StudySession } from '../src/shared/types';

function makeSession(id: string): StudySession {
  return {
    id,
    title: `Buổi học ${id}`,
    sourceUrl: 'https://aptis.example/lesson',
    sourceHost: 'aptis.example',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function makeClip(id: string, sessionId: string, index = 1): AudioClip {
  return {
    id,
    sessionId,
    indexInSession: index,
    title: `Đoạn #${index}`,
    sourceTitle: 'Aptis Listening',
    sourceUrl: 'https://aptis.example/lesson',
    mimeType: 'audio/webm;codecs=opus',
    durationMs: 0,
    sizeBytes: 0,
    createdAt: Date.now(),
    starred: false,
    note: '',
    sourceMode: 'tab',
    status: 'recording',
  };
}

describe('IndexedDB Study Library Store', () => {
  beforeEach(async () => {
    await resetDbConnectionForTests();
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('voxstudy_db');
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  });

  it('lưu session, ghép đúng thứ tự chunks thành Blob và cập nhật ghi chú/gắn sao', async () => {
    await createSession(makeSession('s1'));
    await createClip(makeClip('c1', 's1', 1));

    const partA = new Uint8Array([1, 2, 3, 4]).buffer;
    const partB = new Uint8Array([5, 6, 7]).buffer;
    // Cố tình chèn seq 1 trước seq 0 để kiểm tra sắp xếp lại đúng thứ tự
    await appendClipChunk('c1', 1, partB);
    await appendClipChunk('c1', 0, partA);
    await finalizeClip('c1', 4200, 7);

    const blob = await getClipBlob('c1');
    expect(blob).not.toBeNull();
    const bytes = new Uint8Array(await blob!.arrayBuffer());
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    await updateClip('c1', { title: 'Part 1 - Q1', note: 'Đáp án B', starred: true });
    const updated = await getClip('c1');
    expect(updated?.title).toBe('Part 1 - Q1');
    expect(updated?.note).toBe('Đáp án B');
    expect(updated?.starred).toBe(true);
    expect(updated?.status).toBe('complete');

    const stats = await getStorageStats();
    expect(stats).toEqual({ sessionCount: 1, clipCount: 1, totalBytes: 7 });
  });

  it('phục hồi clip dở dang có dữ liệu và xóa bỏ clip dở dang rỗng', async () => {
    await createSession(makeSession('s2'));
    await createClip(makeClip('c_has_data', 's2', 1));
    await createClip(makeClip('c_empty', 's2', 2));

    await appendClipChunk('c_has_data', 0, new Uint8Array([10, 20, 30]).buffer);

    const recovered = await recoverIncompleteClips();
    expect(recovered).toBe(1);

    const clips = await listClipsBySession('s2');
    expect(clips).toHaveLength(1);
    expect(clips[0].id).toBe('c_has_data');
    expect(clips[0].status).toBe('complete');
    expect(clips[0].sizeBytes).toBe(3);
  });

  it('xóa session sẽ xóa kèm toàn bộ clips và chunks liên quan', async () => {
    await createSession(makeSession('s3'));
    await createClip(makeClip('c3', 's3', 1));
    await appendClipChunk('c3', 0, new Uint8Array([9, 9]).buffer);
    await finalizeClip('c3', 2000, 2);

    await deleteSession('s3');
    expect(await listSessions()).toHaveLength(0);
    expect(await getClip('c3')).toBeUndefined();
    expect(await getClipBlob('c3')).toBeNull();
  });
});
