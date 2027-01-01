import { DEFAULT_VOX_SETTINGS, type VoxSettings } from './types';

const STORAGE_KEY = 'voxstudy_settings_v1';

export async function loadSettings(): Promise<VoxSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return { ...DEFAULT_VOX_SETTINGS };
  }
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const stored = result[STORAGE_KEY] as Partial<VoxSettings> | undefined;
  return {
    ...DEFAULT_VOX_SETTINGS,
    ...(stored ?? {}),
  };
}

export async function saveSettings(patch: Partial<VoxSettings>): Promise<VoxSettings> {
  const current = await loadSettings();
  const next: VoxSettings = { ...current, ...patch };
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
  }
  return next;
}
