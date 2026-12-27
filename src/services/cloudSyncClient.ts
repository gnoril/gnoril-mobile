import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import {
  applySyncedState,
  createId,
  getDb,
  insertBookWithChunks,
  listAnnotations,
  listBookmarks,
  listBooks,
  listCollections,
  listReadingSessions,
  listTombstones,
  loadStoredSettings,
  repairBookParsedData,
  saveChunkEmbeddings,
  updateBookContentHash,
} from '../db/database';
import { readBookBase64 } from './bookImporter';
import { indexPendingLibraryVectors } from './embeddings';
import { parseEpubFromBase64 } from './epubParser';
import { base64ToBytes, sha256Bytes } from './sha256';
import type { Book, BookChunk, TocEntry } from '../types';

const CLOUD_API_URL = 'https://api.gnoril.com';
const CLOUD_TOKEN_KEY = 'gnoril_cloud_session_token';

export interface CloudSyncSummary {
  uploadedBooks: number;
  downloadedBooks: number;
  syncedAt: string;
}

interface RemoteCloudBook {
  content_hash: string;
  title: string;
  author: string;
  file_type: 'epub' | 'pdf' | string;
  file_size?: number;
  progress_percent: number;
  last_opened_at: string;
}

export async function hasCloudSessionToken(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    return Boolean(await SecureStore.getItemAsync(CLOUD_TOKEN_KEY));
  } catch {
    return false;
  }
}

async function getCloudToken(): Promise<string> {
  if (Platform.OS === 'web') return '';
  return (await SecureStore.getItemAsync(CLOUD_TOKEN_KEY)) || '';
}

function ensureLocalDir(subDir: string): Directory {
  const dir = new Directory(Paths.document, subDir);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

async function computeAndCacheBookHashes(
  books: Book[],
  onProgress?: (stage: string) => void
): Promise<Map<string, Book>> {
  const byHash = new Map<string, Book>();
  for (const b of books) {
    if (b.file_uri.startsWith('sample://')) continue;
    let hash = b.content_hash || '';
    if (!hash || hash.length !== 64) {
      try {
        onProgress?.(`Hashing “${b.title}”…`);
        const b64 = await readBookBase64(b.file_uri);
        hash = sha256Bytes(base64ToBytes(b64));
        updateBookContentHash(b.id, hash);
      } catch {
        continue;
      }
    }
    byHash.set(hash, { ...b, content_hash: hash });
  }
  return byHash;
}

export async function repairHollowLocalEpub(
  book: Book,
  headers?: Record<string, string>
): Promise<Book> {
  if (
    Platform.OS === 'web' ||
    book.file_type !== 'epub' ||
    !book.file_uri ||
    book.file_uri.startsWith('sample://')
  ) {
    return book;
  }
  const missingCover = !book.cover_uri;
  const missingToc = !book.toc_json || book.toc_json === '[]' || (book.total_chapters || 0) <= 1;
  if (!missingCover && !missingToc) return book;

  try {
    const base64 = await readBookBase64(book.file_uri);
    const parsed = await parseEpubFromBase64(base64, book.title || 'Untitled');
    let coverUri = book.cover_uri || '';
    if (!coverUri && parsed.coverBase64) {
      const coversDir = ensureLocalDir('covers');
      const coverFile = new File(coversDir, `${book.id}.${parsed.coverExt}`);
      coverFile.write(parsed.coverBase64, { encoding: 'base64' });
      coverUri = coverFile.uri;
    }
    const updated = repairBookParsedData(book.id, {
      cover_uri: coverUri,
      toc_json: JSON.stringify(parsed.toc),
      total_chapters: parsed.chapters.length,
      total_words: parsed.totalWords,
      chunks: parsed.chunks,
    });
    if (headers && book.content_hash && parsed.chunks.length > 0) {
      void pullBookEmbeddingsFromCloud(headers, book.id, book.content_hash, parsed.chunks);
    }
    return updated ? { ...updated, content_hash: book.content_hash } : book;
  } catch {
    return book;
  }
}

async function pullBookEmbeddingsFromCloud(
  headers: Record<string, string>,
  bookId: string,
  contentHash: string,
  parsedChunks: Omit<BookChunk, 'book_id'>[]
): Promise<void> {
  try {
    const embPresign = await fetch(`${CLOUD_API_URL}/v1/books/download-url`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content_hash: contentHash, file_type: 'embeddings' }),
    });
    if (embPresign.ok) {
      const { download_url } = (await embPresign.json()) as { download_url: string };
      const embRes = await fetch(download_url);
      if (embRes.ok) {
        const embData = (await embRes.json()) as {
          chunks?: { chunk_id: number; text?: string; embedding_b64?: string }[];
        };
        const list = Array.isArray(embData?.chunks) ? embData.chunks : [];
        if (list.length > 0) {
          const normText = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 240);
          const localByNorm = new Map<string, number>();
          for (const ch of parsedChunks) {
            localByNorm.set(normText(ch.text), ch.chunk_id);
          }
          const entries: { book_id: string; chunk_id: number; embedding: Float32Array }[] = [];
          for (const item of list) {
            if (!item.embedding_b64) continue;
            const raw = base64ToBytes(item.embedding_b64);
            if (raw.byteLength < 4 || raw.byteLength % 4 !== 0) continue;
            const matchedChunkId = item.text
              ? localByNorm.get(normText(item.text))
              : Number(item.chunk_id);
            if (matchedChunkId === undefined) continue;
            const f32 = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
            entries.push({ book_id: bookId, chunk_id: matchedChunkId, embedding: f32 });
          }
          if (entries.length > 0) {
            saveChunkEmbeddings(entries);
            return;
          }
        }
      }
    }
  } catch {
    // Fall through to local on-device indexing if cloud embeddings unavailable
  }
  await indexPendingLibraryVectors(bookId).catch(() => {});
}

