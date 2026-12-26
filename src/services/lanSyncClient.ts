import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { Directory, File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import {
  applySyncedState,
  createId,
  insertBookWithChunks,
  listAnnotations,
  listBookmarks,
  listBooks,
  listCollections,
  listReadingSessions,
  listTombstones,
  loadLanSyncConfig,
  saveChunkEmbeddings,
  saveLanSyncConfig,
  updateBookContentHash,
  type StoredLanSyncConfig,
} from '../db/database';
import { readBookBase64 } from './bookImporter';
import { indexPendingLibraryVectors } from './embeddings';
import { parseEpubFromBase64 } from './epubParser';
import { base64ToBytes, bytesToBase64, sha256Bytes } from './sha256';
import type { Book, BookChunk, TocEntry } from '../types';

const LAN_SYNC_TOKEN_KEY = 'gnoril_lan_sync_token';

export interface LanSyncSummary {
  downloadedBooks: number;
  uploadedBooks: number;
  syncedAt: string;
}

interface RemoteManifestBook {
  id: string;
  content_hash: string;
  title: string;
  author: string;
  file_type: 'epub' | 'pdf';
  file_size: number;
  has_cover: boolean;
  progress_percent: number;
  last_opened_at: string;
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

async function getStoredToken(): Promise<string> {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(LAN_SYNC_TOKEN_KEY) || '';
    }
    return (await SecureStore.getItemAsync(LAN_SYNC_TOKEN_KEY)) || '';
  } catch {
    return '';
  }
}

async function setStoredToken(token: string | null): Promise<void> {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      if (token) window.localStorage.setItem(LAN_SYNC_TOKEN_KEY, token);
      else window.localStorage.removeItem(LAN_SYNC_TOKEN_KEY);
      return;
    }
    if (token) await SecureStore.setItemAsync(LAN_SYNC_TOKEN_KEY, token);
    else await SecureStore.deleteItemAsync(LAN_SYNC_TOKEN_KEY);
  } catch {
    // ignore
  }
}

export async function getLanSyncPairing(): Promise<(StoredLanSyncConfig & { paired: boolean }) | null> {
  const cfg = loadLanSyncConfig();
  if (!cfg) return null;
  const token = await getStoredToken();
  if (!token) return null;
  return { ...cfg, paired: true };
}

export async function pairWithDesktop(
  rawServerUrl: string,
  rawCode: string,
  deviceName = Platform.OS === 'ios' ? 'Gnoril iPhone' : 'Gnoril Android'
): Promise<StoredLanSyncConfig> {
  const serverUrl = normalizeServerUrl(rawServerUrl);
  const code = (rawCode || '').replace(/\s+/g, '');
  if (!serverUrl) throw new Error('Enter your Desktop address (e.g. 192.168.1.5:43116).');
  if (code.length < 6) throw new Error('Enter the 6-digit pairing code shown on Desktop.');

  const res = await fetch(`${serverUrl}/sync/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, deviceName }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Pairing failed (${res.status}). Check Wi-Fi & code.`);
  }

  await setStoredToken(String(data.token));
  const cfg: StoredLanSyncConfig = {
    serverUrl,
    serverName: String(data.serverName || 'Gnoril Desktop'),
    deviceId: String(data.deviceId || ''),
    lastSyncAt: null,
  };
  saveLanSyncConfig(cfg);
  return cfg;
}

