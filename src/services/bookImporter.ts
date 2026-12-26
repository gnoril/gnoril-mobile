import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { createId, insertBookWithChunks } from '../db/database';
import { indexPendingLibraryVectors } from './embeddings';
import { parseEpubFromBase64 } from './epubParser';
import type { Book, BookChunk, TocEntry } from '../types';

const webEpubStore = new Map<string, string>();

async function readWebBlobAsBase64(uri: string, webFile?: Blob): Promise<string> {
  const blob = webFile || (await (await fetch(uri)).blob());
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read file in browser.'));
    reader.readAsDataURL(blob);
  });
}

function ensureDir(subDir: string): Directory {
  const dir = new Directory(Paths.document, subDir);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function stripExtensionAndPrefix(name: string): string {
  return name
    .replace(/\.(epub|pdf)$/i, '')
    .replace(/^\d{10,}[_-]+/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

export async function pickAndImportBook(): Promise<Book | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: ['application/epub+zip', 'application/pdf', '*/*'],
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (picked.canceled || !picked.assets || picked.assets.length === 0) {
    return null;
  }

  const asset = picked.assets[0];
  const fileName = asset.name || 'Untitled.epub';
  const lowerName = fileName.toLowerCase();
  const isPdf = lowerName.endsWith('.pdf') || asset.mimeType === 'application/pdf';
  const isEpub = lowerName.endsWith('.epub') || asset.mimeType === 'application/epub+zip';

  if (!isPdf && !isEpub) {
    throw new Error('Please choose an .epub or .pdf file.');
  }

  const bookId = createId();
  const fallbackTitle = stripExtensionAndPrefix(fileName) || 'Untitled Book';

  if (Platform.OS === 'web') {
    if (isEpub) {
      const base64 = await readWebBlobAsBase64(asset.uri, (asset as any).file);
      const parsed = await parseEpubFromBase64(base64, fallbackTitle);
      const webUri = `web-epub://${bookId}`;
      webEpubStore.set(webUri, base64);
      const coverUri = parsed.coverBase64
        ? `data:image/${parsed.coverExt};base64,${parsed.coverBase64}`
        : '';
      const firstSnippet = parsed.chunks[0]?.text.slice(0, 420) || '';
      return insertBookWithChunks(
        {
          id: bookId,
          title: parsed.title,
          author: parsed.author,
          file_type: 'epub',
          file_uri: webUri,
          cover_uri: coverUri,
          toc_json: JSON.stringify(parsed.toc),
          total_chapters: parsed.chapters.length,
          total_words: parsed.totalWords,
          progress_percent: 0,
          current_chapter_index: 0,
          current_scroll_ratio: 0,
          last_snippet: firstSnippet,
        },
        parsed.chunks
      );
    }

    const placeholderToc: TocEntry[] = [
      { index: 0, title: 'Document', href: '', chunkStart: 0, chunkEnd: 0 },
    ];
    return insertBookWithChunks(
      {
        id: bookId,
        title: fallbackTitle,
        author: 'PDF Document',
        file_type: 'pdf',
        file_uri: asset.uri,
        cover_uri: '',
        toc_json: JSON.stringify(placeholderToc),
        total_chapters: 1,
        total_words: 0,
        progress_percent: 0,
        current_chapter_index: 0,
        current_scroll_ratio: 0,
        last_snippet: '',
      },
      [
        {
          chunk_id: 0,
          chapter_index: 0,
          chapter_name: 'Document',
          text: `PDF Document: ${fallbackTitle}.`,
        },
      ]
    );
  }

  const booksDir = ensureDir('books');
  const ext = isPdf ? 'pdf' : 'epub';
  const destFile = new File(booksDir, `${bookId}.${ext}`);
  await LegacyFileSystem.copyAsync({ from: asset.uri, to: destFile.uri });

  if (isEpub) {
    const base64 = await LegacyFileSystem.readAsStringAsync(destFile.uri, {
      encoding: LegacyFileSystem.EncodingType.Base64,
    });
    const parsed = await parseEpubFromBase64(base64, fallbackTitle);

    let coverUri = '';
    if (parsed.coverBase64) {
      const coversDir = ensureDir('covers');
      const coverFile = new File(coversDir, `${bookId}.${parsed.coverExt}`);
      coverFile.write(parsed.coverBase64, { encoding: 'base64' });
      coverUri = coverFile.uri;
    }

    const firstSnippet = parsed.chunks[0]?.text.slice(0, 420) || '';
    const saved = insertBookWithChunks(
      {
        id: bookId,
        title: parsed.title,
        author: parsed.author,
        file_type: 'epub',
        file_uri: destFile.uri,
        cover_uri: coverUri,
        toc_json: JSON.stringify(parsed.toc),
        total_chapters: parsed.chapters.length,
        total_words: parsed.totalWords,
        progress_percent: 0,
        current_chapter_index: 0,
        current_scroll_ratio: 0,
        last_snippet: firstSnippet,
      },
      parsed.chunks
    );
    // Fire-and-forget on-device vector indexing when ONNX model is ready
    void indexPendingLibraryVectors(saved.id).catch(() => {});
    return saved;
  }

  // PDF import: store locally for native/WebView viewing
  const placeholderToc: TocEntry[] = [
    { index: 0, title: 'Document', href: '', chunkStart: 0, chunkEnd: 0 },
  ];
  const placeholderChunks: Omit<BookChunk, 'book_id'>[] = [
    {
      chunk_id: 0,
      chapter_index: 0,
      chapter_name: 'Document',
      text: `PDF Document: ${fallbackTitle}. Open the PDF to read on device.`,
    },
  ];
  return insertBookWithChunks(
    {
      id: bookId,
      title: fallbackTitle,
      author: 'PDF Document',
      file_type: 'pdf',
      file_uri: destFile.uri,
      cover_uri: '',
      toc_json: JSON.stringify(placeholderToc),
      total_chapters: 1,
      total_words: 0,
      progress_percent: 0,
      current_chapter_index: 0,
      current_scroll_ratio: 0,
      last_snippet: '',
    },
    placeholderChunks
  );
}

export async function readBookBase64(fileUri: string): Promise<string> {
  if (Platform.OS === 'web') {
    const cached = webEpubStore.get(fileUri);
    if (!cached) {
      throw new Error('Re-import this EPUB on web preview to load its chapter HTML.');
    }
    return cached;
  }
  const file = new File(fileUri);
  return file.base64();
}

export function removeBookFiles(fileUri?: string, coverUri?: string): void {
  if (Platform.OS === 'web') {
    if (fileUri) webEpubStore.delete(fileUri);
    return;
  }
  for (const uri of [fileUri, coverUri]) {
    if (!uri) continue;
    try {
      const f = new File(uri);
      if (f.exists) f.delete();
    } catch {
      // ignore cleanup failures
    }
  }
}

/**
 * Seeds a crisp public-domain sample book (Meditations — Marcus Aurelius excerpt)
 * so new mobile installs can immediately try reading, highlights, lookup, and AI chat.
 */
export function importSampleBook(): Book {
  const bookId = createId();
  const chapters = [
    {
      title: 'Book II — On Morning Resolve',
      text: `Begin the morning by saying to thyself, I shall meet with the busybody, the ungrateful, arrogant, deceitful, envious, unsocial. All these things happen to them by reason of their ignorance of what is good and evil.

But I who have seen the nature of the good that it is beautiful, and of the bad that it is ugly, and the nature of him who does wrong, that it is akin to me—not only of the same blood or seed, but that it participates in the same intelligence and the same portion of the divinity—I can neither be injured by any of them, for no one can fix on me what is ugly, nor can I be angry with my kinsman, nor hate him.

Remember how long thou hast been putting off these things, and how often thou hast received an opportunity from the gods, and yet dost not use it. Thou must now at last perceive of what universe thou art a part, and of what administrator of the universe thy existence is an efflux, and that a limit of time is fixed for thee, which if thou dost not use for clearing away the clouds from thy mind, it will go and thou wilt go, and it will never return.`,
    },
    {
      title: 'Book IV — The Inner Citadel',
      text: `Men seek retreats for themselves, houses in the country, sea-shores, and mountains; and thou too art wont to desire such things very much. But this is altogether a mark of the most common sort of men, for it is in thy power whenever thou shalt choose to retire into thyself.

For nowhere either with more quiet or more freedom from trouble does a man retire than into his own soul, particularly when he has within him such thoughts that by looking into them he is immediately in perfect tranquility.

You have power over your mind—not outside events. Realize this, and you will find strength. Look within. Within is the fountain of good, and it will ever bubble up, if thou wilt ever dig.

The impediment to action advances action. What stands in the way becomes the way.`,
    },
    {
      title: 'Book VIII — Focus on What Matters',
      text: `If thou art pained by any external thing, it is not this thing that disturbs thee, but thy own judgment about it. And it is in thy power to wipe out this judgment now.

Take away the opinion, and then there is taken away the complaint, "I have been harmed." Take away the complaint, "I have been harmed," and the harm is taken away.

Perfection of character is this: to live each day as if it were thy last, without frenzy, without sloth, without pretence.`,
    },
  ];

  const toc: TocEntry[] = [];
  const chunks: Omit<BookChunk, 'book_id'>[] = [];
  let cid = 0;
  let totalWords = 0;

  chapters.forEach((ch, idx) => {
    const start = cid;
    totalWords += ch.text.split(/\s+/).filter(Boolean).length;
    chunks.push({
      chunk_id: cid++,
      chapter_index: idx,
      chapter_name: ch.title,
      text: ch.text,
    });
    toc.push({
      index: idx,
      title: ch.title,
      href: `sample://${idx}`,
      chunkStart: start,
      chunkEnd: cid - 1,
    });
  });

  return insertBookWithChunks(
    {
      id: bookId,
      title: 'Meditations (Selected)',
      author: 'Marcus Aurelius',
      file_type: 'epub',
      file_uri: 'sample://meditations',
      cover_uri: '',
      toc_json: JSON.stringify(toc),
      total_chapters: chapters.length,
      total_words: totalWords,
      progress_percent: 0,
      current_chapter_index: 0,
      current_scroll_ratio: 0,
      last_snippet: chapters[0].text.slice(0, 320),
    },
    chunks
  );
}
