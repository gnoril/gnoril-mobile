import * as SQLite from 'expo-sqlite';
import {
  bytesToFloat32,
  cosineSimilarity,
  float32ToBytes,
  reciprocalRankFusion,
} from '../services/wordpiece';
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

let dbInstance: SQLite.SQLiteDatabase | null = null;
let ftsAvailable = true;

function nowIso(): string {
  return new Date().toISOString();
}

export function createId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getDb(): SQLite.SQLiteDatabase {
  if (dbInstance) return dbInstance;
  const db = SQLite.openDatabaseSync('gnoril_mobile.db');
  try {
    db.execSync(`PRAGMA journal_mode = WAL;`);
  } catch {
    // WAL optional
  }
  try {
    db.execSync(`PRAGMA foreign_keys = ON;`);
  } catch {
    // foreign_keys optional
  }
  db.execSync(`
    CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'Unknown Author',
      file_type TEXT NOT NULL DEFAULT 'epub',
      file_uri TEXT NOT NULL DEFAULT '',
      cover_uri TEXT NOT NULL DEFAULT '',
      toc_json TEXT NOT NULL DEFAULT '[]',
      total_chapters INTEGER NOT NULL DEFAULT 0,
      total_words INTEGER NOT NULL DEFAULT 0,
      progress_percent REAL NOT NULL DEFAULT 0,
      current_chapter_index INTEGER NOT NULL DEFAULT 0,
      current_scroll_ratio REAL NOT NULL DEFAULT 0,
      last_snippet TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_opened_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      chunk_id INTEGER NOT NULL,
      chapter_index INTEGER NOT NULL DEFAULT 0,
      chapter_name TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      embedding BLOB,
      UNIQUE(book_id, chunk_id)
    );
    CREATE INDEX IF NOT EXISTS idx_chunks_book ON chunks(book_id, chunk_id);
    CREATE INDEX IF NOT EXISTS idx_chunks_chapter ON chunks(book_id, chapter_index);

    CREATE TABLE IF NOT EXISTS annotations (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      chapter_index INTEGER NOT NULL DEFAULT 0,
      chapter_title TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT 'rgba(255, 220, 120, 0.55)',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_annotations_book ON annotations(book_id);

    CREATE TABLE IF NOT EXISTS bookmarks (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      chapter_index INTEGER NOT NULL DEFAULT 0,
      scroll_ratio REAL NOT NULL DEFAULT 0,
      label TEXT NOT NULL DEFAULT '',
      chapter_title TEXT NOT NULL DEFAULT '',
      progress_percent REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_id);

    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collection_books (
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      PRIMARY KEY (collection_id, book_id)
    );

    CREATE TABLE IF NOT EXISTS reading_sessions (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      day TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_day ON reading_sessions(day);

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'chat',
      title TEXT NOT NULL DEFAULT 'New Chat',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      citations_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      id TEXT PRIMARY KEY,
      settings_json TEXT NOT NULL
    );
  `);

  try {
    db.execSync(`ALTER TABLE chunks ADD COLUMN embedding BLOB;`);
  } catch {
    // Column already exists on fresh or migrated DBs
  }

  try {
    db.execSync(`ALTER TABLE books ADD COLUMN content_hash TEXT NOT NULL DEFAULT '';`);
  } catch {
    // Column already exists on fresh or migrated DBs
  }

  db.execSync(`
    CREATE TABLE IF NOT EXISTS sync_tombstones (
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      deleted_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, entity_id)
    );
  `);

  try {
    db.execSync(`
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        book_id UNINDEXED,
        chunk_id UNINDEXED,
        chapter_name,
        text
      );
    `);
    ftsAvailable = true;
  } catch {
    ftsAvailable = false;
  }

  dbInstance = db;
  return db;
}

// ---------------------------------------------------------------------------
// Books & Chunks
// ---------------------------------------------------------------------------

export function listBooks(): Book[] {
  const db = getDb();
  return db.getAllSync<Book>(`SELECT * FROM books ORDER BY last_opened_at DESC, created_at DESC`);
}

export function getBookById(bookId: string): Book | null {
  const db = getDb();
  return db.getFirstSync<Book>(`SELECT * FROM books WHERE id = ?`, [bookId]) ?? null;
}