export async function unpairDesktop(): Promise<void> {
  await setStoredToken(null);
  saveLanSyncConfig(null);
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

async function downloadBookFromDesktop(
  serverUrl: string,
  token: string,
  remote: RemoteManifestBook
): Promise<Book> {
  const bookId = createId();
  const ext = remote.file_type === 'pdf' ? 'pdf' : 'epub';
  let fileUri = '';
  let coverUri = '';
  let base64 = '';

  if (Platform.OS !== 'web') {
    const booksDir = ensureLocalDir('books');
    const destFile = new File(booksDir, `${bookId}.${ext}`);
    await File.downloadFileAsync(`${serverUrl}/sync/books/${remote.content_hash}/file`, destFile, {
      idempotent: true,
      headers: { Authorization: `Bearer ${token}` },
    });
    fileUri = destFile.uri;
    if (remote.file_type === 'epub') {
      base64 = await destFile.base64();
    }
  } else {
    const res = await fetch(`${serverUrl}/sync/books/${remote.content_hash}/file`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`Failed to download “${remote.title}” (${res.status}).`);
    }
    const buf = await res.arrayBuffer();
    base64 = bytesToBase64(new Uint8Array(buf));
    fileUri = `web-epub://${bookId}`;
  }

  if (remote.file_type === 'epub') {
    const parsed = await parseEpubFromBase64(base64, remote.title);
    if (parsed.coverBase64) {
      if (Platform.OS !== 'web') {
        const coversDir = ensureLocalDir('covers');
        const coverFile = new File(coversDir, `${bookId}.${parsed.coverExt}`);
        coverFile.write(parsed.coverBase64, { encoding: 'base64' });
        coverUri = coverFile.uri;
      } else {
        coverUri = `data:image/${parsed.coverExt};base64,${parsed.coverBase64}`;
      }
    }

    const totalCh = Math.max(1, parsed.chapters.length);
    const exact = ((remote.progress_percent || 0) / 100) * totalCh;
    const chIdx = Math.min(totalCh - 1, Math.floor(exact));
    const scroll = Math.max(0, Math.min(1, exact - chIdx));

    const saved = insertBookWithChunks(
      {
        id: bookId,
        title: remote.title || parsed.title,
        author: remote.author || parsed.author,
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
    // Prefer pulling Desktop's pre-computed jina-embeddings-v2-small-en vectors aligned by normalized text
    void (async () => {
      try {
        const embRes = await fetch(`${serverUrl}/sync/books/${remote.content_hash}/embeddings`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (embRes.ok) {
          const embData = await embRes.json();
          const list = Array.isArray(embData?.embeddings) ? embData.embeddings : [];
          if (list.length > 0) {
            const normText = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 240);
            const localByNorm = new Map<string, number>();
            for (const ch of parsed.chunks) {
              localByNorm.set(normText(ch.text), ch.chunk_id);
            }
            const entries: { book_id: string; chunk_id: number; embedding: Float32Array }[] = [];
            for (const item of list) {
              const raw = base64ToBytes(String(item.b64 || ''));
              if (raw.byteLength < 4 || raw.byteLength % 4 !== 0) continue;
              const matchedChunkId = item.text
                ? localByNorm.get(normText(String(item.text)))
                : Number(item.chunk_id);
              if (matchedChunkId === undefined) continue;
              const f32 = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
              entries.push({ book_id: saved.id, chunk_id: matchedChunkId, embedding: f32 });
            }
            if (entries.length > 0) {
              saveChunkEmbeddings(entries);
              return;
            }
          }
        }
      } catch {
        // Fall through to local indexing if Desktop embeddings unavailable
      }
      await indexPendingLibraryVectors(saved.id).catch(() => {});
    })();
    return { ...saved, content_hash: remote.content_hash };
  }

  // PDF book
  const placeholderToc: TocEntry[] = [
    { index: 0, title: 'Document', href: '', chunkStart: 0, chunkEnd: 0 },
  ];
  const placeholderChunks: Omit<BookChunk, 'book_id'>[] = [
    {
      chunk_id: 0,
      chapter_index: 0,
      chapter_name: 'Document',
      text: `PDF Document: ${remote.title}.`,
    },
  ];
  const saved = insertBookWithChunks(
    {
      id: bookId,
      title: remote.title,
      author: remote.author || 'PDF Document',
      file_type: 'pdf',
      file_uri: fileUri,
      cover_uri: coverUri,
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

async function uploadBookToDesktop(
  serverUrl: string,
  token: string,
  book: Book,
  contentHash: string
): Promise<void> {
  const ext = book.file_type === 'pdf' ? 'pdf' : 'epub';
  const safeFileName = `${book.title.replace(/[^\w.\-\s]/g, '').trim() || book.id}.${ext}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/octet-stream',
    'X-Filename': encodeURIComponent(safeFileName),
    'X-File-Type': book.file_type,
    'X-Content-Hash': contentHash,
    'X-Title': encodeURIComponent(book.title),
    'X-Author': encodeURIComponent(book.author),
  };

  if (Platform.OS !== 'web' && book.file_uri.startsWith('file://')) {
    const result = await LegacyFileSystem.uploadAsync(`${serverUrl}/sync/books/upload`, book.file_uri, {
      httpMethod: 'POST',
      uploadType: LegacyFileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers,
    });
    if (result.status < 200 || result.status >= 300) {
      throw new Error(`Upload failed for “${book.title}”: ${(result.body || '').slice(0, 120) || result.status}`);
    }
    return;
  }

  const b64 = await readBookBase64(book.file_uri);
  const bytes = base64ToBytes(b64);
  const res = await fetch(`${serverUrl}/sync/books/upload`, {
    method: 'POST',
    headers,
    body: bytes as any,
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Upload failed for “${book.title}”: ${err.slice(0, 120) || res.status}`);
  }
}

export async function syncWithDesktop(
  onProgress?: (stage: string) => void
): Promise<LanSyncSummary> {
  const cfg = loadLanSyncConfig();
  const token = await getStoredToken();
  if (!cfg || !token) {
    throw new Error('Not paired with a Desktop Gnoril instance.');
  }

  onProgress?.(`Connecting to ${cfg.serverName}…`);
  const manifestRes = await fetch(`${cfg.serverUrl}/sync/manifest`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (manifestRes.status === 401) {
    throw new Error('Device access was revoked on Desktop. Unpair and pair again.');
  }
  if (!manifestRes.ok) {
    throw new Error(`Desktop sync unreachable (${manifestRes.status}). Make sure both devices are on the same Wi-Fi.`);
  }

  const manifestData = await manifestRes.json();
  const remoteBooks: RemoteManifestBook[] = Array.isArray(manifestData?.books)
    ? manifestData.books
    : [];

  const localBooks = listBooks();
  const localByHash = await computeAndCacheBookHashes(localBooks, onProgress);
  const remoteHashes = new Set(remoteBooks.map((b) => b.content_hash));

  // 1. Download books present on Desktop but missing on Mobile
  let downloadedBooks = 0;
  const toDownload = remoteBooks.filter((rb) => !localByHash.has(rb.content_hash));
  for (let i = 0; i < toDownload.length; i++) {
    const rb = toDownload[i];
    onProgress?.(`Downloading (${i + 1}/${toDownload.length}): ${rb.title}…`);
    const added = await downloadBookFromDesktop(cfg.serverUrl, token, rb);
    localByHash.set(rb.content_hash, added);
    downloadedBooks += 1;
  }

  // 2. Upload books present on Mobile (non-sample) but missing on Desktop
  let uploadedBooks = 0;
  const toUpload = Array.from(localByHash.entries()).filter(([hash]) => !remoteHashes.has(hash));
  for (let i = 0; i < toUpload.length; i++) {
    const [hash, book] = toUpload[i];
    onProgress?.(`Uploading (${i + 1}/${toUpload.length}): ${book.title}…`);
    await uploadBookToDesktop(cfg.serverUrl, token, book, hash);
    uploadedBooks += 1;
  }

  // 3. Exchange bidirectional state (progress, highlights, bookmarks, collections, streaks)
  onProgress?.('Syncing progress, highlights & bookmarks…');
  const hashByLocalId = new Map<string, string>();
  for (const [hash, book] of localByHash.entries()) {
    hashByLocalId.set(book.id, hash);
  }

  const progressPayload = Array.from(localByHash.entries()).map(([hash, b]) => ({
    book_hash: hash,
    progress_percent: b.progress_percent,
    current_chapter_index: b.current_chapter_index,
    current_scroll_ratio: b.current_scroll_ratio,
    last_snippet: b.last_snippet,
    last_opened_at: b.last_opened_at,
  }));

  const annotationsPayload = listAnnotations()
    .map((a) => {
      const bh = hashByLocalId.get(a.book_id);
      if (!bh) return null;
      return {
        id: a.id,
        book_hash: bh,
        chapter_title: a.chapter_title,
        text: a.text,
        note: a.note,
        color: a.color,
        created_at: a.created_at,
      };
    })
    .filter(Boolean);

  const bookmarksPayload = listBookmarks()
    .map((bm) => {
      const bh = hashByLocalId.get(bm.book_id);
      if (!bh) return null;
      return {
        id: bm.id,
        book_hash: bh,
        label: bm.label,
        chapter_title: bm.chapter_title,
        progress_percent: bm.progress_percent,
        created_at: bm.created_at,
      };
    })
    .filter(Boolean);

  const collectionsPayload = listCollections().map((c) => ({
    id: c.id,
    name: c.name,
    book_hashes: c.book_ids.map((id) => hashByLocalId.get(id)).filter(Boolean) as string[],
    created_at: c.created_at,
  }));

  const sessionsPayload = listReadingSessions()
    .map((s) => {
      const bh = hashByLocalId.get(s.book_id);
      if (!bh) return null;
      return {
        id: s.id,
        book_hash: bh,
        duration_seconds: s.duration_seconds,
        day: s.day,
        created_at: s.created_at,
      };
    })
    .filter(Boolean);

  const stateRes = await fetch(`${cfg.serverUrl}/sync/state`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      progress: progressPayload,
      annotations: annotationsPayload,
      bookmarks: bookmarksPayload,
      collections: collectionsPayload,
      reading_sessions: sessionsPayload,
      tombstones: listTombstones(),
    }),
  });

  if (!stateRes.ok) {
    throw new Error(`State sync failed (${stateRes.status}).`);
  }
  const stateJson = await stateRes.json();
  if (stateJson?.state) {
    applySyncedState(stateJson.state, localByHash);
  }

  const syncedAt = String(stateJson?.syncedAt || new Date().toISOString());
  saveLanSyncConfig({ ...cfg, lastSyncAt: syncedAt });

  return { downloadedBooks, uploadedBooks, syncedAt };
}
