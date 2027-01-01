import { createSession, recoverIncompleteClips } from '../shared/db';
import { loadSettings, saveSettings } from '../shared/settings';
import {
  INITIAL_RECORDER_STATUS,
  type AudibleTabInfo,
  type BackgroundRequest,
  type OffscreenRequest,
  type RecorderStatus,
  type RecordMode,
  type RuntimeBroadcast,
  type StudySession,
  type VoxSettings,
} from '../shared/types';
import { createId, extractHost, formatSessionDate } from '../shared/utils';

const OFFSCREEN_URL = 'offscreen.html';

let currentStatus: RecorderStatus = { ...INITIAL_RECORDER_STATUS };
let creatingOffscreen: Promise<void> | null = null;

function isRestrictedUrl(url?: string): boolean {
  if (!url) return true;
  return (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

async function hasOffscreenDocument(): Promise<boolean> {
  const offscreenFullUrl = chrome.runtime.getURL(OFFSCREEN_URL);
  if ('getContexts' in chrome.runtime) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [offscreenFullUrl],
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument(): Promise<void> {
  if (await hasOffscreenDocument()) return;
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }
  creatingOffscreen = chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: 'Ghi âm và phân tích mức âm thanh tự động (VOX) cho tab học tập.',
  });
  try {
    await creatingOffscreen;
  } finally {
    creatingOffscreen = null;
  }
}

async function closeOffscreenIfOpen(): Promise<void> {
  if (await hasOffscreenDocument()) {
    await chrome.offscreen.closeDocument().catch(() => {});
  }
}

async function sendToOffscreen<T = { ok: boolean; status?: RecorderStatus; error?: string }>(
  message: OffscreenRequest,
): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

function updateBadge(status: RecorderStatus): void {
  switch (status.phase) {
    case 'idle':
      void chrome.action.setBadgeText({ text: '' });
      break;
    case 'standby':
      void chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
      void chrome.action.setBadgeText({
        text: status.clipsCapturedInSession > 0 ? String(status.clipsCapturedInSession) : 'WAIT',
      });
      break;
    case 'recording':
      void chrome.action.setBadgeBackgroundColor({ color: '#e11d48' });
      void chrome.action.setBadgeText({ text: 'REC' });
      break;
    case 'silence-countdown':
      void chrome.action.setBadgeBackgroundColor({ color: '#ea580c' });
      void chrome.action.setBadgeText({ text: '...' });
      break;
    case 'paused':
      void chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
      void chrome.action.setBadgeText({ text: 'II' });
      break;
  }
}

async function getActiveTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

