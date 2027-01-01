import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileAudio,
  FolderOpen,
  HardDrive,
  Headphones,
  Radio,
  Search,
  Star,
  StickyNote,
  Trash2,
} from 'lucide-react';
import {
  deleteClip,
  deleteSession,
  getStorageStats,
  listClips,
  listSessions,
  recoverIncompleteClips,
  updateClip,
  updateSession,
} from '../shared/db';
import type { AudioClip, RuntimeBroadcast, StudySession } from '../shared/types';
import { formatBytes, formatDateTime, formatDuration } from '../shared/utils';
import { StudyPlayer } from './StudyPlayer';

type FilterView = 'all' | 'starred' | string; // string = sessionId

function readHashSessionId(): string | null {
  const match = window.location.hash.match(/session=([^&]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function LibraryApp() {
  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [clips, setClips] = useState<AudioClip[]>([]);
  const [stats, setStats] = useState({ sessionCount: 0, clipCount: 0, totalBytes: 0 });
  const [filter, setFilter] = useState<FilterView>(() => readHashSessionId() || 'all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [sessionTitleDraft, setSessionTitleDraft] = useState('');

  const reloadData = useCallback(async () => {
    const [nextSessions, nextClips, nextStats] = await Promise.all([
      listSessions(),
      listClips(),
      getStorageStats(),
    ]);
    setSessions(nextSessions);
    setClips(nextClips.filter((c) => c.status === 'complete'));
    setStats(nextStats);
  }, []);

  useEffect(() => {
    void recoverIncompleteClips()
      .catch(() => {})
      .finally(() => {
        void reloadData();
      });

    const onHashChange = () => {
      const sid = readHashSessionId();
      if (sid) setFilter(sid);
    };
    window.addEventListener('hashchange', onHashChange);

    const listener = (message: RuntimeBroadcast) => {
      if (message?.type === 'CLIP_SAVED') {
        void reloadData();
      }
    };
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(listener);
    }

    return () => {
      window.removeEventListener('hashchange', onHashChange);
      if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(listener);
      }
    };
  }, [reloadData]);

  const clipCountBySession = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of clips) {
      counts.set(c.sessionId, (counts.get(c.sessionId) ?? 0) + 1);
    }
    return counts;
  }, [clips]);

  const starredCount = useMemo(() => clips.filter((c) => c.starred).length, [clips]);

  const filteredClips = useMemo(() => {
    let list = clips;
    if (filter === 'starred') {
      list = list.filter((c) => c.starred);
    } else if (filter !== 'all') {
      list = list
        .filter((c) => c.sessionId === filter)
        .slice()
        .sort((a, b) => a.indexInSession - b.indexInSession || a.createdAt - b.createdAt);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.note.toLowerCase().includes(q) ||
          c.sourceTitle.toLowerCase().includes(q),
      );
    }
    return list;
  }, [clips, filter, searchQuery]);

  // Tự chọn clip đầu tiên nếu clip đang chọn không còn trong danh sách
  useEffect(() => {
    if (filteredClips.length === 0) {
      setSelectedClipId(null);
      return;
    }
    if (!selectedClipId || !filteredClips.some((c) => c.id === selectedClipId)) {
      setSelectedClipId(filteredClips[0].id);
    }
  }, [filteredClips, selectedClipId]);

  const selectedIndex = filteredClips.findIndex((c) => c.id === selectedClipId);
  const selectedClip = selectedIndex >= 0 ? filteredClips[selectedIndex] : null;

  const handleUpdateClip = async (
    clipId: string,
    patch: Partial<Pick<AudioClip, 'title' | 'note' | 'starred'>>,
  ) => {
    const updated = await updateClip(clipId, patch);
    if (updated) {
      setClips((prev) => prev.map((c) => (c.id === clipId ? updated : c)));
    }
  };

  const handleDeleteClip = async (clipId: string) => {
    await deleteClip(clipId);
    await reloadData();
  };

  const handleDeleteSession = async (session: StudySession) => {
    const count = clipCountBySession.get(session.id) ?? 0;
    if (
      !window.confirm(
        `Xóa buổi học "${session.title}" cùng toàn bộ ${count} đoạn ghi âm bên trong?`,
      )
    ) {
      return;
    }
    await deleteSession(session.id);
    if (filter === session.id) {
      setFilter('all');
    }
    await reloadData();
  };

  const handleCommitSessionTitle = async (sessionId: string) => {
    const trimmed = sessionTitleDraft.trim();
    setEditingSessionId(null);
    if (!trimmed) return;
    await updateSession(sessionId, { title: trimmed });
    await reloadData();
  };

  const activeSession =
    filter !== 'all' && filter !== 'starred'
      ? sessions.find((s) => s.id === filter) ?? null
      : null;

  return (
    <div className="min-h-screen h-screen bg-slate-950 text-slate-100 flex overflow-hidden">
      {/* Left Sidebar: Sessions & Filters */}
      <aside className="w-72 shrink-0 border-r border-slate-800/90 bg-slate-900/50 flex flex-col">
        <div className="p-4 border-b border-slate-800/80 flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-md shadow-indigo-500/20">
            <Radio className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-bold leading-tight">VoxStudy Library</h1>
            <p className="text-[11px] text-slate-400">Thư viện ôn luyện offline</p>
          </div>
        </div>

        <nav className="p-3 space-y-1">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`w-full px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between cursor-pointer transition ${
              filter === 'all'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-300 hover:bg-slate-800/70'
            }`}
          >
            <span className="flex items-center gap-2">
              <Headphones className="w-4 h-4" />
              Tất cả đoạn nghe
            </span>
            <span className="text-[11px] opacity-80">{clips.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setFilter('starred')}
            className={`w-full px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between cursor-pointer transition ${
              filter === 'starred'
                ? 'bg-amber-500/20 text-amber-200 border border-amber-500/30'
                : 'text-slate-300 hover:bg-slate-800/70'
            }`}
          >
            <span className="flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-400" />
              Câu khó (Gắn sao)
            </span>
            <span className="text-[11px] opacity-80">{starredCount}</span>
          </button>
        </nav>

        <div className="px-4 pt-2 pb-1.5 flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
            Các buổi học ({sessions.length})
          </span>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1">
          {sessions.length === 0 ? (
            <p className="text-xs text-slate-500 px-2 py-4 text-center">
              Chưa có buổi học nào. Hãy mở trang bài nghe và bấm "Bật Giám Sát Tự Động" trên
              extension.
            </p>
          ) : (
            sessions.map((session) => {
              const count = clipCountBySession.get(session.id) ?? 0;
              const isSelected = filter === session.id;
              return (
                <div
                  key={session.id}
                  onClick={() => setFilter(session.id)}
                  onDoubleClick={() => {
                    setEditingSessionId(session.id);
                    setSessionTitleDraft(session.title);
                  }}
                  className={`group rounded-xl px-3 py-2 cursor-pointer transition border ${
                    isSelected
                      ? 'bg-slate-800 border-indigo-500/40 text-white'
                      : 'border-transparent text-slate-300 hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <FolderOpen className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      {editingSessionId === session.id ? (
                        <input
                          autoFocus
                          value={sessionTitleDraft}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setSessionTitleDraft(e.target.value)}
                          onBlur={() => void handleCommitSessionTitle(session.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleCommitSessionTitle(session.id);
                            if (e.key === 'Escape') setEditingSessionId(null);
                          }}
                          className="w-full bg-slate-950 border border-indigo-500 rounded px-1.5 py-0.5 text-xs text-white outline-none"
                        />
                      ) : (
                        <span className="text-xs font-medium truncate" title={session.title}>
                          {session.title}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-950/70 text-slate-400">
                        {count}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteSession(session);
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        title="Xóa buổi học này"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500 truncate mt-1 pl-5">
                    {session.sourceHost}
                  </p>
                </div>
              );
            })
          )}
        </div>

        {/* Storage Footer */}
        <div className="p-3.5 border-t border-slate-800/80 bg-slate-950/50 text-[11px] text-slate-400 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-indigo-400" />
            Bộ nhớ cục bộ
          </span>
          <span className="font-mono text-slate-300">
            {stats.clipCount} đoạn • {formatBytes(stats.totalBytes)}
          </span>
        </div>
      </aside>

      {/* Middle Column: Clip List */}
      <section className="w-96 shrink-0 border-r border-slate-800/80 flex flex-col bg-slate-950">
        <div className="p-4 border-b border-slate-800/80 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100 truncate">
              {filter === 'all'
                ? 'Tất cả đoạn nghe'
                : filter === 'starred'
                  ? 'Danh sách câu khó (Gắn sao)'
                  : activeSession?.title || 'Buổi học'}
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {filteredClips.length} đoạn • Double-click tên buổi học để đổi tên
            </p>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo tên đoạn, đáp án hoặc ghi chú..."
              className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 focus:border-indigo-500 text-xs text-slate-100 placeholder:text-slate-500 outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
          {filteredClips.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-500">
              <FileAudio className="w-10 h-10 mb-3 opacity-35" />
              <p className="text-xs font-medium text-slate-400">Chưa có đoạn ghi âm nào</p>
              <p className="text-[11px] mt-1 leading-relaxed">
                Khi bạn bật Giám sát tự động trong buổi học, mỗi đoạn âm thanh sẽ tự động tách và
                xuất hiện tại đây.
              </p>
            </div>
          ) : (
            filteredClips.map((clip) => {
              const active = clip.id === selectedClipId;
              return (
                <div
                  key={clip.id}
                  onClick={() => setSelectedClipId(clip.id)}
                  className={`rounded-xl p-3 border cursor-pointer transition ${
                    active
                      ? 'bg-indigo-600/15 border-indigo-500/50'
                      : 'bg-slate-900/50 border-slate-800/70 hover:bg-slate-900'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-indigo-300">
                          #{clip.indexInSession}
                        </span>
                        <h3 className="text-xs font-semibold text-slate-100 truncate">
                          {clip.title}
                        </h3>
                      </div>
                      <div className="flex items-center gap-2 mt-1.5 text-[11px] text-slate-400">
                        <span className="font-mono text-slate-300">
                          {formatDuration(clip.durationMs)}
                        </span>
                        <span>•</span>
                        <span>{formatBytes(clip.sizeBytes)}</span>
                        <span>•</span>
                        <span>{formatDateTime(clip.createdAt)}</span>
                      </div>
                      {clip.note.trim() && (
                        <p className="mt-1.5 text-[11px] text-slate-400 line-clamp-1 flex items-center gap-1">
                          <StickyNote className="w-3 h-3 text-indigo-400 shrink-0" />
                          {clip.note}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleUpdateClip(clip.id, { starred: !clip.starred });
                      }}
                      className={`p-1 rounded-lg transition cursor-pointer ${
                        clip.starred
                          ? 'text-amber-400'
                          : 'text-slate-600 hover:text-amber-300'
                      }`}
                      title="Đánh dấu câu khó"
                    >
                      <Star className={`w-4 h-4 ${clip.starred ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Right Column: Active Study Player & Notes */}
      <main className="flex-1 overflow-y-auto p-6 bg-slate-950">
        {selectedClip ? (
          <div className="max-w-2xl mx-auto h-full">
            <StudyPlayer
              clip={selectedClip}
              hasPrev={selectedIndex > 0}
              hasNext={selectedIndex >= 0 && selectedIndex < filteredClips.length - 1}
              onPrev={() => {
                if (selectedIndex > 0) setSelectedClipId(filteredClips[selectedIndex - 1].id);
              }}
              onNext={() => {
                if (selectedIndex < filteredClips.length - 1) {
                  setSelectedClipId(filteredClips[selectedIndex + 1].id);
                }
              }}
              onUpdateClip={handleUpdateClip}
              onDeleteClip={handleDeleteClip}
            />
          </div>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 max-w-md mx-auto">
            <Headphones className="w-12 h-12 mb-4 text-indigo-500/40" />
            <h3 className="text-base font-semibold text-slate-300">
              Chọn một đoạn nghe để bắt đầu ôn luyện
            </h3>
            <p className="text-xs mt-2 leading-relaxed text-slate-400">
              Bạn có thể chỉnh tốc độ phát (0.75x – 1.5x), tua lùi 5 giây, bật lặp lại câu khó,
              ghi chú đáp án và xuất file MP3/WAV bất cứ lúc nào.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
