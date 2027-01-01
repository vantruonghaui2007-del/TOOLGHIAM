import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Headphones,
  Mic,
  Pause,
  Play,
  Radio,
  Scissors,
  Sliders,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getStorageStats, listClipsBySession } from '../shared/db';
import {
  INITIAL_RECORDER_STATUS,
  type AudibleTabInfo,
  type AudioClip,
  type AudioSourceMode,
  type BackgroundRequest,
  type RecorderStatus,
  type RecordMode,
  type RuntimeBroadcast,
  type VoxSettings,
} from '../shared/types';
import { dbToNormalized, formatBytes, formatDuration } from '../shared/utils';

async function sendBg<T = { ok: boolean; status?: RecorderStatus; error?: string }>(
  msg: BackgroundRequest,
): Promise<T> {
  return chrome.runtime.sendMessage(msg) as Promise<T>;
}

const PHASE_META: Record<
  RecorderStatus['phase'],
  { label: string; dotClass: string; badgeClass: string }
> = {
  idle: {
    label: 'Sẵn sàng',
    dotClass: 'bg-slate-400',
    badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
  },
  standby: {
    label: 'Đang chờ âm thanh',
    dotClass: 'bg-amber-400 animate-pulse',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  recording: {
    label: 'Đang ghi tự động',
    dotClass: 'bg-rose-500 animate-ping',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  'silence-countdown': {
    label: 'Sắp tách đoạn...',
    dotClass: 'bg-orange-400 animate-pulse',
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  },
  paused: {
    label: 'Tạm dừng',
    dotClass: 'bg-sky-400',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
};

export function App() {
  const [status, setStatus] = useState<RecorderStatus>(INITIAL_RECORDER_STATUS);
  const [tabs, setTabs] = useState<AudibleTabInfo[]>([]);
  const [sessionClips, setSessionClips] = useState<AudioClip[]>([]);
  const [totalClipCount, setTotalClipCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const refreshLibrarySummary = useCallback(async (sessionId: string | null) => {
    try {
      const stats = await getStorageStats();
      setTotalClipCount(stats.clipCount);
      if (sessionId) {
        const clips = await listClipsBySession(sessionId);
        setSessionClips(clips.filter((c) => c.status === 'complete').slice(-4).reverse());
      } else {
        setSessionClips([]);
      }
    } catch {
      // ignore IndexedDB error in initial load
    }
  }, []);

  const refreshTabs = useCallback(async () => {
    try {
      const res = await sendBg<{ ok: boolean; tabs?: AudibleTabInfo[] }>({
        type: 'BG_LIST_AUDIBLE_TABS',
      });
      if (res?.ok && res.tabs) {
        setTabs(res.tabs);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    sendBg({ type: 'BG_GET_STATUS' })
      .then((res) => {
        if (!mounted || !res?.ok || !res.status) return;
        setStatus(res.status);
        void refreshLibrarySummary(res.status.activeSessionId);
      })
      .catch(() => {});

    void refreshTabs();

    const listener = (message: RuntimeBroadcast) => {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'RECORDER_STATUS_UPDATE') {
        setStatus(message.status);
        if (message.status.error) {
          setErrorMsg(message.status.error);
        }
      } else if (message.type === 'CLIP_SAVED') {
        void refreshLibrarySummary(message.clip.sessionId);
      } else if (message.type === 'OFFSCREEN_ERROR') {
        setErrorMsg(message.error);
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      mounted = false;
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [refreshLibrarySummary, refreshTabs]);

  const isRunning = status.phase !== 'idle';
  const activeTab = tabs.find((t) => t.active);
  const otherAudibleTabs = tabs.filter((t) => t.audible && !t.active);

  const updateSettings = async (patch: Partial<VoxSettings>) => {
    const optimistic: VoxSettings = { ...status.settings, ...patch };
    setStatus((prev) => ({ ...prev, settings: optimistic }));
    const res = await sendBg({ type: 'BG_UPDATE_SETTINGS', settings: patch });
    if (res?.ok && res.status) {
      setStatus(res.status);
    }
  };

  const handleStart = async (recordMode: RecordMode) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await sendBg({
        type: 'BG_START_WATCH',
        recordMode,
        settings: status.settings,
      });
      if (!res?.ok) {
        setErrorMsg(res?.error || 'Không thể bắt đầu giám sát âm thanh.');
      } else if (res.status) {
        setStatus(res.status);
        void refreshLibrarySummary(res.status.activeSessionId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Đã xảy ra lỗi không xác định.');
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const prevSession = status.activeSessionId;
      const res = await sendBg({ type: 'BG_STOP_WATCH' });
      if (res?.ok && res.status) {
        setStatus(res.status);
      }
      await refreshLibrarySummary(prevSession);
    } finally {
      setBusy(false);
    }
  };

  const handleForceSplit = async () => {
    await sendBg({ type: 'BG_FORCE_SPLIT_CLIP' });
  };

  const handleTogglePause = async () => {
    await sendBg({ type: 'BG_TOGGLE_PAUSE' });
  };

  const openLibrary = (sessionId?: string) => {
    void sendBg({ type: 'BG_OPEN_LIBRARY', sessionId });
  };

  const openMicPermission = () => {
    void sendBg({ type: 'BG_OPEN_MIC_PERMISSIONS' });
  };

  const focusTab = async (tabId: number) => {
    await sendBg({ type: 'BG_FOCUS_TAB', tabId });
    window.close();
  };

  const levelPct = Math.round(dbToNormalized(status.currentDb, -70, 0) * 100);
  const thresholdPct = Math.round(dbToNormalized(status.settings.thresholdDb, -70, 0) * 100);
  const isAboveThreshold = status.currentDb >= status.settings.thresholdDb;
  const meta = PHASE_META[status.phase];

  return (
    <div className="w-[390px] min-h-[480px] bg-slate-950 text-slate-100 p-4 flex flex-col gap-3.5 select-none">
      {/* Header */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-md shadow-indigo-500/20">
            <Radio className="w-4 h-4 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight leading-none">VoxStudy</h1>
            <p className="text-[11px] text-slate-400 mt-0.5">Tự động tách & lưu bài nghe</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => openLibrary(status.activeSessionId ?? undefined)}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 transition cursor-pointer"
          title="Mở thư viện ôn luyện"
        >
          <BookOpen className="w-3.5 h-3.5 text-indigo-400" />
          <span>Thư viện</span>
          <span className="px-1.5 py-0.2 rounded-full bg-indigo-500/20 text-indigo-300 text-[10px] font-semibold">
            {totalClipCount}
          </span>
        </button>
      </header>

      {/* Main Status + VU Meter Card */}
      <section className="rounded-2xl border border-slate-800/90 bg-slate-900/75 p-3.5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${meta.badgeClass}`}
          >
            <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
            {status.phase === 'recording' && status.recordMode === 'manual'
              ? 'Đang ghi thủ công'
              : meta.label}
          </span>

          {isRunning ? (
            <div className="flex items-center gap-2 text-xs font-mono">
              {status.silenceRemainingMs !== null && (
                <span className="text-orange-300">
                  Tách sau {(status.silenceRemainingMs / 1000).toFixed(1)}s
                </span>
              )}
              <span className="text-slate-200 font-semibold">
                {formatDuration(status.currentClipElapsedMs)}
              </span>
            </div>
          ) : (
            <span className="text-[11px] text-slate-400">Phím tắt: Alt+Shift+W</span>
          )}
        </div>

        {/* Active tab context */}
        <div className="rounded-xl bg-slate-950/70 border border-slate-800/70 px-3 py-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-medium">
              {isRunning ? 'Đang giám sát tab' : 'Tab hiện tại'}
            </p>
            <p className="text-xs font-medium text-slate-200 truncate mt-0.5">
              {isRunning
                ? status.activeTabTitle || 'Micro'
                : activeTab?.title || 'Chưa xác định tab'}
            </p>
          </div>
          {isRunning ? (
            <span className="shrink-0 text-[11px] px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-medium">
              {status.clipsCapturedInSession} đoạn
            </span>
          ) : activeTab?.audible ? (
            <span className="shrink-0 inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
              <Volume2 className="w-3 h-3" /> Có tiếng
            </span>
          ) : null}
        </div>

        {/* Real-time VU Meter + Threshold marker */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Mức âm thanh & ngưỡng tự ghi</span>
            <span className="font-mono text-slate-300">
              {isRunning ? `${Math.round(status.currentDb)} dB` : '-- dB'} /{' '}
              <span className="text-amber-300">{status.settings.thresholdDb} dB</span>
            </span>
          </div>

          <div className="relative h-3 rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-75 ${
                isAboveThreshold
                  ? 'bg-gradient-to-r from-emerald-500 via-teal-400 to-rose-500'
                  : 'bg-indigo-500/60'
              }`}
              style={{ width: `${isRunning ? levelPct : 0}%` }}
            />
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)]"
              style={{ left: `${thresholdPct}%` }}
              title={`Ngưỡng kích hoạt: ${status.settings.thresholdDb} dB`}
            />
          </div>

          <div className="flex items-center gap-2 pt-0.5">
            <span className="text-[10px] text-slate-500 shrink-0">Nhạy hơn</span>
            <input
              type="range"
              min={-65}
              max={-15}
              step={1}
              value={status.settings.thresholdDb}
              onChange={(e) => void updateSettings({ thresholdDb: Number(e.target.value) })}
              className="w-full accent-amber-400 h-1.5 cursor-pointer"
              aria-label="Ngưỡng phát hiện âm thanh theo dB"
            />
            <span className="text-[10px] text-slate-500 shrink-0">Ít nhiễu</span>
          </div>
        </div>

        {/* Action Buttons */}
        {!isRunning ? (
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStart('vox')}
              className="flex-1 py-2.5 px-3 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/20 transition cursor-pointer"
            >
              <Radio className="w-4 h-4" />
              Bật Giám Sát Tự Động
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStart('manual')}
              className="px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium transition cursor-pointer"
              title="Ghi liên tục thủ công không cần chờ ngưỡng âm thanh"
            >
              Ghi tay
            </button>
          </div>
        ) : (
          <div className="flex gap-2 pt-1">
            {(status.phase === 'recording' ||
              status.phase === 'silence-countdown' ||
              status.phase === 'paused') && (
              <>
                <button
                  type="button"
                  onClick={() => void handleForceSplit()}
                  className="flex-1 py-2 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer"
                  title="Lưu ngay đoạn hiện tại và chuẩn bị ghi đoạn mới"
                >
                  <Scissors className="w-3.5 h-3.5 text-amber-400" />
                  Tách đoạn
                </button>
                <button
                  type="button"
                  onClick={() => void handleTogglePause()}
                  className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium flex items-center justify-center gap-1 transition cursor-pointer"
                  title={status.phase === 'paused' ? 'Tiếp tục ghi' : 'Tạm dừng'}
                >
                  {status.phase === 'paused' ? (
                    <Play className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Pause className="w-3.5 h-3.5 text-sky-400" />
                  )}
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStop()}
              className="flex-1 py-2 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Dừng giám sát
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-2.5 flex items-start gap-2 text-[11px] text-rose-200 leading-relaxed">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Source & Split Mode Quick Settings */}
      <section className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-3 flex flex-col gap-2.5">
        {/* Source mode pills */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-400">Nguồn âm</span>
          <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-800">
            {(
              [
                { id: 'tab', label: 'Chỉ Tab', icon: Headphones },
                { id: 'tab-mic', label: 'Tab + Mic', icon: Mic },
                { id: 'mic', label: 'Chỉ Mic', icon: Mic },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const selected = status.settings.sourceMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => void updateSettings({ sourceMode: id as AudioSourceMode })}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition cursor-pointer disabled:opacity-60 ${
                    selected
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {(status.settings.sourceMode === 'tab-mic' || status.settings.sourceMode === 'mic') && (
          <div className="flex items-center justify-between text-[11px] bg-indigo-500/10 border border-indigo-500/20 rounded-lg px-2.5 py-1.5">
            <span className="text-indigo-200">Cần quyền Micro cho chế độ này</span>
            <button
              type="button"
              onClick={openMicPermission}
              className="text-indigo-300 hover:text-white underline font-medium cursor-pointer"
            >
              Cấp quyền
            </button>
          </div>
        )}

        {/* Silence timeout & split mode */}
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">Khi im lặng</span>
            <select
              value={status.settings.silenceAction}
              onChange={(e) =>
                void updateSettings({
                  silenceAction: e.target.value as VoxSettings['silenceAction'],
                })
              }
              className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
            >
              <option value="split">Tách từng file riêng</option>
              <option value="pause">Tạm dừng gộp 1 file</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">Chờ im lặng</span>
            <select
              value={status.settings.silenceTimeoutMs}
              onChange={(e) => void updateSettings({ silenceTimeoutMs: Number(e.target.value) })}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
            >
              <option value={2000}>2 giây (nhanh)</option>
              <option value={3500}>3.5 giây (chuẩn Aptis)</option>
              <option value={5000}>5 giây</option>
              <option value={8000}>8 giây (bài giảng)</option>
            </select>
          </label>
        </div>

        {/* Toggle advanced */}
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex items-center justify-between text-[11px] text-slate-400 hover:text-slate-200 pt-0.5 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1">
            <Sliders className="w-3 h-3" /> Tùy chỉnh lọc nhiễu & loa
          </span>
          <span>{showAdvanced ? 'Thu gọn' : 'Mở rộng'}</span>
        </button>

        {showAdvanced && (
          <div className="pt-1 border-t border-slate-800/80 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-300">Bỏ qua đoạn ngắn hơn</span>
              <select
                value={status.settings.minClipDurationMs}
                onChange={(e) =>
                  void updateSettings({ minClipDurationMs: Number(e.target.value) })
                }
                className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-200"
              >
                <option value={500}>0.5 giây</option>
                <option value={1500}>1.5 giây (lọc tiếng bíp)</option>
                <option value={3000}>3 giây</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-300 inline-flex items-center gap-1.5">
                {status.settings.muteTabPlayback ? (
                  <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                )}
                Phát tiếng ra loa khi ghi
              </span>
              <button
                type="button"
                onClick={() =>
                  void updateSettings({ muteTabPlayback: !status.settings.muteTabPlayback })
                }
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition ${
                  status.settings.muteTabPlayback
                    ? 'bg-slate-800 text-slate-400'
                    : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                }`}
              >
                {status.settings.muteTabPlayback ? 'Đang tắt tiếng' : 'Đang bật loa'}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Other tabs currently playing sound */}
      {!isRunning && otherAudibleTabs.length > 0 && (
        <section className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-2.5 space-y-1.5">
          <p className="text-[11px] font-medium text-emerald-300 flex items-center gap-1.5">
            <Volume2 className="w-3.5 h-3.5" />
            Phát hiện tab khác đang có âm thanh:
          </p>
          <div className="space-y-1 max-h-24 overflow-y-auto">
            {otherAudibleTabs.slice(0, 3).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => void focusTab(tab.id)}
                className="w-full text-left px-2 py-1 rounded-lg bg-slate-950/60 hover:bg-slate-950 text-[11px] text-slate-200 flex items-center justify-between gap-2 cursor-pointer transition"
              >
                <span className="truncate">{tab.title}</span>
                <span className="shrink-0 text-emerald-400 font-medium">Chuyển tới</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Recently captured clips in this session */}
      {sessionClips.length > 0 && (
        <section className="rounded-xl border border-slate-800/80 bg-slate-900/40 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">
              Vừa tự tách trong buổi này
            </span>
            <button
              type="button"
              onClick={() => openLibrary(status.activeSessionId ?? undefined)}
              className="text-[11px] text-indigo-400 hover:text-indigo-300 cursor-pointer"
            >
              Mở nghe lại →
            </button>
          </div>
          <div className="space-y-1">
            {sessionClips.map((clip) => (
              <div
                key={clip.id}
                onClick={() => openLibrary(clip.sessionId)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-950/70 hover:bg-slate-900 border border-slate-800/60 flex items-center justify-between text-[11px] cursor-pointer transition"
              >
                <span className="truncate font-medium text-slate-200">{clip.title}</span>
                <span className="shrink-0 text-slate-400 font-mono ml-2">
                  {formatDuration(clip.durationMs)} • {formatBytes(clip.sizeBytes)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