async function downloadBookFromCloud(
  headers: Record<string, string>,
  remote: RemoteCloudBook
): Promise<Book | null> {
  if (Platform.OS === 'web') return null;

  const dlPresign = await fetch(`${CLOUD_API_URL}/v1/books/download-url`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ content_hash: remote.content_hash, file_type: remote.file_type || 'epub' }),
  });
  if (!dlPresign.ok) return null;
  const { download_url } = (await dlPresign.json()) as { download_url: string };

  const bookId = createId();
  const isPdf = String(remote.file_type).toLowerCase() === 'pdf';
  const ext = isPdf ? 'pdf' : 'epub';
  const booksDir = ensureLocalDir('books');
  const destFile = new File(booksDir, `${bookId}.${ext}`);

  const dlResult = await LegacyFileSystem.downloadAsync(download_url, destFile.uri);
  if (dlResult.status < 200 || dlResult.status >= 300) {
    return null;
  }

  const fileUri = destFile.uri;

  if (!isPdf) {
    const base64 = await LegacyFileSystem.readAsStringAsync(fileUri, {
      encoding: LegacyFileSystem.EncodingType.Base64,
    });
    const parsed = await parseEpubFromBase64(base64, remote.title || 'Untitled');
    let coverUri = '';
    if (parsed.coverBase64) {
      const coversDir = ensureLocalDir('covers');
      const coverFile = new File(coversDir, `${bookId}.${parsed.coverExt}`);
      coverFile.write(parsed.coverBase64, { encoding: 'base64' });
      coverUri = coverFile.uri;
    }

    const totalCh = Math.max(1, parsed.chapters.length);
    const exact = ((remote.progress_percent || 0) / 100) * totalCh;
    const chIdx = Math.min(totalCh - 1, Math.floor(exact));
    const scroll = Math.max(0, Math.min(1, exact - chIdx));

    const saved = insertBookWithChunks(
      {
        id: bookId,
        title: remote.title || parsed.title || 'Untitled',
        author: remote.author || parsed.author || '',
        file_type: 'epub',
        file_uri: fileUri,
        cover_uri: coverUri,
        content_hash: remote.content_hash,
        toc_json: JSON.stringify(parsed.toc),
        total_chapters: parsed.chapters.length,
        total_words: parsed.totalWords,
        progress_percent: remote.progress_percent || 0,
        current_chapter_index: chIdx,
        current_scroll_ratio: scroll,
        last_snippet: parsed.chunks[0]?.text.slice(0, 420) || '',
      },
      parsed.chunks
    );
    updateBookContentHash(saved.id, remote.content_hash);
    void pullBookEmbeddingsFromCloud(headers, saved.id, remote.content_hash, parsed.chunks);
    return { ...saved, content_hash: remote.content_hash };
  }

  const placeholderToc: TocEntry[] = [
    { index: 0, title: 'Document', href: '', chunkStart: 0, chunkEnd: 0 },
  ];
  const placeholderChunks: Omit<BookChunk, 'book_id'>[] = [
    {
      chunk_id: 0,
      chapter_index: 0,
      chapter_name: 'Document',
      text: `PDF Document: ${remote.title || 'Untitled'}.`,
    },
  ];
  const saved = insertBookWithChunks(
    {
      id: bookId,
      title: remote.title || 'Untitled',
      author: remote.author || 'PDF Document',
      file_type: 'pdf',
      file_uri: fileUri,
      cover_uri: '',
      content_hash: remote.content_hash,
      toc_json: JSON.stringify(placeholderToc),
      total_chapters: 1,
      total_words: 0,
      progress_percent: remote.progress_percent || 0,
      current_chapter_index: 0,
      current_scroll_ratio: 0,
      last_snippet: '',
    },
    placeholderChunks
  );
  updateBookContentHash(saved.id, remote.content_hash);
  return { ...saved, content_hash: remote.content_hash };
}

