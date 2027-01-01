import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  FastForward,
  Loader2,
  Pause,
  Play,
  Repeat,
  Rewind,
  SkipBack,
  SkipForward,
  Star,
  Trash2,
} from 'lucide-react';
import { getClipBlob } from '../shared/db';
import { convertAudioBlobToMp3 } from '../shared/exporters/mp3-encoder';
import { convertAudioBlobToWav } from '../shared/exporters/wav-encoder';
import type { AudioClip, ExportFormat } from '../shared/types';
import { formatBytes, formatDateTime, formatDuration, sanitizeFilename } from '../shared/utils';

const SPEEDS = [0.75, 0.9, 1, 1.25, 1.5] as const;

interface StudyPlayerProps {
  clip: AudioClip;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onUpdateClip: (
    clipId: string,
    patch: Partial<Pick<AudioClip, 'title' | 'note' | 'starred'>>,
  ) => Promise<void>;
  onDeleteClip: (clipId: string) => Promise<void>;
}

export function StudyPlayer({
  clip,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onUpdateClip,
  onDeleteClip,
}: StudyPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loadingAudio, setLoadingAudio] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(clip.durationMs / 1000);
  const [speed, setSpeed] = useState<number>(1);
  const [loop, setLoop] = useState(false);
  const [autoNext, setAutoNext] = useState(true);

  const [titleDraft, setTitleDraft] = useState(clip.title);
  const [noteDraft, setNoteDraft] = useState(clip.note);
  const [savedNotice, setSavedNotice] = useState(false);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    setTitleDraft(clip.title);
    setNoteDraft(clip.note);
    setExportError(null);
    setCurrentTimeSec(0);
    setDurationSec(Math.max(0.1, clip.durationMs / 1000));
    setPlaying(false);
  }, [clip.id, clip.title, clip.note, clip.durationMs]);

  // Tải Blob âm thanh từ IndexedDB mỗi khi đổi clip
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setLoadingAudio(true);

    getClipBlob(clip.id)
      .then((blob) => {
        if (!active) return;
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          setAudioUrl(objectUrl);
        } else {
          setAudioUrl(null);
        }
      })
      .finally(() => {
        if (active) setLoadingAudio(false);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [clip.id]);

  // Áp dụng tốc độ phát và loop lên thẻ audio
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = speed;
    audio.loop = loop;
  }, [speed, loop, audioUrl]);

  // Phím tắt tiện luyện nghe: Space (Phát/Dừng), Left/Right (-5s/+5s)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        skipBy(-5);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        skipBy(5);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !audioUrl) return;
    if (audio.paused) {
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  };

  const skipBy = (deltaSec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const maxDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationSec;
    audio.currentTime = Math.max(0, Math.min(maxDur, audio.currentTime + deltaSec));
    setCurrentTimeSec(audio.currentTime);
  };

  const handleSeek = (nextSec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = nextSec;
    setCurrentTimeSec(nextSec);
  };

  const commitTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === clip.title) {
      setTitleDraft(clip.title);
      return;
    }
    await onUpdateClip(clip.id, { title: trimmed });
    flashSaved();
  };

  const commitNote = async () => {
    if (noteDraft === clip.note) return;
    await onUpdateClip(clip.id, { note: noteDraft });
    flashSaved();
  };

  const flashSaved = () => {
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1600);
  };

  const handleExport = async (format: ExportFormat) => {
    setExporting(format);
    setExportError(null);
    try {
      const rawBlob = await getClipBlob(clip.id);
      if (!rawBlob) throw new Error('Không tìm thấy dữ liệu âm thanh của đoạn này.');

      let outBlob = rawBlob;
      if (format === 'wav') {
        outBlob = await convertAudioBlobToWav(rawBlob);
      } else if (format === 'mp3') {
        outBlob = await convertAudioBlobToMp3(rawBlob, 128);
      }

      const filename = `${sanitizeFilename(clip.title)}.${format}`;
      const url = URL.createObjectURL(outBlob);
      try {
        if (typeof chrome !== 'undefined' && chrome.downloads?.download) {
          await chrome.downloads.download({ url, filename, saveAs: false });
        } else {
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          a.click();
        }
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Xuất file thất bại.');
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Clip Title + Star + Delete */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <input
            type="text"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => void commitTitle()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                (e.target as HTMLInputElement).blur();
              }
            }}
            className="w-full bg-transparent text-lg font-bold text-slate-100 border-b border-transparent hover:border-slate-700 focus:border-indigo-500 outline-none pb-0.5 transition"
            placeholder="Đặt tên đoạn nghe (VD: Part 1 - Q3)"
          />
          <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs text-slate-400">
            <span>{formatDateTime(clip.createdAt)}</span>
            <span>•</span>
            <span>{formatDuration(clip.durationMs)}</span>
            <span>•</span>
            <span>{formatBytes(clip.sizeBytes)}</span>
            {clip.sourceTitle && (
              <>
                <span>•</span>
                <span className="truncate max-w-[260px]" title={clip.sourceUrl}>
                  {clip.sourceTitle}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void onUpdateClip(clip.id, { starred: !clip.starred })}
            className={`p-2 rounded-xl border transition cursor-pointer ${
              clip.starred
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-amber-300'
            }`}
            title={clip.starred ? 'Bỏ đánh dấu câu khó' : 'Đánh dấu câu khó để ôn lại'}
          >
            <Star className={`w-4 h-4 ${clip.starred ? 'fill-current' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Xóa đoạn "${clip.title}" khỏi thư viện?`)) {
                void onDeleteClip(clip.id);
              }
            }}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-400 hover:border-rose-500/30 transition cursor-pointer"
            title="Xóa đoạn này"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Study Audio Player */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-4">
        <audio
          ref={audioRef}
          src={audioUrl ?? undefined}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0) {
              setDurationSec(dur);
            }
          }}
          onTimeUpdate={(e) => {
            setCurrentTimeSec(e.currentTarget.currentTime);
            const dur = e.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0 && dur !== durationSec) {
              setDurationSec(dur);
            }
          }}
          onEnded={() => {
            setPlaying(false);
            if (!loop && autoNext && hasNext) {
              onNext();
            }
          }}
        />

        {/* Scrubber */}
        <div className="space-y-1.5">
          <input
            type="range"
            min={0}
            max={Math.max(0.1, durationSec)}
            step={0.05}
            value={Math.min(currentTimeSec, durationSec)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            disabled={loadingAudio || !audioUrl}
            className="w-full accent-indigo-500 h-1.5 cursor-pointer"
            aria-label="Thanh tiến trình phát âm thanh"
          />
          <div className="flex justify-between text-[11px] font-mono text-slate-400">
            <span>{formatDuration(currentTimeSec * 1000)}</span>
            <span>{formatDuration(durationSec * 1000)}</span>
          </div>
        </div>

        {/* Main Transport Controls */}
        <div className="flex items-center justify-center gap-2.5">
          <button
            type="button"
            disabled={!hasPrev}
            onClick={onPrev}
            className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-800 disabled:opacity-35 text-slate-200 cursor-pointer transition"
            title="Đoạn trước"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => skipBy(-5)}
            className="px-2.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-200 text-xs font-medium flex items-center gap-1 cursor-pointer transition"
            title="Tua lùi 5 giây (Phím ←)"
          >
            <Rewind className="w-3.5 h-3.5" />
            <span>-5s</span>
          </button>

          <button
            type="button"
            disabled={loadingAudio || !audioUrl}
            onClick={togglePlay}
            className="w-12 h-12 rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 hover:from-indigo-400 hover:to-violet-500 disabled:opacity-40 text-white flex items-center justify-center shadow-lg shadow-indigo-600/30 cursor-pointer transition"
            title="Phát / Tạm dừng (Phím Space)"
          >
            {loadingAudio ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : playing ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => skipBy(5)}
            className="px-2.5 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-200 text-xs font-medium flex items-center gap-1 cursor-pointer transition"
            title="Tua tới 5 giây (Phím →)"
          >
            <span>+5s</span>
            <FastForward className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={!hasNext}
            onClick={onNext}
            className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-800 disabled:opacity-35 text-slate-200 cursor-pointer transition"
            title="Đoạn tiếp theo"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        {/* Speed + Loop + Auto-Next bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
          <div className="flex items-center gap-1">
            <span className="text-[11px] text-slate-400 mr-1">Tốc độ:</span>
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSpeed(s)}
                className={`px-2 py-1 rounded-md text-[11px] font-mono cursor-pointer transition ${
                  speed === s
                    ? 'bg-indigo-600 text-white font-semibold'
                    : 'bg-slate-950 text-slate-400 hover:text-slate-200'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLoop((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 border cursor-pointer transition ${
                loop
                  ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
              title="Lặp đi lặp lại đoạn này"
            >
              <Repeat className="w-3.5 h-3.5" />
              Lặp lại
            </button>
            <button
              type="button"
              onClick={() => setAutoNext((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer transition ${
                autoNext
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
              title="Tự động chuyển sang đoạn kế tiếp sau khi nghe xong"
            >
              Tự phát tiếp
            </button>
          </div>
        </div>
      </div>

      {/* Export Controls */}
      <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-300 font-medium flex items-center gap-1.5">
          <Download className="w-3.5 h-3.5 text-indigo-400" />
          Tải file về máy (để nghe trên điện thoại):
        </span>
        <div className="flex items-center gap-1.5">
          {(['mp3', 'wav', 'webm'] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport(fmt)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium text-slate-100 flex items-center gap-1.5 cursor-pointer transition uppercase"
            >
              {exporting === fmt && <Loader2 className="w-3 h-3 animate-spin" />}
              .{fmt}
            </button>
          ))}
        </div>
        {exportError && <p className="w-full text-xs text-rose-400 mt-1">{exportError}</p>}
      </div>

      {/* Study Notes / Transcript / Answer Key */}
      <div className="flex-1 flex flex-col gap-1.5 min-h-[160px]">
        <div className="flex items-center justify-between">
          <label htmlFor="clip-study-note" className="text-xs font-medium text-slate-300">
            Ghi chú ôn tập / Đáp án / Từ vựng mới
          </label>
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
              <Check className="w-3 h-3" /> Đã lưu
            </span>
          )}
        </div>
        <textarea
          id="clip-study-note"
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          onBlur={() => void commitNote()}
          placeholder="Ghi lại đáp án đúng, từ khóa nghe được hoặc câu bạn hay nghe nhầm... (Tự lưu khi bấm ra ngoài)"
          className="flex-1 w-full rounded-xl bg-slate-900/70 border border-slate-800 focus:border-indigo-500 p-3 text-sm text-slate-100 placeholder:text-slate-500 outline-none resize-none leading-relaxed"
        />
        <p className="text-[11px] text-slate-500">
          Mẹo phím tắt: <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300">Space</kbd>{' '}
          Phát/Dừng • <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300">←</kbd>{' '}
          <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-300">→</kbd> Tua 5 giây
        </p>
      </div>
    </div>
  );
}