async function startWatching(
  requestedTabId: number | undefined,
  recordMode: RecordMode,
  settings: VoxSettings,
): Promise<{ ok: boolean; status?: RecorderStatus; error?: string }> {
  await saveSettings(settings);

  let targetTab: chrome.tabs.Tab | undefined;
  if (requestedTabId !== undefined) {
    try {
      targetTab = await chrome.tabs.get(requestedTabId);
    } catch {
      targetTab = await getActiveTab();
    }
  } else {
    targetTab = await getActiveTab();
  }

  let streamId: string | null = null;
  const needsTabCapture = settings.sourceMode === 'tab' || settings.sourceMode === 'tab-mic';

  if (needsTabCapture) {
    if (!targetTab?.id) {
      return { ok: false, error: 'Không tìm thấy tab đang mở để ghi âm.' };
    }
    if (isRestrictedUrl(targetTab.url)) {
      return {
        ok: false,
        error:
          'Không thể ghi âm trên trang nội bộ của trình duyệt (chrome://). Hãy chuyển sang tab trang học của bạn rồi thử lại.',
      };
    }

    try {
      streamId = await new Promise<string>((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: targetTab.id }, (id) => {
          const lastErr = chrome.runtime.lastError;
          if (lastErr) {
            reject(new Error(lastErr.message));
            return;
          }
          if (!id) {
            reject(new Error('Không nhận được streamId từ trình duyệt.'));
            return;
          }
          resolve(id);
        });
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('activeTab') || raw.includes('invoked')) {
        return {
          ok: false,
          error:
            'Hãy mở trực tiếp tab bạn muốn ghi âm rồi bấm vào biểu tượng VoxStudy (hoặc nhấn Alt+Shift+W) để cấp quyền cho tab đó.',
        };
      }
      return { ok: false, error: `Không lấy được quyền ghi âm tab: ${raw}` };
    }
  }

  const now = Date.now();
  const tabTitle = targetTab?.title?.trim() || (needsTabCapture ? 'Buổi học' : 'Luyện nói (Micro)');
  const tabUrl = targetTab?.url ?? '';
  const session: StudySession = {
    id: createId('session'),
    title: `${formatSessionDate(now)} • ${tabTitle.slice(0, 60)}`,
    sourceUrl: tabUrl,
    sourceHost: needsTabCapture ? extractHost(tabUrl) : 'Micro',
    createdAt: now,
    updatedAt: now,
  };
  await createSession(session);

  await ensureOffscreenDocument();
  const response = await sendToOffscreen({
    type: 'OFFSCREEN_START',
    streamId,
    tabId: targetTab?.id ?? null,
    tabTitle,
    tabUrl,
    sessionId: session.id,
    recordMode,
    settings,
  });

  if (!response?.ok) {
    await closeOffscreenIfOpen();
    return {
      ok: false,
      error: response?.error || 'Không thể khởi động bộ ghi âm.',
    };
  }

  if (response.status) {
    currentStatus = response.status;
    updateBadge(currentStatus);
  }
  return { ok: true, status: currentStatus };
}

async function stopWatching(): Promise<{ ok: boolean; status: RecorderStatus }> {
  if (await hasOffscreenDocument()) {
    try {
      const res = await sendToOffscreen({ type: 'OFFSCREEN_STOP' });
      if (res?.status) {
        currentStatus = res.status;
      }
    } catch {
      // Offscreen đã đóng
    }
    await closeOffscreenIfOpen();
  }

  const savedSettings = await loadSettings();
  currentStatus = {
    ...INITIAL_RECORDER_STATUS,
    settings: savedSettings,
  };
  updateBadge(currentStatus);
  return { ok: true, status: currentStatus };
}

async function getCurrentStatus(): Promise<RecorderStatus> {
  if (await hasOffscreenDocument()) {
    try {
      const res = await sendToOffscreen({ type: 'OFFSCREEN_PING' });
      if (res?.ok && res.status) {
        currentStatus = res.status;
        updateBadge(currentStatus);
        return currentStatus;
      }
    } catch {
      // Fallback sang trạng thái idle nếu offscreen không phản hồi
    }
  }
  const settings = await loadSettings();
  currentStatus = { ...INITIAL_RECORDER_STATUS, settings };
  updateBadge(currentStatus);
  return currentStatus;
}

async function listAudibleTabs(): Promise<AudibleTabInfo[]> {
  const tabs = await chrome.tabs.query({});
  const result: AudibleTabInfo[] = [];
  for (const tab of tabs) {
    if (!tab.id || isRestrictedUrl(tab.url)) continue;
    result.push({
      id: tab.id,
      title: tab.title || extractHost(tab.url ?? ''),
      url: tab.url || '',
      favIconUrl: tab.favIconUrl,
      audible: Boolean(tab.audible),
      active: Boolean(tab.active),
    });
  }
  result.sort((a, b) => {
    if (a.audible !== b.audible) return a.audible ? -1 : 1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return 0;
  });
  return result;
}

