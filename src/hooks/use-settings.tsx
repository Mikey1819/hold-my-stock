import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';

import { type AppColors, buildPalette } from '@/constants/theme';
import { loadUserSettings, saveUserSettings } from '@/db/settingsRepo';
import {
  DEFAULT_QUICK_TICKERS,
  DEFAULT_USER_SETTINGS,
  normalizeUserSettings,
  TEXT_SCALE_FACTORS,
  type UserSettings,
} from '@/types/settings';
import { DEFAULT_THESIS_TAGS } from '@/types/trade';
import { normalizeUsTicker } from '@/utils/pricing';

interface SettingsContextValue {
  settings: UserSettings;
  loaded: boolean;
  resolvedScheme: 'light' | 'dark';
  palette: AppColors;
  fontScale: number;
  updateSettings: (patch: Partial<UserSettings>) => Promise<void>;
  replaceSettings: (next: UserSettings) => Promise<void>;
  addCustomTag: (tag: string) => Promise<boolean>;
  removeThesisTag: (tag: string) => Promise<void>;
  resetDefaultTags: () => Promise<void>;
  addQuickTicker: (symbol: string) => Promise<boolean>;
  removeQuickTicker: (symbol: string) => Promise<void>;
  resetQuickTickers: () => Promise<void>;
  resetAllSettings: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_USER_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    void loadUserSettings().then((stored) => {
      if (active) {
        setSettings(stored);
        setLoaded(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const persist = useCallback(async (next: UserSettings) => {
    const normalized = normalizeUserSettings(next);
    setSettings(normalized);
    await saveUserSettings(normalized);
  }, []);

  const updateSettings = useCallback(
    async (patch: Partial<UserSettings>) => {
      await persist({ ...settings, ...patch });
    },
    [settings, persist]
  );

  const replaceSettings = useCallback(
    async (next: UserSettings) => {
      await persist(next);
    },
    [persist]
  );

  const addCustomTag = useCallback(
    async (rawTag: string): Promise<boolean> => {
      const cleaned = rawTag.trim();
      if (!cleaned || cleaned.length > 32) return false;
      if (
        settings.thesisTags.some(
          (t) => t.toLowerCase() === cleaned.toLowerCase()
        )
      ) {
        return false;
      }
      await persist({
        ...settings,
        thesisTags: [...settings.thesisTags, cleaned],
      });
      return true;
    },
    [settings, persist]
  );

  const removeThesisTag = useCallback(
    async (tag: string) => {
      const nextTags = settings.thesisTags.filter((t) => t !== tag);
      if (nextTags.length === 0) return;
      await persist({ ...settings, thesisTags: nextTags });
    },
    [settings, persist]
  );

  const resetDefaultTags = useCallback(async () => {
    await persist({ ...settings, thesisTags: [...DEFAULT_THESIS_TAGS] });
  }, [settings, persist]);

  const addQuickTicker = useCallback(
    async (rawSymbol: string): Promise<boolean> => {
      const sym = normalizeUsTicker(rawSymbol);
      if (!sym || !/^[A-Z]{1,6}(?:-[A-Z])?$/.test(sym)) return false;
      if (settings.quickTickers.length >= 12) return false;
      if (settings.quickTickers.includes(sym)) return false;
      await persist({
        ...settings,
        quickTickers: [...settings.quickTickers, sym],
      });
      return true;
    },
    [settings, persist]
  );

  const removeQuickTicker = useCallback(
    async (symbol: string) => {
      const next = settings.quickTickers.filter((s) => s !== symbol);
      if (next.length === 0) return;
      await persist({ ...settings, quickTickers: next });
    },
    [settings, persist]
  );

  const resetQuickTickers = useCallback(async () => {
    await persist({ ...settings, quickTickers: [...DEFAULT_QUICK_TICKERS] });
  }, [settings, persist]);

  const resetAllSettings = useCallback(async () => {
    await persist({
      ...DEFAULT_USER_SETTINGS,
      thesisTags: [...DEFAULT_THESIS_TAGS],
      quickTickers: [...DEFAULT_QUICK_TICKERS],
    });
  }, [persist]);

  const isOled = settings.theme === 'oled';
  const resolvedScheme: 'light' | 'dark' =
    settings.theme === 'system'
      ? systemScheme === 'dark'
        ? 'dark'
        : 'light'
      : settings.theme === 'light'
        ? 'light'
        : 'dark';

  const palette = useMemo(
    () => buildPalette(resolvedScheme, settings.accent, isOled),
    [resolvedScheme, settings.accent, isOled]
  );

  const fontScale = TEXT_SCALE_FACTORS[settings.textSize];

  return (
    <SettingsContext.Provider
      value={{
        settings,
        loaded,
        resolvedScheme,
        palette,
        fontScale,
        updateSettings,
        replaceSettings,
        addCustomTag,
        removeThesisTag,
        resetDefaultTags,
        addQuickTicker,
        removeQuickTicker,
        resetQuickTickers,
        resetAllSettings,
      }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error('useSettings must be used within SettingsProvider');
  }
  return ctx;
}