export function insertBookWithChunks(
  book: Omit<Book, 'created_at' | 'last_opened_at'>,
  chunks: Omit<BookChunk, 'book_id'>[]
): Book {
  const db = getDb();
  const ts = nowIso();
  db.withTransactionSync(() => {
    db.runSync(
      `INSERT INTO books (
        id, title, author, file_type, file_uri, cover_uri, toc_json,
        total_chapters, total_words, progress_percent, current_chapter_index,
        current_scroll_ratio, last_snippet, created_at, last_opened_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        book.id,
        book.title,
        book.author,
        book.file_type,
        book.file_uri,
        book.cover_uri,
        book.toc_json,
        book.total_chapters,
        book.total_words,
        book.progress_percent,
        book.current_chapter_index,
        book.current_scroll_ratio,
        book.last_snippet,
        ts,
        ts,
      ]
    );

    const chunkStmt = db.prepareSync(
      `INSERT INTO chunks (book_id, chunk_id, chapter_index, chapter_name, text) VALUES (?, ?, ?, ?, ?)`
    );
    const ftsStmt = ftsAvailable
      ? db.prepareSync(`INSERT INTO chunks_fts (book_id, chunk_id, chapter_name, text) VALUES (?, ?, ?, ?)`)
      : null;

    try {
      for (const c of chunks) {
        chunkStmt.executeSync([book.id, c.chunk_id, c.chapter_index, c.chapter_name, c.text]);
        if (ftsStmt) {
          ftsStmt.executeSync([book.id, c.chunk_id, c.chapter_name, c.text]);
        }
      }
    } finally {
      chunkStmt.finalizeSync();
      ftsStmt?.finalizeSync();
    }
  });

  return getBookById(book.id)!;
}

export function updateBookProgress(
  bookId: string,
  progressPercent: number,
  chapterIndex: number,
  scrollRatio: number,
  lastSnippet?: string
): void {
  const db = getDb();
  const ts = nowIso();
  if (lastSnippet !== undefined) {
    db.runSync(
      `UPDATE books
       SET progress_percent = ?, current_chapter_index = ?, current_scroll_ratio = ?, last_snippet = ?, last_opened_at = ?
       WHERE id = ?`,
      [
        Math.max(0, Math.min(100, Math.round(progressPercent * 100) / 100)),
        Math.max(0, chapterIndex),
        Math.max(0, Math.min(1, scrollRatio)),
        lastSnippet.slice(0, 600),
        ts,
        bookId,
      ]
    );
  } else {
    db.runSync(
      `UPDATE books
       SET progress_percent = ?, current_chapter_index = ?, current_scroll_ratio = ?, last_opened_at = ?
       WHERE id = ?`,
      [
        Math.max(0, Math.min(100, Math.round(progressPercent * 100) / 100)),
        Math.max(0, chapterIndex),
        Math.max(0, Math.min(1, scrollRatio)),
        ts,
        bookId,
      ]
    );
  }
}

export function touchBookOpened(bookId: string): void {
  const db = getDb();
  db.runSync(`UPDATE books SET last_opened_at = ? WHERE id = ?`, [nowIso(), bookId]);
}

export function updateBookContentHash(bookId: string, contentHash: string): void {
  const db = getDb();
  db.runSync(`UPDATE books SET content_hash = ? WHERE id = ?`, [contentHash, bookId]);
}

export function findChapterForQuoteOrTitle(
  bookId: string,
  text?: string,
  chapterTitle?: string
): number | null {
  const db = getDb();
  const cleanText = (text || '').replace(/\s+/g, ' ').trim();
  if (cleanText.length >= 6) {
    for (const len of [50, 28, 16]) {
      const needle = cleanText.slice(0, Math.min(len, cleanText.length));
      if (needle.length < 6) continue;
      const row = db.getFirstSync<{ chapter_index: number }>(
        `SELECT chapter_index FROM chunks WHERE book_id = ? AND text LIKE ? LIMIT 1`,
        [bookId, `%${needle}%`]
      );
      if (row && Number.isFinite(row.chapter_index)) return row.chapter_index;
    }
  }
  const cleanTitle = (chapterTitle || '').trim().toLowerCase();
  if (cleanTitle) {
    const toc = getBookToc(bookId);
    const exact = toc.find((t) => (t.title || '').trim().toLowerCase() === cleanTitle);
    if (exact) return exact.index;
    const partial = toc.find(
      (t) =>
        (t.title || '').trim().toLowerCase().includes(cleanTitle) ||
        cleanTitle.includes((t.title || '').trim().toLowerCase())
    );
    if (partial) return partial.index;
  }
  return null;
}

export function repairBookParsedData(
  bookId: string,
  data: {
    cover_uri?: string;
    toc_json: string;
    total_chapters: number;
    total_words: number;
    chunks: Omit<BookChunk, 'book_id'>[];
  }
): Book | null {
  const db = getDb();
  const existing = getBookById(bookId);
  if (!existing) return null;
  const totalCh = Math.max(1, data.total_chapters);
  const pct = Math.max(0, Math.min(100, Number(existing.progress_percent || 0)));
  const exact = (pct / 100) * totalCh;
  const chIdx =
    existing.current_chapter_index > 0 && existing.current_chapter_index < totalCh
      ? existing.current_chapter_index
      : Math.min(totalCh - 1, Math.floor(exact));
  const scroll =
    existing.current_chapter_index > 0 && existing.current_chapter_index < totalCh
      ? existing.current_scroll_ratio
      : Math.max(0, Math.min(1, exact - chIdx));

  db.withTransactionSync(() => {
    db.runSync(
      `UPDATE books
       SET cover_uri = CASE WHEN ? != '' THEN ? ELSE cover_uri END,
           toc_json = ?,
           total_chapters = ?,
           total_words = ?,
           current_chapter_index = ?,
           current_scroll_ratio = ?
       WHERE id = ?`,
      [
        data.cover_uri || '',
        data.cover_uri || '',
        data.toc_json,
        data.total_chapters,
        data.total_words,
        chIdx,
        scroll,
        bookId,
      ]
    );
    const chunkCount =
      db.getFirstSync<{ c: number }>(`SELECT COUNT(*) as c FROM chunks WHERE book_id = ?`, [bookId])
        ?.c ?? 0;
    if (chunkCount === 0 && data.chunks.length > 0) {
      for (const ch of data.chunks) {
        db.runSync(
          `INSERT OR IGNORE INTO chunks (book_id, chunk_id, chapter_index, chapter_name, text)
           VALUES (?, ?, ?, ?, ?)`,
          [bookId, ch.chunk_id, ch.chapter_index, ch.chapter_name, ch.text]
        );
        if (ftsAvailable) {
          try {
            db.runSync(
              `INSERT INTO chunks_fts (book_id, chunk_id, chapter_name, text) VALUES (?, ?, ?, ?)`,
              [bookId, String(ch.chunk_id), ch.chapter_name, ch.text]
            );
          } catch {
            // ignore FTS errors
          }
        }
      }
    }
    // Backfill chapter_index on any synced highlights/bookmarks that were saved as 0 while hollow
    const zeroAnns = db.getAllSync<{ id: string; text: string; chapter_title: string }>(
      `SELECT id, text, chapter_title FROM annotations WHERE book_id = ? AND chapter_index = 0`,
      [bookId]
    );
    for (const a of zeroAnns) {
      const resolved = findChapterForQuoteOrTitle(bookId, a.text, a.chapter_title);
      if (resolved !== null && resolved > 0) {
        db.runSync(`UPDATE annotations SET chapter_index = ? WHERE id = ?`, [resolved, a.id]);
      }
    }
    const zeroBms = db.getAllSync<{
      id: string;
      chapter_title: string;
      progress_percent: number;
    }>(
      `SELECT id, chapter_title, progress_percent FROM bookmarks WHERE book_id = ? AND chapter_index = 0 AND scroll_ratio = 0`,
      [bookId]
    );
    for (const bm of zeroBms) {
      const byTitle = findChapterForQuoteOrTitle(bookId, '', bm.chapter_title);
      const bmPct = Math.max(0, Math.min(100, Number(bm.progress_percent || 0)));
      const bmExact = (bmPct / 100) * totalCh;
      const bmCh = byTitle !== null ? byTitle : Math.min(totalCh - 1, Math.floor(bmExact));
      const bmScroll = byTitle !== null ? 0 : Math.max(0, Math.min(1, bmExact - bmCh));
      if (bmCh > 0 || bmScroll > 0) {
        db.runSync(`UPDATE bookmarks SET chapter_index = ?, scroll_ratio = ? WHERE id = ?`, [
          bmCh,
          bmScroll,
          bm.id,
        ]);
      }
    }
  });
  return getBookById(bookId);
}

export function deleteBook(bookId: string): void {
  const db = getDb();
  const row = db.getFirstSync<{ content_hash?: string }>(
    `SELECT content_hash FROM books WHERE id = ?`,
    [bookId]
  );
  if (row?.content_hash && row.content_hash.length === 64) {
    recordTombstone('book', row.content_hash);
  }
  db.withTransactionSync(() => {
    if (ftsAvailable) {
      try {
        db.runSync(`DELETE FROM chunks_fts WHERE book_id = ?`, [bookId]);
      } catch {
        // ignore
      }
    }
    db.runSync(`DELETE FROM books WHERE id = ?`, [bookId]);
  });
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
  const db = getDb();
  return db.getAllSync<BookChunk>(
    `SELECT c.*, b.title as book_title, b.author as book_author
     FROM chunks c JOIN books b ON b.id = c.book_id
     WHERE c.book_id = ? AND c.chapter_index = ?
     ORDER BY c.chunk_id ASC LIMIT ?`,
    [bookId, chapterIndex, limit]
  );
}

export function getChunksByRange(bookId: string, startChunkId: number, endChunkId: number): BookChunk[] {
  const db = getDb();
  return db.getAllSync<BookChunk>(
    `SELECT c.*, b.title as book_title, b.author as book_author
     FROM chunks c JOIN books b ON b.id = c.book_id
     WHERE c.book_id = ? AND c.chunk_id >= ? AND c.chunk_id <= ?
     ORDER BY c.chunk_id ASC LIMIT 16`,
    [bookId, Math.max(0, startChunkId), Math.max(startChunkId, endChunkId)]
  );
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
  const db = getDb();
  const limit = Math.min(20, Math.max(1, params.limit || 8));
  const tokens = extractQueryTokens(params.query);
  if (tokens.length === 0) return [];

  const bookIds = (params.bookIds || []).filter(Boolean);
  const maxChapterByBook = params.maxChapterByBook || {};

  if (ftsAvailable) {
    try {
      const ftsMatch = tokens.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ');
      let sql = `
        SELECT c.*, b.title as book_title, b.author as book_author, bm25(chunks_fts) as rank_score
        FROM chunks_fts f
        JOIN chunks c ON c.book_id = f.book_id AND c.chunk_id = f.chunk_id
        JOIN books b ON b.id = c.book_id
        WHERE chunks_fts MATCH ?`;
      const args: any[] = [ftsMatch];
      if (bookIds.length > 0) {
        sql += ` AND c.book_id IN (${bookIds.map(() => '?').join(',')})`;
        args.push(...bookIds);
      }
      sql += ` ORDER BY rank_score ASC LIMIT ?`;
      args.push(limit * 3);

      const rows = db.getAllSync<BookChunk>(sql, args);
      const filtered = rows.filter((r) => {
        const maxCh = maxChapterByBook[r.book_id];
        return maxCh === undefined || r.chapter_index <= maxCh;
      });
      if (filtered.length > 0) return filtered.slice(0, limit);
    } catch {
      // fall through to LIKE
    }
  }

  // Fallback LIKE search
  const primary = `%${tokens[0]}%`;
  let sql = `
    SELECT c.*, b.title as book_title, b.author as book_author
    FROM chunks c JOIN books b ON b.id = c.book_id
    WHERE lower(c.text) LIKE lower(?)`;
  const args: any[] = [primary];
  if (bookIds.length > 0) {
    sql += ` AND c.book_id IN (${bookIds.map(() => '?').join(',')})`;
    args.push(...bookIds);
  }
  sql += ` LIMIT ?`;
  args.push(limit * 3);

  const rows = db.getAllSync<BookChunk>(sql, args);
  return rows
    .filter((r) => {
      const maxCh = maxChapterByBook[r.book_id];
      return maxCh === undefined || r.chapter_index <= maxCh;
    })
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// On-Device Vector Storage & Hybrid (Vector + BM25 RRF) Search
// ---------------------------------------------------------------------------

export function saveChunkEmbeddings(
  entries: { book_id: string; chunk_id: number; embedding: Float32Array }[]
): void {
  if (entries.length === 0) return;
  const db = getDb();
  db.withTransactionSync(() => {
    const stmt = db.prepareSync(
      `UPDATE chunks SET embedding = ? WHERE book_id = ? AND chunk_id = ?`
    );
    try {
      for (const e of entries) {
        stmt.executeSync([float32ToBytes(e.embedding), e.book_id, e.chunk_id]);
      }
    } finally {
      stmt.finalizeSync();
    }
  });
}

export function getUnembeddedChunks(bookId?: string, limit = 500): BookChunk[] {
  const db = getDb();
  if (bookId) {
    return db.getAllSync<BookChunk>(
      `SELECT book_id, chunk_id, chapter_index, chapter_name, text
       FROM chunks
       WHERE book_id = ? AND embedding IS NULL
       ORDER BY chunk_id ASC LIMIT ?`,
      [bookId, limit]
    );
  }
  return db.getAllSync<BookChunk>(
    `SELECT book_id, chunk_id, chapter_index, chapter_name, text
     FROM chunks
     WHERE embedding IS NULL
     ORDER BY id ASC LIMIT ?`,
    [limit]
  );
}

export function getEmbeddingStats(): { totalChunks: number; embeddedChunks: number } {
  const db = getDb();
  const row = db.getFirstSync<{ total: number; embedded: number }>(
    `SELECT COUNT(*) as total, SUM(CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END) as embedded FROM chunks`
  );
  return {
    totalChunks: Number(row?.total || 0),
    embeddedChunks: Number(row?.embedded || 0),
  };
}

export function vectorSearchChunks(params: {
  queryEmbedding: Float32Array;
  bookIds?: string[];
  maxChapterByBook?: Record<string, number>;
  limit?: number;
}): BookChunk[] {
  const db = getDb();
  const limit = Math.min(24, Math.max(1, params.limit || 8));
  const bookIds = (params.bookIds || []).filter(Boolean);
  const maxChapterByBook = params.maxChapterByBook || {};

  let sql = `
    SELECT c.book_id, c.chunk_id, c.chapter_index, c.chapter_name, c.text, c.embedding,
           b.title as book_title, b.author as book_author
    FROM chunks c
    JOIN books b ON b.id = c.book_id
    WHERE c.embedding IS NOT NULL`;
  const args: any[] = [];
  if (bookIds.length > 0) {
    sql += ` AND c.book_id IN (${bookIds.map(() => '?').join(',')})`;
    args.push(...bookIds);
  }

  const rows = db.getAllSync<BookChunk & { embedding: Uint8Array | null }>(sql, args);
  const scored: { chunk: BookChunk; score: number }[] = [];

  for (const row of rows) {
    const maxCh = maxChapterByBook[row.book_id];
    if (maxCh !== undefined && row.chapter_index > maxCh) continue;
    const vec = bytesToFloat32(row.embedding);
    if (!vec) continue;
    const score = cosineSimilarity(params.queryEmbedding, vec);
    if (score > 0.15) {
      scored.push({
        chunk: {
          book_id: row.book_id,
          chunk_id: row.chunk_id,
          chapter_index: row.chapter_index,
          chapter_name: row.chapter_name,
          text: row.text,
          book_title: row.book_title,
          book_author: row.book_author,
          score,
        },
        score,
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.chunk);
}

export function hybridSearchChunks(params: {
  query: string;
  queryEmbedding?: Float32Array | null;
  bookIds?: string[];
  maxChapterByBook?: Record<string, number>;
  limit?: number;
}): BookChunk[] {
  const limit = Math.min(20, Math.max(1, params.limit || 8));
  const lexical = searchChunks({
    query: params.query,
    bookIds: params.bookIds,
    maxChapterByBook: params.maxChapterByBook,
    limit: limit * 2,
  });

  if (!params.queryEmbedding) {
    return lexical.slice(0, limit);
  }

  const semantic = vectorSearchChunks({
    queryEmbedding: params.queryEmbedding,
    bookIds: params.bookIds,
    maxChapterByBook: params.maxChapterByBook,
    limit: limit * 2,
  });

  if (semantic.length === 0) {
    return lexical.slice(0, limit);
  }

  const fused = reciprocalRankFusion(
    [semantic, lexical],
    (c) => `${c.book_id}:${c.chunk_id}`
  );
  return fused.slice(0, limit).map((f) => ({ ...f.item, score: f.score }));
}

// ---------------------------------------------------------------------------
// Annotations (Highlights & Notes)
// ---------------------------------------------------------------------------

export function listAnnotations(bookId?: string): Annotation[] {
  const db = getDb();
  if (bookId) {
    return db.getAllSync<Annotation>(
      `SELECT a.*, b.title as book_title
       FROM annotations a JOIN books b ON b.id = a.book_id
       WHERE a.book_id = ?
       ORDER BY a.created_at DESC`,
      [bookId]
    );
  }
  return db.getAllSync<Annotation>(
    `SELECT a.*, b.title as book_title
     FROM annotations a JOIN books b ON b.id = a.book_id
     ORDER BY a.created_at DESC LIMIT 200`
  );
}

export function createAnnotation(input: {
  book_id: string;
  chapter_index: number;
  chapter_title: string;
  text: string;
  note?: string;
  color: string;
}): Annotation {
  const db = getDb();
  const id = createId();
  const ts = nowIso();
  db.runSync(
    `INSERT INTO annotations (id, book_id, chapter_index, chapter_title, text, note, color, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, input.book_id, input.chapter_index, input.chapter_title, input.text, input.note || '', input.color, ts]
  );
  return {
    id,
    book_id: input.book_id,
    chapter_index: input.chapter_index,
    chapter_title: input.chapter_title,
    text: input.text,
    note: input.note || '',
    color: input.color,
    created_at: ts,
  };
}

function recordTombstone(entityType: string, entityId: string): void {
  getDb().runSync(
    `INSERT INTO sync_tombstones (entity_type, entity_id, deleted_at)
     VALUES (?, ?, ?)
     ON CONFLICT(entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`,
    [entityType, entityId, nowIso()]
  );
}

export function listTombstones(): { entity_type: string; entity_id: string; deleted_at: string }[] {
  return getDb().getAllSync(
    `SELECT entity_type, entity_id, deleted_at FROM sync_tombstones ORDER BY deleted_at DESC LIMIT 1000`
  );
}

export function deleteAnnotation(id: string): void {
  recordTombstone('annotation', id);
  getDb().runSync(`DELETE FROM annotations WHERE id = ?`, [id]);
}

// ---------------------------------------------------------------------------
// Bookmarks
// ---------------------------------------------------------------------------

export function listBookmarks(bookId?: string): Bookmark[] {
  const db = getDb();
  if (bookId) {
    return db.getAllSync<Bookmark>(
      `SELECT bm.*, b.title as book_title
       FROM bookmarks bm JOIN books b ON b.id = bm.book_id
       WHERE bm.book_id = ?
       ORDER BY bm.created_at DESC`,
      [bookId]
    );
  }
  return db.getAllSync<Bookmark>(
    `SELECT bm.*, b.title as book_title
     FROM bookmarks bm JOIN books b ON b.id = bm.book_id
     ORDER BY bm.created_at DESC LIMIT 200`
  );
}

export function createBookmark(input: {
  book_id: string;
  chapter_index: number;
  scroll_ratio: number;
  label: string;
  chapter_title: string;
  progress_percent: number;
}): Bookmark {
  const db = getDb();
  const id = createId();
  const ts = nowIso();
  db.runSync(
    `INSERT INTO bookmarks (id, book_id, chapter_index, scroll_ratio, label, chapter_title, progress_percent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.book_id,
      input.chapter_index,
      input.scroll_ratio,
      input.label,
      input.chapter_title,
      input.progress_percent,
      ts,
    ]
  );
  return { ...input, id, created_at: ts };
}

export function deleteBookmark(id: string): void {
  recordTombstone('bookmark', id);
  getDb().runSync(`DELETE FROM bookmarks WHERE id = ?`, [id]);
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export function listCollections(): Collection[] {
  const db = getDb();
  const rows = db.getAllSync<{ id: string; name: string; created_at: string }>(
    `SELECT * FROM collections ORDER BY name COLLATE NOCASE ASC`
  );
  const links = db.getAllSync<{ collection_id: string; book_id: string }>(
    `SELECT collection_id, book_id FROM collection_books`
  );
  const map = new Map<string, string[]>();
  for (const l of links) {
    const arr = map.get(l.collection_id) || [];
    arr.push(l.book_id);
    map.set(l.collection_id, arr);
  }
  return rows.map((r) => ({ ...r, book_ids: map.get(r.id) || [] }));
}

export function createCollection(name: string): Collection {
  const db = getDb();
  const id = createId();
  const ts = nowIso();
  db.runSync(`INSERT INTO collections (id, name, created_at) VALUES (?, ?, ?)`, [id, name.trim(), ts]);
  return { id, name: name.trim(), book_ids: [], created_at: ts };
}

export function deleteCollection(id: string): void {
  recordTombstone('collection', id);
  getDb().runSync(`DELETE FROM collections WHERE id = ?`, [id]);
}

export function toggleBookInCollection(collectionId: string, bookId: string): void {
  const db = getDb();
  const exists = db.getFirstSync<{ c: number }>(
    `SELECT COUNT(*) as c FROM collection_books WHERE collection_id = ? AND book_id = ?`,
    [collectionId, bookId]
  );
  if (exists && exists.c > 0) {
    db.runSync(`DELETE FROM collection_books WHERE collection_id = ? AND book_id = ?`, [collectionId, bookId]);
  } else {
    db.runSync(`INSERT OR IGNORE INTO collection_books (collection_id, book_id) VALUES (?, ?)`, [collectionId, bookId]);
  }
}

// ---------------------------------------------------------------------------
// Reading Sessions & Streak Stats
// ---------------------------------------------------------------------------

export function recordReadingSession(bookId: string, durationSeconds: number): void {
  if (durationSeconds < 5) return;
  const db = getDb();
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  db.runSync(
    `INSERT INTO reading_sessions (id, book_id, duration_seconds, day, created_at) VALUES (?, ?, ?, ?, ?)`,
    [createId(), bookId, Math.round(durationSeconds), day, nowIso()]
  );
}

export function getReadingStats(): { totalMinutes: number; currentStreak: number; activeDays: number } {
  const db = getDb();
  const rows = db.getAllSync<{ day: string; secs: number }>(
    `SELECT day, SUM(duration_seconds) as secs FROM reading_sessions GROUP BY day ORDER BY day ASC`
  );
  const totalSeconds = rows.reduce((s, r) => s + Number(r.secs || 0), 0);
  const daySet = new Set(rows.filter((r) => r.secs > 0).map((r) => r.day));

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
  const db = getDb();
  if (mode) {
    return db.getAllSync<ChatSession>(
      `SELECT * FROM chat_sessions WHERE book_id = ? AND mode = ? ORDER BY updated_at DESC LIMIT 40`,
      [bookId, mode]
    );
  }
  return db.getAllSync<ChatSession>(
    `SELECT * FROM chat_sessions WHERE book_id = ? ORDER BY updated_at DESC LIMIT 40`,
    [bookId]
  );
}

export function createChatSession(bookId: string, mode: 'chat' | 'research', title: string): ChatSession {
  const db = getDb();
  const id = createId();
  const ts = nowIso();
  db.runSync(
    `INSERT INTO chat_sessions (id, book_id, mode, title, updated_at) VALUES (?, ?, ?, ?, ?)`,
    [id, bookId, mode, title.slice(0, 60), ts]
  );
  return { id, book_id: bookId, mode, title: title.slice(0, 60), updated_at: ts };
}

export function deleteChatSession(sessionId: string): void {
  getDb().runSync(`DELETE FROM chat_sessions WHERE id = ?`, [sessionId]);
}

export function listChatMessages(sessionId: string): ChatMessage[] {
  const db = getDb();
  const rows = db.getAllSync<{
    id: string;
    session_id: string;
    role: string;
    content: string;
    citations_json: string;
    created_at: string;
  }>(`SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC`, [sessionId]);

  return rows.map((r) => {
    let citations: ChatCitation[] = [];
    try {
      const parsed = JSON.parse(r.citations_json || '[]');
      if (Array.isArray(parsed)) citations = parsed;
    } catch {
      citations = [];
    }
    return {
      id: r.id,
      session_id: r.session_id,
      role: r.role === 'assistant' ? 'assistant' : 'user',
      content: r.content,
      citations,
      created_at: r.created_at,
    };
  });
}

export function insertChatMessage(
  sessionId: string,
  role: 'user' | 'assistant',
  content: string,
  citations: ChatCitation[] = []
): ChatMessage {
  const db = getDb();
  const id = createId();
  const ts = nowIso();
  db.runSync(
    `INSERT INTO chat_messages (id, session_id, role, content, citations_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [id, sessionId, role, content, JSON.stringify(citations), ts]
  );
  db.runSync(`UPDATE chat_sessions SET updated_at = ? WHERE id = ?`, [ts, sessionId]);
  return { id, session_id: sessionId, role, content, citations, created_at: ts };
}

// ---------------------------------------------------------------------------
// App Settings (non-secret values in SQLite; API key in expo-secure-store)
// ---------------------------------------------------------------------------

export function loadStoredSettings(): Omit<AppSettings, 'llm'> & { llm: Omit<AppSettings['llm'], 'apiKey'> } {
  const db = getDb();
  const row = db.getFirstSync<{ settings_json: string }>(
    `SELECT settings_json FROM app_settings WHERE id = 'local'`
  );
  if (row?.settings_json) {
    try {
      const parsed = JSON.parse(row.settings_json);
      return {
        theme: parsed.theme === 'dark' || parsed.theme === 'sepia' ? parsed.theme : 'light',
        reader: { ...DEFAULT_READER_SETTINGS, ...(parsed.reader || {}) },
        llm: {
          baseUrl: parsed.llm?.baseUrl || DEFAULT_LLM_SETTINGS.baseUrl,
          model: parsed.llm?.model || DEFAULT_LLM_SETTINGS.model,
        },
      };
    } catch {
      // fall back
    }
  }
  return {
    theme: 'dark',
    reader: { ...DEFAULT_READER_SETTINGS },
    llm: {
      baseUrl: DEFAULT_LLM_SETTINGS.baseUrl,
      model: DEFAULT_LLM_SETTINGS.model,
    },
  };
}

export function saveStoredSettings(settings: Omit<AppSettings, 'llm'> & { llm: Omit<AppSettings['llm'], 'apiKey'> }): void {
  const db = getDb();
  db.runSync(
    `INSERT OR REPLACE INTO app_settings (id, settings_json) VALUES ('local', ?)`,
    [JSON.stringify(settings)]
  );
}

// ---------------------------------------------------------------------------
// Local Wi-Fi Sync Helpers
// ---------------------------------------------------------------------------

export interface StoredLanSyncConfig {
  serverUrl: string;
  serverName: string;
  deviceId: string;
  lastSyncAt: string | null;
}

export function loadLanSyncConfig(): StoredLanSyncConfig | null {
  const db = getDb();
  const row = db.getFirstSync<{ settings_json: string }>(
    `SELECT settings_json FROM app_settings WHERE id = 'lan_sync'`
  );
  if (!row?.settings_json) return null;
  try {
    const parsed = JSON.parse(row.settings_json);
    if (!parsed?.serverUrl) return null;
    return {
      serverUrl: String(parsed.serverUrl),
      serverName: String(parsed.serverName || 'Gnoril Desktop'),
      deviceId: String(parsed.deviceId || ''),
      lastSyncAt: parsed.lastSyncAt ? String(parsed.lastSyncAt) : null,
    };
  } catch {
    return null;
  }
}

export function saveLanSyncConfig(config: StoredLanSyncConfig | null): void {
  const db = getDb();
  if (!config) {
    db.runSync(`DELETE FROM app_settings WHERE id = 'lan_sync'`);
    return;
  }
  db.runSync(
    `INSERT OR REPLACE INTO app_settings (id, settings_json) VALUES ('lan_sync', ?)`,
    [JSON.stringify(config)]
  );
}

export function listReadingSessions(): {
  id: string;
  book_id: string;
  duration_seconds: number;
  day: string;
  created_at: string;
}[] {
  const db = getDb();
  return db.getAllSync(
    `SELECT id, book_id, duration_seconds, day, created_at FROM reading_sessions ORDER BY created_at DESC LIMIT 500`
  );
}

function toTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const t = Date.parse(normalized);
  return Number.isFinite(t) ? t : 0;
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
    tombstones?: {
      entity_type: string;
      entity_id: string;
      deleted_at: string;
    }[];
  },
  bookByHash: Map<string, Book>
): void {
  const db = getDb();
  db.withTransactionSync(() => {
    // 0. Apply incoming tombstones
    for (const t of merged.tombstones || []) {
      if (!t.entity_type || !t.entity_id) continue;
      db.runSync(
        `INSERT INTO sync_tombstones (entity_type, entity_id, deleted_at)
         VALUES (?, ?, ?)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET
           deleted_at = CASE WHEN excluded.deleted_at > sync_tombstones.deleted_at THEN excluded.deleted_at ELSE sync_tombstones.deleted_at END`,
        [t.entity_type, t.entity_id, t.deleted_at || nowIso()]
      );
      if (t.entity_type === 'annotation') {
        db.runSync(`DELETE FROM annotations WHERE id = ?`, [t.entity_id]);
      } else if (t.entity_type === 'bookmark') {
        db.runSync(`DELETE FROM bookmarks WHERE id = ?`, [t.entity_id]);
      } else if (t.entity_type === 'collection') {
        db.runSync(`DELETE FROM collections WHERE id = ?`, [t.entity_id]);
      } else if (t.entity_type === 'book') {
        const target = db.getFirstSync<{ id: string }>(
          `SELECT id FROM books WHERE content_hash = ?`,
          [t.entity_id]
        );
        if (target) {
          if (ftsAvailable) {
            try {
              db.runSync(`DELETE FROM chunks_fts WHERE book_id = ?`, [target.id]);
            } catch {
              // ignore
            }
          }
          db.runSync(`DELETE FROM books WHERE id = ?`, [target.id]);
        }
      }
    }

    // 1. Progress (Last-Write-Wins by timestamp, plus rescue unread/chapter-0 books from newer touch timestamps)
    for (const p of merged.progress || []) {
      const book = bookByHash.get(p.book_hash);
      if (!book) continue;
      const fresh = db.getFirstSync<{
        total_chapters: number;
        progress_percent: number;
        current_chapter_index: number;
        last_opened_at: string;
      }>(
        `SELECT total_chapters, progress_percent, current_chapter_index, last_opened_at FROM books WHERE id = ?`,
        [book.id]
      );
      if (!fresh) continue;
      const incomingTs = toTimestampMs(p.last_opened_at);
      const localTs = toTimestampMs(fresh.last_opened_at);
      const pct = Math.max(0, Math.min(100, Number(p.progress_percent || 0)));
      const needsRescue =
        pct > 0 &&
        (fresh.progress_percent === 0 ||
          (fresh.current_chapter_index === 0 && pct > fresh.progress_percent + 1));
      if (needsRescue || (incomingTs > localTs && (pct > 0 || fresh.progress_percent === 0))) {
        const totalCh = Math.max(1, fresh.total_chapters || 1);
        const exact = (pct / 100) * totalCh;
        const chIdx = Math.min(totalCh - 1, Math.floor(exact));
        const scroll = Math.max(0, Math.min(1, exact - chIdx));
        db.runSync(
          `UPDATE books SET progress_percent = ?, current_chapter_index = ?, current_scroll_ratio = ?, last_opened_at = ? WHERE id = ?`,
          [pct, chIdx, scroll, p.last_opened_at || fresh.last_opened_at, book.id]
        );
      }
    }

    // 2. Annotations (union by ID + dedupe by exact text per book)
    for (const a of merged.annotations || []) {
      const book = bookByHash.get(a.book_hash);
      if (!book || !a.text?.trim()) continue;
      const resolvedChapter = findChapterForQuoteOrTitle(book.id, a.text, a.chapter_title) ?? 0;
      const exists = db.getFirstSync<{ id: string; note: string; chapter_index: number }>(
        `SELECT id, note, chapter_index FROM annotations WHERE id = ? OR (book_id = ? AND text = ?) LIMIT 1`,
        [a.id, book.id, a.text]
      );
      if (exists) {
        if ((a.note && a.note !== exists.note) || a.color || (exists.chapter_index === 0 && resolvedChapter > 0)) {
          db.runSync(
            `UPDATE annotations
             SET note = CASE WHEN ? != '' THEN ? ELSE note END,
                 color = CASE WHEN ? != '' THEN ? ELSE color END,
                 chapter_index = CASE WHEN chapter_index = 0 AND ? > 0 THEN ? ELSE chapter_index END
             WHERE id = ?`,
            [a.note || '', a.note || '', a.color || '', a.color || '', resolvedChapter, resolvedChapter, exists.id]
          );
        }
        continue;
      }
      db.runSync(
        `INSERT INTO annotations (id, book_id, chapter_index, chapter_title, text, note, color, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          a.id || createId(),
          book.id,
          resolvedChapter,
          a.chapter_title || '',
          a.text,
          a.note || '',
          a.color || 'rgba(255, 220, 120, 0.55)',
          a.created_at || nowIso(),
        ]
      );
    }

    // 3. Bookmarks (union by ID, computing real chapter_index + scroll_ratio from fresh total_chapters)
    for (const bm of merged.bookmarks || []) {
      const book = bookByHash.get(bm.book_hash);
      if (!book) continue;
      const freshCh =
        db.getFirstSync<{ total_chapters: number }>(`SELECT total_chapters FROM books WHERE id = ?`, [book.id])
          ?.total_chapters ?? book.total_chapters;
      const totalCh = Math.max(1, freshCh || 1);
      const pct = Math.max(0, Math.min(100, Number(bm.progress_percent || 0)));
      const byTitle = findChapterForQuoteOrTitle(book.id, '', bm.chapter_title);
      const exact = (pct / 100) * totalCh;
      const chIdx = byTitle !== null ? byTitle : Math.min(totalCh - 1, Math.floor(exact));
      const scroll = byTitle !== null ? 0 : Math.max(0, Math.min(1, exact - chIdx));
      const existingBm = db.getFirstSync<{ id: string; chapter_index: number }>(
        `SELECT id, chapter_index FROM bookmarks WHERE id = ?`,
        [bm.id]
      );
      if (existingBm) {
        if (existingBm.chapter_index === 0 && (chIdx > 0 || scroll > 0)) {
          db.runSync(`UPDATE bookmarks SET chapter_index = ?, scroll_ratio = ? WHERE id = ?`, [
            chIdx,
            scroll,
            existingBm.id,
          ]);
        }
        continue;
      }
      db.runSync(
        `INSERT OR IGNORE INTO bookmarks (id, book_id, chapter_index, scroll_ratio, label, chapter_title, progress_percent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          bm.id || createId(),
          book.id,
          chIdx,
          scroll,
          bm.label || '',
          bm.chapter_title || '',
          pct,
          bm.created_at || nowIso(),
        ]
      );
    }

    // 4. Collections
    for (const col of merged.collections || []) {
      if (!col.name?.trim()) continue;
      const existing = db.getFirstSync<{ id: string }>(
        `SELECT id FROM collections WHERE id = ? OR lower(name) = lower(?) LIMIT 1`,
        [col.id, col.name.trim()]
      );
      const colId = existing?.id || col.id || createId();
      if (!existing) {
        db.runSync(`INSERT INTO collections (id, name, created_at) VALUES (?, ?, ?)`, [
          colId,
          col.name.trim(),
          col.created_at || nowIso(),
        ]);
      }
      for (const bh of col.book_hashes || []) {
        const book = bookByHash.get(bh);
        if (!book) continue;
        db.runSync(
          `INSERT OR IGNORE INTO collection_books (collection_id, book_id) VALUES (?, ?)`,
          [colId, book.id]
        );
      }
    }

    // 5. Reading Sessions
    for (const s of merged.reading_sessions || []) {
      const book = bookByHash.get(s.book_hash);
      if (!book || !s.day) continue;
      db.runSync(
        `INSERT OR IGNORE INTO reading_sessions (id, book_id, duration_seconds, day, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [
          s.id || createId(),
          book.id,
          Math.max(0, Math.round(Number(s.duration_seconds || 0))),
          s.day,
          s.created_at || nowIso(),
        ]
      );
    }
  });
}