async function openLibraryTab(sessionId?: string): Promise<void> {
  const baseUrl = chrome.runtime.getURL('library.html');
  const targetUrl = sessionId ? `${baseUrl}#session=${encodeURIComponent(sessionId)}` : baseUrl;
  const existing = await chrome.tabs.query({ url: `${baseUrl}*` });
  if (existing.length > 0 && existing[0].id !== undefined) {
    await chrome.tabs.update(existing[0].id, { active: true, url: targetUrl });
    if (existing[0].windowId !== undefined) {
      await chrome.windows.update(existing[0].windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url: targetUrl });
}

async function openMicPermissionsTab(): Promise<void> {
  const url = chrome.runtime.getURL('permissions.html');
  const existing = await chrome.tabs.query({ url });
  if (existing.length > 0 && existing[0].id !== undefined) {
    await chrome.tabs.update(existing[0].id, { active: true });
    return;
  }
  await chrome.tabs.create({ url });
}

chrome.runtime.onInstalled.addListener(() => {
  void recoverIncompleteClips().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  void recoverIncompleteClips().catch(() => {});
});

chrome.tabs.onRemoved.addListener((closedTabId) => {
  if (currentStatus.phase !== 'idle' && currentStatus.activeTabId === closedTabId) {
    void stopWatching();
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-watch') return;
  const status = await getCurrentStatus();
  if (status.phase !== 'idle') {
    await stopWatching();
    return;
  }
  const settings = await loadSettings();
  await startWatching(undefined, 'vox', settings);
});

chrome.runtime.onMessage.addListener(
  (message: BackgroundRequest | RuntimeBroadcast, _sender, sendResponse) => {
    if (!message || typeof message !== 'object' || !('type' in message)) return false;

    if (message.type === 'RECORDER_STATUS_UPDATE') {
      currentStatus = message.status;
      updateBadge(currentStatus);
      return false;
    }

    if (message.type === 'CLIP_SAVED' || message.type === 'OFFSCREEN_ERROR') {
      return false;
    }

    switch (message.type) {
      case 'BG_GET_STATUS':
        getCurrentStatus()
          .then((status) => sendResponse({ ok: true, status }))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;

      case 'BG_START_WATCH':
        startWatching(message.tabId, message.recordMode, message.settings)
          .then((res) => sendResponse(res))
          .catch((err) =>
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        return true;

      case 'BG_STOP_WATCH':
        stopWatching()
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;

      case 'BG_FORCE_SPLIT_CLIP':
        hasOffscreenDocument()
          .then(async (hasDoc) => {
            if (!hasDoc) return { ok: false, error: 'Chưa có phiên ghi âm nào đang chạy.' };
            const res = await sendToOffscreen({ type: 'OFFSCREEN_FORCE_SPLIT' });
            if (res.status) {
              currentStatus = res.status;
              updateBadge(currentStatus);
            }
            return res;
          })
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;

      case 'BG_TOGGLE_PAUSE':
        hasOffscreenDocument()
          .then(async (hasDoc) => {
            if (!hasDoc) return { ok: false, error: 'Chưa có phiên ghi âm nào đang chạy.' };
            const res = await sendToOffscreen({ type: 'OFFSCREEN_TOGGLE_PAUSE' });
            if (res.status) {
              currentStatus = res.status;
              updateBadge(currentStatus);
            }
            return res;
          })
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;

      case 'BG_UPDATE_SETTINGS':
        saveSettings(message.settings)
          .then(async (nextSettings) => {
            currentStatus = { ...currentStatus, settings: nextSettings };
            if (await hasOffscreenDocument()) {
              const res = await sendToOffscreen({
                type: 'OFFSCREEN_UPDATE_SETTINGS',
                settings: nextSettings,
              });
              if (res?.status) {
                currentStatus = res.status;
              }
            }
            sendResponse({ ok: true, status: currentStatus });
          })
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;

      case 'BG_LIST_AUDIBLE_TABS':
        listAudibleTabs()
          .then((tabs) => sendResponse({ ok: true, tabs }))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;

      case 'BG_FOCUS_TAB':
        chrome.tabs
          .update(message.tabId, { active: true })
          .then(async (tab) => {
            if (tab?.windowId !== undefined) {
              await chrome.windows.update(tab.windowId, { focused: true });
            }
            sendResponse({ ok: true });
          })
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;

      case 'BG_OPEN_LIBRARY':
        openLibraryTab(message.sessionId)
          .then(() => sendResponse({ ok: true }))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;

      case 'BG_OPEN_MIC_PERMISSIONS':
        openMicPermissionsTab()
          .then(() => sendResponse({ ok: true }))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;

      default:
        return false;
    }
  },
);
