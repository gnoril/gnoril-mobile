import type {
  Annotation,
  AppSettings,
  Book,
  BookChunk,
  Bookmark,
  ChatCitation,
  ChatMessage,
  ChatSession,
  Collection,
  TocEntry,
} from '../types';
import { DEFAULT_LLM_SETTINGS, DEFAULT_READER_SETTINGS } from '../types';

export const GLOBAL_CHAT_BOOK_ID = '__library__';

const STORAGE_KEY = 'gnoril_mobile_web_db_v1';

interface WebDbState {
  books: Book[];
  chunks: BookChunk[];
  annotations: Annotation[];
  bookmarks: Bookmark[];
  collections: Collection[];
  reading_sessions: { id: string; book_id: string; duration_seconds: number; day: string; created_at: string }[];
  chat_sessions: ChatSession[];
  chat_messages: ChatMessage[];
  settings: Omit<AppSettings, 'llm'> & { llm: Omit<AppSettings['llm'], 'apiKey'> };
}

function defaultState(): WebDbState {
  return {
    books: [],
    chunks: [],
    annotations: [],
    bookmarks: [],
    collections: [],
    reading_sessions: [],
    chat_sessions: [],
    chat_messages: [],
    settings: {
      theme: 'dark',
      reader: { ...DEFAULT_READER_SETTINGS },
      llm: {
        baseUrl: DEFAULT_LLM_SETTINGS.baseUrl,
        model: DEFAULT_LLM_SETTINGS.model,
      },
    },
  };
}

let stateCache: WebDbState | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

export function createId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadState(): WebDbState {
  if (stateCache) return stateCache;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        stateCache = { ...defaultState(), ...parsed };
        return stateCache!;
      }
    }
  } catch {
    // fall back to memory
  }
  stateCache = defaultState();
  return stateCache;
}

function saveState(state: WebDbState): void {
  stateCache = state;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // quota exceeded or private browsing — keep in memory
  }
}

export function getDb(): WebDbState {
  return loadState();
}

// ---------------------------------------------------------------------------
// Books & Chunks
// ---------------------------------------------------------------------------

export function listBooks(): Book[] {
  const s = loadState();
  return [...s.books].sort((a, b) =>
    (b.last_opened_at || b.created_at).localeCompare(a.last_opened_at || a.created_at)
  );
}

export function getBookById(bookId: string): Book | null {
  return loadState().books.find((b) => b.id === bookId) ?? null;
}

export function insertBookWithChunks(
  book: Omit<Book, 'created_at' | 'last_opened_at'>,
  chunks: Omit<BookChunk, 'book_id'>[]
): Book {
  const s = loadState();
  const ts = nowIso();
  const fullBook: Book = { ...book, created_at: ts, last_opened_at: ts };
  s.books = [fullBook, ...s.books.filter((b) => b.id !== book.id)];
  s.chunks = [
    ...s.chunks.filter((c) => c.book_id !== book.id),
    ...chunks.map((c) => ({ ...c, book_id: book.id })),
  ];
  saveState(s);
  return fullBook;
}

export function updateBookProgress(
  bookId: string,
  progressPercent: number,
  chapterIndex: number,
  scrollRatio: number,
  lastSnippet?: string
): void {
  const s = loadState();
  const idx = s.books.findIndex((b) => b.id === bookId);
  if (idx === -1) return;
  const current = s.books[idx];
  s.books[idx] = {
    ...current,
    progress_percent: Math.max(0, Math.min(100, Math.round(progressPercent * 100) / 100)),
    current_chapter_index: Math.max(0, chapterIndex),
    current_scroll_ratio: Math.max(0, Math.min(1, scrollRatio)),
    last_snippet: lastSnippet !== undefined ? lastSnippet.slice(0, 600) : current.last_snippet,
    last_opened_at: nowIso(),
  };
  saveState(s);
}

export function touchBookOpened(bookId: string): void {
  const s = loadState();
  const b = s.books.find((x) => x.id === bookId);
  if (b) {
    b.last_opened_at = nowIso();
    saveState(s);
  }
}