let inFlightCloudSync: Promise<CloudSyncSummary> | null = null;

export function syncWithGnorilCloud(
  onProgress?: (stage: string) => void
): Promise<CloudSyncSummary> {
  if (inFlightCloudSync) return inFlightCloudSync;
  inFlightCloudSync = runSyncWithGnorilCloud(onProgress).finally(() => {
    inFlightCloudSync = null;
  });
  return inFlightCloudSync;
}

async function runSyncWithGnorilCloud(
  onProgress?: (stage: string) => void
): Promise<CloudSyncSummary> {
  const token = await getCloudToken();
  if (!token) {
    throw new Error('Sign in with Gnoril Cloud first.');
  }

  const headers: Record<string, string> = {
    'X-Session-Token': token,
    'Content-Type': 'application/json',
  };

  // 1. Fetch remote state & manifest
  onProgress?.('Connecting to Gnoril Cloud…');
  const pullRes = await fetch(`${CLOUD_API_URL}/v1/sync/state`, { headers });
  if (pullRes.status === 401) {
    throw new Error('Cloud session expired. Sign out and sign in again.');
  }
  if (!pullRes.ok) {
    throw new Error(`Cloud sync unreachable (${pullRes.status}).`);
  }

  const remote = (await pullRes.json()) as {
    books?: RemoteCloudBook[];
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
      deleted_at?: string;
    }[];
  };

  const remoteBooks = Array.isArray(remote.books) ? remote.books : [];
  const remoteHashes = new Set(remoteBooks.map((b) => b.content_hash).filter(Boolean));
  const deletedBookHashes = new Set(
    (remote.tombstones || [])
      .filter((t) => t.entity_type === 'book')
      .map((t) => t.entity_id)
  );

  // 2. Hash any unhashed local books & auto-repair any hollow EPUBs missing cover/TOC/chapters
  const localBooks = listBooks();
  const localByHash = await computeAndCacheBookHashes(localBooks, onProgress);
  for (const [hash, b] of Array.from(localByHash.entries())) {
    if (b.file_type === 'epub' && (!b.cover_uri || !b.toc_json || b.toc_json === '[]' || b.total_chapters <= 1)) {
      onProgress?.(`Indexing “${b.title}”…`);
      const repaired = await repairHollowLocalEpub(b, headers);
      localByHash.set(hash, repaired);
    }
  }
  const localTitleKeys = new Set(
    Array.from(localByHash.values()).map(
      (b) => `${(b.title || '').trim().toLowerCase()}::${(b.author || '').trim().toLowerCase()}`
    )
  );

  // 3. Download books present on Cloud but missing locally (with full EPUB parse, cover, TOC, chunks & embeddings)
  let downloadedBooks = 0;
  const toDownload = remoteBooks.filter((rb) => {
    if (!rb.content_hash || deletedBookHashes.has(rb.content_hash)) return false;
    if (localByHash.has(rb.content_hash)) return false;
    const titleKey = `${(rb.title || '').trim().toLowerCase()}::${(rb.author || '').trim().toLowerCase()}`;
    return !localTitleKeys.has(titleKey);
  });

  for (let i = 0; i < toDownload.length; i++) {
    const rb = toDownload[i];
    onProgress?.(`Downloading (${i + 1}/${toDownload.length}): ${rb.title}…`);
    const added = await downloadBookFromCloud(headers, rb);
    if (added) {
      localByHash.set(rb.content_hash, added);
      localTitleKeys.add(
        `${(rb.title || '').trim().toLowerCase()}::${(rb.author || '').trim().toLowerCase()}`
      );
      downloadedBooks += 1;
    }
  }

  // 4. Upload local books missing on Cloud via S3 presigned URLs
  let uploadedBooks = 0;
  const toUpload = Array.from(localByHash.entries()).filter(
    ([hash, b]) =>
      !remoteHashes.has(hash) &&
      !deletedBookHashes.has(hash) &&
      Platform.OS !== 'web' &&
      b.file_uri.startsWith('file://')
  );

  for (let i = 0; i < toUpload.length; i++) {
    const [hash, book] = toUpload[i];
    onProgress?.(`Uploading (${i + 1}/${toUpload.length}): ${book.title}…`);
    const presignRes = await fetch(`${CLOUD_API_URL}/v1/books/upload-url`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content_hash: hash, file_type: book.file_type }),
    });
    if (!presignRes.ok) continue;
    const { upload_url } = (await presignRes.json()) as { upload_url: string };
    const uploadResult = await LegacyFileSystem.uploadAsync(upload_url, book.file_uri, {
      httpMethod: 'PUT',
      uploadType: LegacyFileSystem.FileSystemUploadType.BINARY_CONTENT,
    });
    if (uploadResult.status >= 200 && uploadResult.status < 300) {
      uploadedBooks += 1;
    }
  }

  // 5. Apply remote state locally using the same transactional merge as Local Wi-Fi Sync
  onProgress?.('Merging progress, highlights & bookmarks…');
  applySyncedState(
    {
      progress: remoteBooks.map((b) => ({
        book_hash: b.content_hash,
        progress_percent: b.progress_percent ?? 0,
        last_opened_at: b.last_opened_at || '',
      })),
      annotations: remote.annotations || [],
      bookmarks: remote.bookmarks || [],
      collections: remote.collections || [],
      reading_sessions: remote.reading_sessions || [],
      tombstones: (remote.tombstones || []).map((t) => ({
        entity_type: t.entity_type,
        entity_id: t.entity_id,
        deleted_at: t.deleted_at || new Date().toISOString(),
      })),
    },
    localByHash
  );

  // 6. Push merged local state back to Cloud (including metadata, progress, sessions, chat & reader prefs)
  onProgress?.('Pushing updates to Gnoril Cloud…');
  const refreshedBooks = listBooks();
  const refreshedByHash = new Map<string, Book>();
  const hashByLocalId = new Map<string, string>();
  for (const b of refreshedBooks) {
    if (!b.content_hash) continue;
    refreshedByHash.set(b.content_hash, b);
    hashByLocalId.set(b.id, b.content_hash);
  }

  const books = Array.from(refreshedByHash.values()).map((b) => ({
    content_hash: b.content_hash,
    title: b.title || 'Untitled',
    author: b.author || '',
    file_type: b.file_type || 'epub',
    file_size: (b as { file_size?: number }).file_size ?? 0,
    progress_percent: b.progress_percent ?? 0,
    last_opened_at: b.last_opened_at || new Date().toISOString(),
  }));

  const progress = Array.from(refreshedByHash.values()).map((b) => ({
    book_hash: b.content_hash,
    progress_percent: b.progress_percent,
    current_chapter_index: b.current_chapter_index,
    current_scroll_ratio: b.current_scroll_ratio,
    last_snippet: b.last_snippet,
    last_opened_at: b.last_opened_at,
  }));

  const annotations = listAnnotations()
    .filter((a) => hashByLocalId.has(a.book_id))
    .map((a) => ({
      id: a.id,
      book_hash: hashByLocalId.get(a.book_id)!,
      chapter_title: a.chapter_title,
      text: a.text,
      note: a.note,
      color: a.color,
      created_at: a.created_at,
    }));

  const bookmarks = listBookmarks()
    .filter((bm) => hashByLocalId.has(bm.book_id))
    .map((bm) => ({
      id: bm.id,
      book_hash: hashByLocalId.get(bm.book_id)!,
      label: bm.label,
      chapter_title: bm.chapter_title,
      progress_percent: bm.progress_percent,
      created_at: bm.created_at,
    }));

  const collections = listCollections().map((c) => ({
    id: c.id,
    name: c.name,
    book_hashes: c.book_ids.map((id) => hashByLocalId.get(id)).filter(Boolean),
    created_at: c.created_at,
  }));

  const reading_sessions = listReadingSessions()
    .filter((s) => hashByLocalId.has(s.book_id))
    .map((s) => ({
      id: s.id,
      book_hash: hashByLocalId.get(s.book_id)!,
      duration_seconds: s.duration_seconds,
      day: s.day,
      created_at: s.created_at,
    }));

  let chat_sessions: { id: string; book_hash: string; title: string; created_at: string }[] = [];
  let chat_messages: {
    id: string;
    session_id: string;
    role: string;
    content: string;
    citations_json: string;
    created_at: string;
  }[] = [];
  try {
    const db = getDb();
    const csRows = db.getAllSync<{ id: string; book_id: string; title: string; created_at: string }>(
      `SELECT id, book_id, title, created_at FROM chat_sessions`
    );
    chat_sessions = csRows.map((cs) => ({
      id: cs.id,
      book_hash: hashByLocalId.get(cs.book_id) || '',
      title: cs.title || '',
      created_at: cs.created_at,
    }));
    const cmRows = db.getAllSync<{
      id: string;
      session_id: string;
      role: string;
      content: string;
      citations_json: string;
      created_at: string;
    }>(`SELECT id, session_id, role, content, citations_json, created_at FROM chat_messages`);
    chat_messages = cmRows.map((cm) => ({
      id: cm.id,
      session_id: cm.session_id,
      role: cm.role,
      content: cm.content,
      citations_json: cm.citations_json || '[]',
      created_at: cm.created_at,
    }));
  } catch {
    // ignore if chat tables empty/unavailable
  }

  let reader_preferences: Record<string, unknown> | undefined;
  try {
    const stored = loadStoredSettings();
    reader_preferences = {
      theme_mode: stored.theme,
      palette_id: stored.theme || 'charcoal',
      font_family: stored.reader?.fontFamily || 'serif',
      font_size: stored.reader?.fontSize || 18,
      line_height: stored.reader?.lineHeight || 1.6,
    };
  } catch {
    // ignore
  }

  const stateRes = await fetch(`${CLOUD_API_URL}/v1/sync/state`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      books,
      progress,
      annotations,
      bookmarks,
      collections,
      reading_sessions,
      chat_sessions,
      chat_messages,
      reader_preferences,
      tombstones: listTombstones(),
    }),
  });
  if (!stateRes.ok) {
    throw new Error(`Cloud state sync failed (${stateRes.status})`);
  }

  return { uploadedBooks, downloadedBooks, syncedAt: new Date().toISOString() };
}
