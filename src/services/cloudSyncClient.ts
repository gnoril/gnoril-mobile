import { Platform } from 'react-native';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import {
  createId,
  getDb,
  insertBookWithChunks,
  listAnnotations,
  listBookmarks,
  listBooks,
  listCollections,
  listReadingSessions,
  listTombstones,
  updateBookContentHash,
} from '../db/database';

const CLOUD_API_URL = 'https://api.gnoril.com';
const CLOUD_TOKEN_KEY = 'gnoril_cloud_session_token';

export interface CloudSyncSummary {
  uploadedBooks: number;
  downloadedBooks: number;
  syncedAt: string;
}

async function getCloudToken(): Promise<string> {
  if (Platform.OS === 'web') return '';
  return (await SecureStore.getItemAsync(CLOUD_TOKEN_KEY)) || '';
}

export async function syncWithGnorilCloud(): Promise<CloudSyncSummary> {
  const token = await getCloudToken();
  if (!token) {
    throw new Error('Sign in with Gnoril Cloud first.');
  }

  const headers = {
    'X-Session-Token': token,
    'Content-Type': 'application/json',
  };

  // 1. Fetch remote manifest
  const manifestRes = await fetch(`${CLOUD_API_URL}/v1/sync/manifest`, { headers });
  if (!manifestRes.ok) {
    throw new Error(`Cloud manifest failed (${manifestRes.status})`);
  }
  const manifestData = (await manifestRes.json()) as {
    books?: { content_hash: string }[];
  };
  const remoteHashes = new Set((manifestData.books || []).map((b) => b.content_hash));

  // 2. Upload local books missing on cloud via S3 presigned URLs
  const localBooks = listBooks();
  const hashByLocalId = new Map<string, string>();
  let uploadedBooks = 0;

  for (const book of localBooks) {
    const hash = book.content_hash || '';
    if (!hash) continue;
    hashByLocalId.set(book.id, hash);
    if (remoteHashes.has(hash)) continue;
    if (Platform.OS === 'web' || !book.file_uri.startsWith('file://')) continue;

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

  // 3. Push state (books metadata, progress, highlights, bookmarks, collections, reading sessions, tombstones)
  const books = localBooks
    .filter((b) => Boolean(b.content_hash))
    .map((b) => ({
      content_hash: b.content_hash,
      title: b.title || 'Untitled',
      author: b.author || '',
      file_type: b.file_type || 'epub',
      file_size: (b as { file_size?: number }).file_size ?? 0,
      progress_percent: b.progress_percent ?? 0,
      last_opened_at: b.last_opened_at || new Date().toISOString(),
    }));

  const progress = localBooks
    .filter((b) => Boolean(b.content_hash))
    .map((b) => ({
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
      tombstones: listTombstones(),
    }),
  });
  if (!stateRes.ok) {
    throw new Error(`Cloud state sync failed (${stateRes.status})`);
  }

  // 4. Pull remote state & download missing books (two-way sync)
  let downloadedBooks = 0;
  try {
    const pullRes = await fetch(`${CLOUD_API_URL}/v1/sync/state`, { headers });
    if (pullRes.ok && Platform.OS !== 'web') {
      const remote = (await pullRes.json()) as {
        books?: {
          content_hash: string;
          title: string;
          author: string;
          file_type: string;
          progress_percent: number;
          last_opened_at: string;
        }[];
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
        reading_sessions?: {
          id: string;
          book_hash: string;
          duration_seconds: number;
          day: string;
          created_at: string;
        }[];
        tombstones?: { entity_type: string; entity_id: string }[];
      };

      const localHashes = new Set(localBooks.map((b) => b.content_hash).filter(Boolean));
      const localTitleKeys = new Set(
        localBooks.map((b) => `${(b.title || '').trim().toLowerCase()}::${(b.author || '').trim().toLowerCase()}`)
      );
      const localIdByHash = new Map<string, string>();
      for (const [id, h] of hashByLocalId.entries()) localIdByHash.set(h, id);
      const baseDir = LegacyFileSystem.documentDirectory || '';
      const booksDir = `${baseDir}books/`;

      for (const rb of remote.books || []) {
        const titleKey = `${(rb.title || '').trim().toLowerCase()}::${(rb.author || '').trim().toLowerCase()}`;
        if (!rb.content_hash || localHashes.has(rb.content_hash) || localTitleKeys.has(titleKey) || !baseDir) continue;
        const dlPresign = await fetch(`${CLOUD_API_URL}/v1/books/download-url`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ content_hash: rb.content_hash, file_type: rb.file_type || 'epub' }),
        });
        if (!dlPresign.ok) continue;
        const { download_url } = (await dlPresign.json()) as { download_url: string };
        const ext = rb.file_type === 'pdf' ? 'pdf' : 'epub';
        const destUri = `${booksDir}${rb.content_hash}.${ext}`;
        await LegacyFileSystem.makeDirectoryAsync(booksDir, { intermediates: true }).catch(() => {});
        const dlResult = await LegacyFileSystem.downloadAsync(download_url, destUri);
        if (dlResult.status >= 200 && dlResult.status < 300) {
          const newId = createId();
          insertBookWithChunks(
            {
              id: newId,
              title: rb.title || 'Untitled',
              author: rb.author || '',
              file_uri: destUri,
              file_type: ext,
              content_hash: rb.content_hash,
              cover_uri: '',
              toc_json: '[]',
              total_chapters: 0,
              total_words: 0,
              progress_percent: rb.progress_percent ?? 0,
              current_chapter_index: 0,
              current_scroll_ratio: 0,
              last_snippet: '',
            },
            []
          );
          updateBookContentHash(newId, rb.content_hash);
          localHashes.add(rb.content_hash);
          localTitleKeys.add(titleKey);
          localIdByHash.set(rb.content_hash, newId);
          downloadedBooks += 1;
        }
      }

      const db = getDb();
      for (const ann of remote.annotations || []) {
        const bookId = localIdByHash.get(ann.book_hash);
        if (!bookId || !ann.id) continue;
        db.runSync(
          `INSERT OR IGNORE INTO annotations (id, book_id, chapter_title, text, note, color, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [ann.id, bookId, ann.chapter_title || '', ann.text || '', ann.note || '', ann.color || 'gold', ann.created_at || new Date().toISOString()]
        );
      }
      for (const bm of remote.bookmarks || []) {
        const bookId = localIdByHash.get(bm.book_hash);
        if (!bookId || !bm.id) continue;
        db.runSync(
          `INSERT OR IGNORE INTO bookmarks (id, book_id, label, chapter_title, progress_percent, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [bm.id, bookId, bm.label || '', bm.chapter_title || '', bm.progress_percent ?? 0, bm.created_at || new Date().toISOString()]
        );
      }
      for (const rs of remote.reading_sessions || []) {
        const bookId = localIdByHash.get(rs.book_hash);
        if (!bookId || !rs.id) continue;
        db.runSync(
          `INSERT OR IGNORE INTO reading_sessions (id, book_id, duration_seconds, day, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          [rs.id, bookId, rs.duration_seconds ?? 0, rs.day || '', rs.created_at || new Date().toISOString()]
        );
      }
    }
  } catch {
    // non-fatal: push already succeeded
  }

  return { uploadedBooks, downloadedBooks, syncedAt: new Date().toISOString() };
}