export function updateBookContentHash(bookId: string, contentHash: string): void {
  const s = loadState();
  const b = s.books.find((x) => x.id === bookId);
  if (b) {
    b.content_hash = contentHash;
    saveState(s);
  }
}

export function deleteBook(bookId: string): void {
  const s = loadState();
  s.books = s.books.filter((b) => b.id !== bookId);
  s.chunks = s.chunks.filter((c) => c.book_id !== bookId);
  s.annotations = s.annotations.filter((a) => a.book_id !== bookId);
  s.bookmarks = s.bookmarks.filter((bm) => bm.book_id !== bookId);
  s.reading_sessions = s.reading_sessions.filter((r) => r.book_id !== bookId);
  s.collections = s.collections.map((col) => ({
    ...col,
    book_ids: col.book_ids.filter((id) => id !== bookId),
  }));
  saveState(s);
}

export function getBookToc(bookId: string): TocEntry[] {
  const book = getBookById(bookId);
  if (!book) return [];
  try {
    const parsed = JSON.parse(book.toc_json || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getChapterChunks(bookId: string, chapterIndex: number, limit = 12): BookChunk[] {
  const s = loadState();
  const book = s.books.find((b) => b.id === bookId);
  return s.chunks
    .filter((c) => c.book_id === bookId && c.chapter_index === chapterIndex)
    .sort((a, b) => a.chunk_id - b.chunk_id)
    .slice(0, limit)
    .map((c) => ({ ...c, book_title: book?.title, book_author: book?.author }));
}

export function getChunksByRange(bookId: string, startChunkId: number, endChunkId: number): BookChunk[] {
  const s = loadState();
  const book = s.books.find((b) => b.id === bookId);
  return s.chunks
    .filter((c) => c.book_id === bookId && c.chunk_id >= startChunkId && c.chunk_id <= endChunkId)
    .sort((a, b) => a.chunk_id - b.chunk_id)
    .slice(0, 16)
    .map((c) => ({ ...c, book_title: book?.title, book_author: book?.author }));
}

const STOPWORDS = new Set([
  'about', 'after', 'all', 'also', 'and', 'any', 'are', 'because', 'been', 'before', 'between',
  'book', 'books', 'but', 'can', 'chapter', 'could', 'describe', 'did', 'does', 'explain', 'find',
  'for', 'from', 'give', 'had', 'has', 'have', 'her', 'his', 'how', 'into', 'its', 'just', 'list',
  'more', 'most', 'not', 'now', 'only', 'other', 'our', 'out', 'over', 'said', 'she', 'should',
  'some', 'such', 'summarize', 'tell', 'than', 'that', 'the', 'their', 'them', 'then', 'there',
  'these', 'they', 'this', 'those', 'through', 'under', 'very', 'was', 'were', 'what', 'when',
  'where', 'which', 'while', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
]);

export function extractQueryTokens(query: string): string[] {
  const raw = (query.match(/[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*/gu) || []).filter((t) => t.length >= 2);
  const nonStop = raw.filter((t) => !STOPWORDS.has(t.toLowerCase()));
  const pool = nonStop.length > 0 ? nonStop : raw;
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const t of pool) {
    const low = t.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      unique.push(t);
    }
    if (unique.length >= 10) break;
  }
  return unique;
}

export function searchChunks(params: {
  query: string;
  bookIds?: string[];
  maxChapterByBook?: Record<string, number>;
  limit?: number;
}): BookChunk[] {
  const s = loadState();
  const limit = Math.min(20, Math.max(1, params.limit || 8));
  const tokens = extractQueryTokens(params.query).map((t) => t.toLowerCase());
  if (tokens.length === 0) return [];

  const bookMap = new Map(s.books.map((b) => [b.id, b]));
  const bookIdSet = params.bookIds && params.bookIds.length > 0 ? new Set(params.bookIds) : null;
  const maxChapterByBook = params.maxChapterByBook || {};

  const scored: { chunk: BookChunk; score: number }[] = [];
  for (const c of s.chunks) {
    if (bookIdSet && !bookIdSet.has(c.book_id)) continue;
    const maxCh = maxChapterByBook[c.book_id];
    if (maxCh !== undefined && c.chapter_index > maxCh) continue;

    const hay = `${c.chapter_name} ${c.text}`.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) score += 1;
    }
    if (score > 0) {
      const book = bookMap.get(c.book_id);
      scored.push({
        chunk: { ...c, book_title: book?.title, book_author: book?.author, score },
        score,
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.chunk);
}

export function saveChunkEmbeddings(
  _entries: { book_id: string; chunk_id: number; embedding: Float32Array }[]
): void {
  // On-device ONNX embeddings run on native iOS & Android builds
}

export function getUnembeddedChunks(_bookId?: string, _limit = 500): BookChunk[] {
  return [];
}

export function getEmbeddingStats(): { totalChunks: number; embeddedChunks: number } {
  return { totalChunks: loadState().chunks.length, embeddedChunks: 0 };
}

export function vectorSearchChunks(_params: {
  queryEmbedding: Float32Array;
  bookIds?: string[];
  maxChapterByBook?: Record<string, number>;
  limit?: number;
}): BookChunk[] {
  return [];
}

export function hybridSearchChunks(params: {
  query: string;
  queryEmbedding?: Float32Array | null;
  bookIds?: string[];
  maxChapterByBook?: Record<string, number>;
  limit?: number;
}): BookChunk[] {
  return searchChunks({
    query: params.query,
    bookIds: params.bookIds,
    maxChapterByBook: params.maxChapterByBook,
    limit: params.limit,
  });
}

// ---------------------------------------------------------------------------
// Annotations
// ---------------------------------------------------------------------------

export function listAnnotations(bookId?: string): Annotation[] {
  const s = loadState();
  const bookMap = new Map(s.books.map((b) => [b.id, b.title]));
  return s.annotations
    .filter((a) => !bookId || a.book_id === bookId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 200)
    .map((a) => ({ ...a, book_title: bookMap.get(a.book_id) || a.book_title }));
}

export function createAnnotation(input: {
  book_id: string;
  chapter_index: number;
  chapter_title: string;
  text: string;
  note?: string;
  color: string;
}): Annotation {
  const s = loadState();
  const item: Annotation = {
    id: createId(),
    book_id: input.book_id,
    chapter_index: input.chapter_index,
    chapter_title: input.chapter_title,
    text: input.text,
    note: input.note || '',
    color: input.color,
    created_at: nowIso(),
  };
  s.annotations = [item, ...s.annotations];
  saveState(s);
  return item;
}

export function listTombstones(): { entity_type: string; entity_id: string; deleted_at: string }[] {
  return [];
}

export function deleteAnnotation(id: string): void {
  const s = loadState();
  s.annotations = s.annotations.filter((a) => a.id !== id);
  saveState(s);
}

// ---------------------------------------------------------------------------
// Bookmarks
// ---------------------------------------------------------------------------

export function listBookmarks(bookId?: string): Bookmark[] {
  const s = loadState();
  const bookMap = new Map(s.books.map((b) => [b.id, b.title]));
  return s.bookmarks
    .filter((bm) => !bookId || bm.book_id === bookId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 200)
    .map((bm) => ({ ...bm, book_title: bookMap.get(bm.book_id) || bm.book_title }));
}

export function createBookmark(input: {
  book_id: string;
  chapter_index: number;
  scroll_ratio: number;
  label: string;
  chapter_title: string;
  progress_percent: number;
}): Bookmark {
  const s = loadState();
  const item: Bookmark = { ...input, id: createId(), created_at: nowIso() };
  s.bookmarks = [item, ...s.bookmarks];
  saveState(s);
  return item;
}

export function deleteBookmark(id: string): void {
  const s = loadState();
  s.bookmarks = s.bookmarks.filter((bm) => bm.id !== id);
  saveState(s);
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export function listCollections(): Collection[] {
  return [...loadState().collections].sort((a, b) => a.name.localeCompare(b.name));
}

export function createCollection(name: string): Collection {
  const s = loadState();
  const col: Collection = { id: createId(), name: name.trim(), book_ids: [], created_at: nowIso() };
  s.collections = [...s.collections, col];
  saveState(s);
  return col;
}

export function deleteCollection(id: string): void {
  const s = loadState();
  s.collections = s.collections.filter((c) => c.id !== id);
  saveState(s);
}

export function toggleBookInCollection(collectionId: string, bookId: string): void {
  const s = loadState();
  const col = s.collections.find((c) => c.id === collectionId);
  if (!col) return;
  if (col.book_ids.includes(bookId)) {
    col.book_ids = col.book_ids.filter((id) => id !== bookId);
  } else {
    col.book_ids = [...col.book_ids, bookId];
  }
  saveState(s);
}

// ---------------------------------------------------------------------------
// Reading Sessions & Stats
// ---------------------------------------------------------------------------

export function recordReadingSession(bookId: string, durationSeconds: number): void {
  if (durationSeconds < 5) return;
  const s = loadState();
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  s.reading_sessions.push({
    id: createId(),
    book_id: bookId,
    duration_seconds: Math.round(durationSeconds),
    day,
    created_at: nowIso(),
  });
  saveState(s);
}

export function getReadingStats(): { totalMinutes: number; currentStreak: number; activeDays: number } {
  const s = loadState();
  const byDay = new Map<string, number>();
  let totalSeconds = 0;
  for (const r of s.reading_sessions) {
    totalSeconds += r.duration_seconds;
    byDay.set(r.day, (byDay.get(r.day) || 0) + r.duration_seconds);
  }
  const daySet = new Set(Array.from(byDay.entries()).filter(([, v]) => v > 0).map(([k]) => k));
  const fmt = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

  let streak = 0;
  const cursor = new Date();
  if (!daySet.has(fmt(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (daySet.has(fmt(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return {
    totalMinutes: Math.round(totalSeconds / 60),
    currentStreak: streak,
    activeDays: daySet.size,
  };
}

// ---------------------------------------------------------------------------
// Chat & Research Sessions
// ---------------------------------------------------------------------------

export function listChatSessions(bookId: string, mode?: 'chat' | 'research'): ChatSession[] {
  return loadState()
    .chat_sessions.filter((cs) => cs.book_id === bookId && (!mode || cs.mode === mode))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, 40);
}

export function createChatSession(bookId: string, mode: 'chat' | 'research', title: string): ChatSession {
  const s = loadState();
  const session: ChatSession = {
    id: createId(),
    book_id: bookId,
    mode,
    title: title.slice(0, 60),
    updated_at: nowIso(),
  };
  s.chat_sessions = [session, ...s.chat_sessions];
  saveState(s);
  return session;
}

export function deleteChatSession(sessionId: string): void {
  const s = loadState();
  s.chat_sessions = s.chat_sessions.filter((cs) => cs.id !== sessionId);
  s.chat_messages = s.chat_messages.filter((cm) => cm.session_id !== sessionId);
  saveState(s);
}

export function listChatMessages(sessionId: string): ChatMessage[] {
  return loadState()
    .chat_messages.filter((m) => m.session_id === sessionId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export function insertChatMessage(
  sessionId: string,
  role: 'user' | 'assistant',
  content: string,
  citations: ChatCitation[] = []
): ChatMessage {
  const s = loadState();
  const ts = nowIso();
  const msg: ChatMessage = {
    id: createId(),
    session_id: sessionId,
    role,
    content,
    citations,
    created_at: ts,
  };
  s.chat_messages = [...s.chat_messages, msg];
  const session = s.chat_sessions.find((cs) => cs.id === sessionId);
  if (session) session.updated_at = ts;
  saveState(s);
  return msg;
}

// ---------------------------------------------------------------------------
// App Settings
// ---------------------------------------------------------------------------

export function loadStoredSettings(): Omit<AppSettings, 'llm'> & { llm: Omit<AppSettings['llm'], 'apiKey'> } {
  const s = loadState();
  return {
    theme: s.settings.theme,
    reader: { ...DEFAULT_READER_SETTINGS, ...s.settings.reader },
    llm: {
      baseUrl: s.settings.llm.baseUrl || DEFAULT_LLM_SETTINGS.baseUrl,
      model: s.settings.llm.model || DEFAULT_LLM_SETTINGS.model,
    },
  };
}

export function saveStoredSettings(settings: Omit<AppSettings, 'llm'> & { llm: Omit<AppSettings['llm'], 'apiKey'> }): void {
  const s = loadState();
  s.settings = settings;
  saveState(s);
}

export interface StoredLanSyncConfig {
  serverUrl: string;
  serverName: string;
  deviceId: string;
  lastSyncAt: string | null;
}

const LAN_SYNC_KEY = 'gnoril_mobile_lan_sync_v1';

export function loadLanSyncConfig(): StoredLanSyncConfig | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(LAN_SYNC_KEY);
      if (raw) return JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveLanSyncConfig(config: StoredLanSyncConfig | null): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (!config) window.localStorage.removeItem(LAN_SYNC_KEY);
      else window.localStorage.setItem(LAN_SYNC_KEY, JSON.stringify(config));
    }
  } catch {
    // ignore
  }
}

export function listReadingSessions() {
  return loadState().reading_sessions;
}

export function applySyncedState(
  merged: {
    progress?: { book_hash: string; progress_percent: number; last_opened_at: string }[];
    annotations?: {
      id: string;
      book_hash: string;
      chapter_title: string;
      text: string;
      note: string;
      color: string;
      created_at: string;
    }[];
    bookmarks?: {
      id: string;
      book_hash: string;
      label: string;
      chapter_title: string;
      progress_percent: number;
      created_at: string;
    }[];
    collections?: {
      id: string;
      name: string;
      book_hashes: string[];
      created_at: string;
    }[];
    reading_sessions?: {
      id: string;
      book_hash: string;
      duration_seconds: number;
      day: string;
      created_at: string;
    }[];
  },
  bookByHash: Map<string, Book>
): void {
  const s = loadState();
  for (const p of merged.progress || []) {
    const book = bookByHash.get(p.book_hash);
    if (!book) continue;
    const target = s.books.find((b) => b.id === book.id);
    if (target && p.last_opened_at > target.last_opened_at && (p.progress_percent > 0 || target.progress_percent === 0)) {
      target.progress_percent = p.progress_percent;
      target.last_opened_at = p.last_opened_at;
    }
  }
  for (const a of merged.annotations || []) {
    const book = bookByHash.get(a.book_hash);
    if (!book || !a.text?.trim()) continue;
    if (s.annotations.some((x) => x.id === a.id || (x.book_id === book.id && x.text === a.text))) continue;
    s.annotations.unshift({
      id: a.id || createId(),
      book_id: book.id,
      chapter_index: 0,
      chapter_title: a.chapter_title || '',
      text: a.text,
      note: a.note || '',
      color: a.color || 'rgba(255, 220, 120, 0.55)',
      created_at: a.created_at || nowIso(),
    });
  }
  for (const bm of merged.bookmarks || []) {
    const book = bookByHash.get(bm.book_hash);
    if (!book || s.bookmarks.some((x) => x.id === bm.id)) continue;
    s.bookmarks.unshift({
      id: bm.id || createId(),
      book_id: book.id,
      chapter_index: 0,
      scroll_ratio: 0,
      label: bm.label || '',
      chapter_title: bm.chapter_title || '',
      progress_percent: Number(bm.progress_percent || 0),
      created_at: bm.created_at || nowIso(),
    });
  }
  for (const col of merged.collections || []) {
    if (!col.name?.trim()) continue;
    let existing = s.collections.find(
      (c) => c.id === col.id || c.name.toLowerCase() === col.name.trim().toLowerCase()
    );
    if (!existing) {
      existing = { id: col.id || createId(), name: col.name.trim(), book_ids: [], created_at: col.created_at || nowIso() };
      s.collections.push(existing);
    }
    for (const bh of col.book_hashes || []) {
      const book = bookByHash.get(bh);
      if (book && !existing.book_ids.includes(book.id)) existing.book_ids.push(book.id);
    }
  }
  for (const sess of merged.reading_sessions || []) {
    const book = bookByHash.get(sess.book_hash);
    if (!book || !sess.day || s.reading_sessions.some((x) => x.id === sess.id)) continue;
    s.reading_sessions.push({
      id: sess.id || createId(),
      book_id: book.id,
      duration_seconds: Math.max(0, Math.round(Number(sess.duration_seconds || 0))),
      day: sess.day,
      created_at: sess.created_at || nowIso(),
    });
  }
  saveState(s);
}
