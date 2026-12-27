import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import {
  deleteBook as dbDeleteBook,
  getDb,
  getReadingStats,
  listBooks,
  listCollections,
  loadLanSyncConfig,
  loadStoredSettings,
  saveStoredSettings,
} from '../db/database';
import { removeBookFiles } from '../services/bookImporter';
import {
  downloadEmbeddingModel,
  getEmbeddingModelStatus,
  indexPendingLibraryVectors,
} from '../services/embeddings';
import { hasCloudSessionToken, syncWithGnorilCloud } from '../services/cloudSyncClient';
import { syncWithDesktop } from '../services/lanSyncClient';
import { DESKTOP_PALETTES, getDesktopPaletteById, PALETTES, type Palette, type ThemeMode } from '../theme/palettes';
import {
  DEFAULT_LLM_SETTINGS,
  DEFAULT_READER_SETTINGS,
  type Book,
  type Collection,
  type LLMSettings,
  type ReaderSettings,
} from '../types';

const API_KEY_STORAGE_KEY = 'gnoril_llm_api_key';

interface AppState {
  ready: boolean;
  initError: string | null;
  theme: ThemeMode;
  paletteId: string | null;
  palette: Palette;
  readerSettings: ReaderSettings;
  llmSettings: LLMSettings;
  books: Book[];
  collections: Collection[];
  stats: { totalMinutes: number; currentStreak: number; activeDays: number };

  bootstrap: () => Promise<void>;
  refreshLibrary: () => void;
  setTheme: (theme: ThemeMode) => void;
  setPalette: (id: string) => void;
  updateReaderSettings: (patch: Partial<ReaderSettings>) => void;
  updateLlmSettings: (patch: Partial<LLMSettings>) => Promise<void>;
  removeBook: (book: Book) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  initError: null,
  theme: 'dark',
  paletteId: 'charcoal',
  palette: PALETTES.dark,
  readerSettings: { ...DEFAULT_READER_SETTINGS },
  llmSettings: { ...DEFAULT_LLM_SETTINGS },
  books: [],
  collections: [],
  stats: { totalMinutes: 0, currentStreak: 0, activeDays: 0 },

  bootstrap: async () => {
    try {
      getDb();
      const stored = loadStoredSettings();
      let apiKey = '';
      try {
        if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
          apiKey = window.localStorage.getItem(API_KEY_STORAGE_KEY) || '';
        } else {
          apiKey = (await SecureStore.getItemAsync(API_KEY_STORAGE_KEY)) || '';
        }
      } catch {
        apiKey = '';
      }

      set({
        ready: true,
        initError: null,
        theme: stored.theme,
        palette: PALETTES[stored.theme],
        readerSettings: stored.reader,
        llmSettings: { ...stored.llm, apiKey },
        books: listBooks(),
        collections: listCollections(),
        stats: getReadingStats(),
      });

      // Automatically fetch the local ONNX embedding model and index pending passages in the background
      if (Platform.OS !== 'web') {
        void (async () => {
          try {
            const status = getEmbeddingModelStatus();
            if (!status.modelDownloaded) {
              await downloadEmbeddingModel();
            }
            await indexPendingLibraryVectors();
          } catch {
            // Silent background retry on next launch when offline
          }
        })();
      }
      // Silently auto-sync with paired Desktop or Gnoril Cloud on app launch
      if (Platform.OS !== 'web') {
        void (async () => {
          try {
            const cfg = loadLanSyncConfig();
            if (cfg && cfg.serverUrl) {
              await syncWithDesktop();
              get().refreshLibrary();
            }
          } catch {
            // Silent when Desktop is offline or on a different Wi-Fi network
          }
          try {
            if (await hasCloudSessionToken()) {
              await syncWithGnorilCloud();
              get().refreshLibrary();
            }
          } catch {
            // Silent when offline or cloud token expired
          }
        })();
      }
    } catch (err: any) {
      console.error('Gnoril bootstrap error:', err);
      set({
        ready: true,
        initError: err?.message || String(err),
      });
    }
  },

  refreshLibrary: () => {
    set({
      books: listBooks(),
      collections: listCollections(),
      stats: getReadingStats(),
    });
  },

  setTheme: (theme) => {
    const state = get();
    const defaultId = theme === 'light' ? 'paper' : theme === 'sepia' ? 'sepia' : 'charcoal';
    saveStoredSettings({
      theme,
      reader: state.readerSettings,
      llm: { baseUrl: state.llmSettings.baseUrl, model: state.llmSettings.model },
    });
    set({ theme, paletteId: defaultId, palette: PALETTES[theme] });
  },

  setPalette: (id) => {
    const state = get();
    const found = getDesktopPaletteById(id) || DESKTOP_PALETTES[0];
    saveStoredSettings({
      theme: found.mode,
      reader: state.readerSettings,
      llm: { baseUrl: state.llmSettings.baseUrl, model: state.llmSettings.model },
    });
    set({ paletteId: found.id, theme: found.mode, palette: found });
  },

  updateReaderSettings: (patch) => {
    const state = get();
    const nextReader = { ...state.readerSettings, ...patch };
    saveStoredSettings({
      theme: state.theme,
      reader: nextReader,
      llm: { baseUrl: state.llmSettings.baseUrl, model: state.llmSettings.model },
    });
    set({ readerSettings: nextReader });
  },

  updateLlmSettings: async (patch) => {
    const state = get();
    const nextLlm = { ...state.llmSettings, ...patch };
    saveStoredSettings({
      theme: state.theme,
      reader: state.readerSettings,
      llm: { baseUrl: nextLlm.baseUrl, model: nextLlm.model },
    });
    if (patch.apiKey !== undefined) {
      try {
        if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
          if (patch.apiKey.trim()) {
            window.localStorage.setItem(API_KEY_STORAGE_KEY, patch.apiKey.trim());
          } else {
            window.localStorage.removeItem(API_KEY_STORAGE_KEY);
          }
        } else if (patch.apiKey.trim()) {
          await SecureStore.setItemAsync(API_KEY_STORAGE_KEY, patch.apiKey.trim());
        } else {
          await SecureStore.deleteItemAsync(API_KEY_STORAGE_KEY);
        }
      } catch {
        // ignore storage errors
      }
    }
    set({ llmSettings: nextLlm });
  },

  removeBook: (book) => {
    dbDeleteBook(book.id);
    if (!book.file_uri.startsWith('sample://')) {
      removeBookFiles(book.file_uri, book.cover_uri);
    }
    get().refreshLibrary();
  },
}));
