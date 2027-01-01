import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AudioChunkRecord, AudioClip, StudySession } from './types';

interface VoxStudyDBSchema extends DBSchema {
  sessions: {
    key: string;
    value: StudySession;
    indexes: { 'by-updatedAt': number };
  };
  clips: {
    key: string;
    value: AudioClip;
    indexes: { 'by-sessionId': string; 'by-createdAt': number };
  };
  chunks: {
    key: number;
    value: AudioChunkRecord;
    indexes: { 'by-clipId': string };
  };
}

const DB_NAME = 'voxstudy_db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<VoxStudyDBSchema>> | null = null;

export function getDb(): Promise<IDBPDatabase<VoxStudyDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<VoxStudyDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('sessions')) {
          const sessionStore = db.createObjectStore('sessions', { keyPath: 'id' });
          sessionStore.createIndex('by-updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('clips')) {
          const clipStore = db.createObjectStore('clips', { keyPath: 'id' });
          clipStore.createIndex('by-sessionId', 'sessionId');
          clipStore.createIndex('by-createdAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains('chunks')) {
          const chunkStore = db.createObjectStore('chunks', {
            keyPath: 'id',
            autoIncrement: true,
          });
          chunkStore.createIndex('by-clipId', 'clipId');
        }
      },
    });
  }
  return dbPromise;
}

/** Chỉ dùng cho unit test khi cần reset kết nối DB. */
export async function resetDbConnectionForTests(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise;
    db.close();
    dbPromise = null;
  }
}

export async function createSession(session: StudySession): Promise<StudySession> {
  const db = await getDb();
  await db.put('sessions', session);
  return session;
}

export async function getSession(sessionId: string): Promise<StudySession | undefined> {
  const db = await getDb();
  return db.get('sessions', sessionId);
}

export async function listSessions(): Promise<StudySession[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('sessions', 'by-updatedAt');
  return all.reverse();
}

export async function updateSession(
  sessionId: string,
  patch: Partial<Pick<StudySession, 'title' | 'updatedAt'>>,
): Promise<StudySession | null> {
  const db = await getDb();
  const existing = await db.get('sessions', sessionId);
  if (!existing) return null;
  const updated: StudySession = {
    ...existing,
    ...patch,
    updatedAt: patch.updatedAt ?? Date.now(),
  };
  await db.put('sessions', updated);
  return updated;
}

export async function createClip(clip: AudioClip): Promise<AudioClip> {
  const db = await getDb();
  const tx = db.transaction(['clips', 'sessions'], 'readwrite');
  await tx.objectStore('clips').put(clip);
  const session = await tx.objectStore('sessions').get(clip.sessionId);
  if (session) {
    session.updatedAt = Date.now();
    await tx.objectStore('sessions').put(session);
  }
  await tx.done;
  return clip;
}

export async function appendClipChunk(clipId: string, seq: number, data: ArrayBuffer): Promise<void> {
  const db = await getDb();
  await db.add('chunks', { clipId, seq, data });
}

export async function finalizeClip(
  clipId: string,
  durationMs: number,
  sizeBytes: number,
): Promise<AudioClip | null> {
  const db = await getDb();
  const tx = db.transaction(['clips', 'sessions'], 'readwrite');
  const clip = await tx.objectStore('clips').get(clipId);
  if (!clip) {
    await tx.done;
    return null;
  }
  const updated: AudioClip = {
    ...clip,
    durationMs: Math.max(0, Math.round(durationMs)),
    sizeBytes: Math.max(0, Math.round(sizeBytes)),
    status: 'complete',
  };
  await tx.objectStore('clips').put(updated);
  const session = await tx.objectStore('sessions').get(clip.sessionId);
  if (session) {
    session.updatedAt = Date.now();
    await tx.objectStore('sessions').put(session);
  }
  await tx.done;
  return updated;
}

export async function discardClip(clipId: string): Promise<void> {
  await deleteClip(clipId);
}

export async function updateClip(
  clipId: string,
  patch: Partial<Pick<AudioClip, 'title' | 'note' | 'starred'>>,
): Promise<AudioClip | null> {
  const db = await getDb();
  const existing = await db.get('clips', clipId);
  if (!existing) return null;
  const updated: AudioClip = { ...existing, ...patch };
  await db.put('clips', updated);
  return updated;
}

export async function getClip(clipId: string): Promise<AudioClip | undefined> {
  const db = await getDb();
  return db.get('clips', clipId);
}

export async function listClips(): Promise<AudioClip[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('clips', 'by-createdAt');
  return all.reverse();
}

export async function listClipsBySession(sessionId: string): Promise<AudioClip[]> {
  const db = await getDb();
  const clips = await db.getAllFromIndex('clips', 'by-sessionId', sessionId);
  return clips.sort((a, b) => a.indexInSession - b.indexInSession || a.createdAt - b.createdAt);
}

export async function getClipBlob(clipId: string): Promise<Blob | null> {
  const db = await getDb();
  const clip = await db.get('clips', clipId);
  if (!clip) return null;
  const chunks = await db.getAllFromIndex('chunks', 'by-clipId', clipId);
  if (chunks.length === 0) return null;
  chunks.sort((a, b) => a.seq - b.seq);
  return new Blob(
    chunks.map((c) => c.data),
    { type: clip.mimeType || 'audio/webm' },
  );
}

export async function deleteClip(clipId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['clips', 'chunks'], 'readwrite');
  await tx.objectStore('clips').delete(clipId);
  const chunkIndex = tx.objectStore('chunks').index('by-clipId');
  let cursor = await chunkIndex.openCursor(IDBKeyRange.only(clipId));
  while (cursor) {
    await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
}

export async function deleteSession(sessionId: string): Promise<void> {
  const db = await getDb();
  const clips = await db.getAllFromIndex('clips', 'by-sessionId', sessionId);
  for (const clip of clips) {
    await deleteClip(clip.id);
  }
  await db.delete('sessions', sessionId);
}

/**
 * Phục hồi các clip còn đang ở trạng thái 'recording' (do tắt trình duyệt đột ngột)
 * nếu có dữ liệu chunk, hoặc dọn bỏ nếu rỗng.
 */
export async function recoverIncompleteClips(): Promise<number> {
  const db = await getDb();
  const clips = await db.getAll('clips');
  let recovered = 0;
  for (const clip of clips) {
    if (clip.status !== 'recording') continue;
    const chunks = await db.getAllFromIndex('chunks', 'by-clipId', clip.id);
    const totalBytes = chunks.reduce((sum, c) => sum + c.data.byteLength, 0);
    if (totalBytes === 0) {
      await deleteClip(clip.id);
    } else {
      await finalizeClip(clip.id, clip.durationMs || chunks.length * 2000, totalBytes);
      recovered += 1;
    }
  }
  return recovered;
}

export async function getStorageStats(): Promise<{
  sessionCount: number;
  clipCount: number;
  totalBytes: number;
}> {
  const db = await getDb();
  const [sessions, clips] = await Promise.all([db.getAll('sessions'), db.getAll('clips')]);
  const totalBytes = clips.reduce((sum, c) => sum + (c.sizeBytes || 0), 0);
  return {
    sessionCount: sessions.length,
    clipCount: clips.length,
    totalBytes,
  };
}
