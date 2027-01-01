import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CheckCircle2, Mic, ShieldAlert } from 'lucide-react';
import '../styles/global.css';

function MicPermissionsApp() {
  const [state, setState] = useState<'idle' | 'granted' | 'denied'>('idle');
  const [message, setMessage] = useState('');

  const requestMic = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setState('granted');
      setMessage(
        'Đã cấp quyền Micro thành công! Bạn có thể đóng tab này và chọn chế độ "Tab + Mic" hoặc "Chỉ Mic" trong VoxStudy.',
      );
    } catch (err) {
      setState('denied');
      setMessage(
        err instanceof Error
          ? `Không thể truy cập Micro: ${err.message}. Hãy kiểm tra biểu tượng ổ khóa trên thanh địa chỉ và cho phép Micro.`
          : 'Không thể truy cập Micro.',
      );
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-slate-950 text-slate-100">
      <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-11 h-11 rounded-xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
            <Mic className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-semibold">Cấp quyền Micro cho VoxStudy</h1>
            <p className="text-xs text-slate-400">Chỉ cần thực hiện 1 lần duy nhất</p>
          </div>
        </div>

        <p className="text-sm text-slate-300 leading-relaxed mb-5">
          Nếu bạn muốn ghi thêm giọng nói của mình (chế độ <strong>Tab + Mic</strong> hoặc{' '}
          <strong>Chỉ Mic</strong> để luyện Speaking Aptis), trình duyệt cần bạn xác nhận quyền
          Micro tại trang này.
        </p>

        {state === 'granted' ? (
          <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/30 p-4 flex gap-3 items-start text-sm text-emerald-200">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium text-emerald-300 mb-1">Hoàn tất!</p>
              <p>{message}</p>
            </div>
          </div>
        ) : (
          <>
            {state === 'denied' && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-3.5 flex gap-2.5 items-start text-xs text-rose-200 mb-4">
                <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <p>{message}</p>
              </div>
            )}
            <button
              type="button"
              onClick={requestMic}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white font-medium text-sm transition cursor-pointer"
            >
              Cho phép sử dụng Micro
            </button>
          </>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MicPermissionsApp />
  </React.StrictMode>,
);
