import JSZip from 'jszip';
import type { BookChunk, TocEntry } from '../types';

export interface ParsedEpubChapter {
  index: number;
  title: string;
  href: string;
  html: string;
  plainText: string;
}

export interface ParsedEpubBook {
  title: string;
  author: string;
  coverBase64: string | null;
  coverExt: string;
  toc: TocEntry[];
  chapters: ParsedEpubChapter[];
  chunks: Omit<BookChunk, 'book_id'>[];
  totalWords: number;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripHtmlToText(html: string): string {
  const withoutHead = html
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const withBreaks = withoutHead
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|blockquote|br|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeXmlEntities(withBreaks)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function extractBodyHtml(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
  const match = cleaned.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return (match ? match[1] : cleaned).trim();
}

function resolveRelativePath(baseDir: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split('#')[0] || '');
  if (!baseDir) return cleanHref.replace(/^\/+/, '');
  const parts = `${baseDir}/${cleanHref}`.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function chunkText(text: string, maxChars = 1200, overlap = 120): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxChars) return [trimmed];

  const paragraphs = trimmed.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let buf = '';

  for (const para of paragraphs) {
    if (buf && buf.length + para.length + 2 > maxChars) {
      chunks.push(buf.trim());
      const tail = buf.slice(-overlap).trim();
      buf = tail ? `${tail}\n\n${para}` : para;
    } else {
      buf = buf ? `${buf}\n\n${para}` : para;
    }

    while (buf.length > maxChars * 1.4) {
      chunks.push(buf.slice(0, maxChars).trim());
      buf = buf.slice(maxChars - overlap).trim();
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

/**
 * Pure-JS EPUB parser powered by JSZip.
 * Runs 100% locally on iOS & Android without native XML/DOM dependencies.
 */
export async function parseEpubFromBase64(
  base64: string,
  fallbackTitle: string
): Promise<ParsedEpubBook> {
  const zip = await JSZip.loadAsync(base64, { base64: true });

  // 1. Locate OPF package path from META-INF/container.xml
  let opfPath = '';
  const containerFile = zip.file('META-INF/container.xml');
  if (containerFile) {
    const containerXml = await containerFile.async('string');
    const rootMatch = containerXml.match(/full-path\s*=\s*["']([^"']+)["']/i);
    if (rootMatch) opfPath = rootMatch[1];
  }
  if (!opfPath) {
    const anyOpf = Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.opf'));
    if (anyOpf) opfPath = anyOpf;
  }
  if (!opfPath || !zip.file(opfPath)) {
    throw new Error('Invalid EPUB: could not find OPF manifest.');
  }

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const opfXml = await zip.file(opfPath)!.async('string');

  // 2. Extract Title & Author
  const titleMatch = opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i);
  const authorMatch = opfXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i);
  const title = titleMatch ? decodeXmlEntities(stripHtmlToText(titleMatch[1])) : fallbackTitle;
  const author = authorMatch ? decodeXmlEntities(stripHtmlToText(authorMatch[1])) : 'Unknown Author';

  // 3. Parse manifest items
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  const itemRe = /<item\b[^>]*>/gi;
  let itemMatch: RegExpExecArray | null;
  while ((itemMatch = itemRe.exec(opfXml)) !== null) {
    const attrs = parseAttributes(itemMatch[0]);
    if (attrs.id && attrs.href) {
      manifest.set(attrs.id, {
        href: attrs.href,
        mediaType: attrs['media-type'] || '',
        properties: attrs.properties || '',
      });
    }
  }

  // 4. Extract cover image (EPUB 3 properties="cover-image" or EPUB 2 <meta name="cover" content="id">)
  let coverItemId = '';
  for (const [id, entry] of manifest.entries()) {
    if (entry.properties.includes('cover-image')) {
      coverItemId = id;
      break;
    }
  }
  if (!coverItemId) {
    const coverMetaRe = /<meta\b[^>]*name\s*=\s*["']cover["'][^>]*>/i;
    const coverMetaMatch = opfXml.match(coverMetaRe);
    if (coverMetaMatch) {
      coverItemId = parseAttributes(coverMetaMatch[0]).content || '';
    }
  }
  if (!coverItemId) {
    for (const [id, entry] of manifest.entries()) {
      if (entry.mediaType.startsWith('image/') && (id.toLowerCase().includes('cover') || entry.href.toLowerCase().includes('cover'))) {
        coverItemId = id;
        break;
      }
    }
  }

  let coverBase64: string | null = null;
  let coverExt = 'jpg';
  if (coverItemId && manifest.has(coverItemId)) {
    const coverEntry = manifest.get(coverItemId)!;
    const coverPath = resolveRelativePath(opfDir, coverEntry.href);
    const coverFile = zip.file(coverPath) || zip.file(decodeURIComponent(coverPath));
    if (coverFile) {
      coverBase64 = await coverFile.async('base64');
      if (coverEntry.mediaType.includes('png')) coverExt = 'png';
      else if (coverEntry.mediaType.includes('webp')) coverExt = 'webp';
    }
  }
  if (!coverBase64) {
    const fallbackName = Object.keys(zip.files).find(
      (name) => !zip.files[name].dir && /cover\.(jpe?g|png|webp)$/i.test(name)
    );
    if (fallbackName) {
      coverBase64 = await zip.files[fallbackName].async('base64');
      if (/\.png$/i.test(fallbackName)) coverExt = 'png';
      else if (/\.webp$/i.test(fallbackName)) coverExt = 'webp';
    }
  }
  if (!coverBase64) {
    const firstImage = Array.from(manifest.values()).find(
      (m) => m.mediaType.startsWith('image/') && !m.mediaType.includes('svg')
    );
    if (firstImage) {
      const imgPath = resolveRelativePath(opfDir, firstImage.href);
      const imgFile = zip.file(imgPath) || zip.file(decodeURIComponent(imgPath));
      if (imgFile) {
        coverBase64 = await imgFile.async('base64');
        if (firstImage.mediaType.includes('png')) coverExt = 'png';
        else if (firstImage.mediaType.includes('webp')) coverExt = 'webp';
      }
    }
  }

  // 5. Parse NCX / Nav TOC labels keyed by resolved file path
  const labelByPath = new Map<string, string>();
  const ncxItem = Array.from(manifest.values()).find(
    (m) => m.mediaType.includes('dtbncx') || m.href.toLowerCase().endsWith('.ncx')
  );
  if (ncxItem) {
    const ncxPath = resolveRelativePath(opfDir, ncxItem.href);
    const ncxDir = ncxPath.includes('/') ? ncxPath.slice(0, ncxPath.lastIndexOf('/')) : '';
    const ncxFile = zip.file(ncxPath);
    if (ncxFile) {
      const ncxXml = await ncxFile.async('string');
      const navPointRe = /<navPoint\b[\s\S]*?<navLabel>[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content\b[^>]*src\s*=\s*["']([^"']+)["'][^>]*\/?>/gi;
      let np: RegExpExecArray | null;
      while ((np = navPointRe.exec(ncxXml)) !== null) {
        const label = decodeXmlEntities(stripHtmlToText(np[1]));
        const resolved = resolveRelativePath(ncxDir, np[2]);
        if (label && resolved && !labelByPath.has(resolved)) {
          labelByPath.set(resolved, label);
        }
      }
    }
  }

  // Also check EPUB 3 nav document
  const navItem = Array.from(manifest.values()).find((m) => m.properties.includes('nav'));
  if (navItem) {
    const navPath = resolveRelativePath(opfDir, navItem.href);
    const navDir = navPath.includes('/') ? navPath.slice(0, navPath.lastIndexOf('/')) : '';
    const navFile = zip.file(navPath);
    if (navFile) {
      const navHtml = await navFile.async('string');
      const linkRe = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let lm: RegExpExecArray | null;
      while ((lm = linkRe.exec(navHtml)) !== null) {
        const resolved = resolveRelativePath(navDir, lm[1]);
        const label = decodeXmlEntities(stripHtmlToText(lm[2]));
        if (label && resolved && !labelByPath.has(resolved)) {
          labelByPath.set(resolved, label);
        }
      }
    }
  }

  // 6. Walk spine items in reading order
  const spineIds: string[] = [];
  const itemrefRe = /<itemref\b[^>]*>/gi;
  let ir: RegExpExecArray | null;
  while ((ir = itemrefRe.exec(opfXml)) !== null) {
    const attrs = parseAttributes(ir[0]);
    if (attrs.idref) spineIds.push(attrs.idref);
  }

  const chapters: ParsedEpubChapter[] = [];
  const toc: TocEntry[] = [];
  const chunks: Omit<BookChunk, 'book_id'>[] = [];
  let nextChunkId = 0;
  let totalWords = 0;

  for (const idref of spineIds) {
    const entry = manifest.get(idref);
    if (!entry) continue;
    const resolvedPath = resolveRelativePath(opfDir, entry.href);
    const file = zip.file(resolvedPath);
    if (!file) continue;

    const rawHtml = await file.async('string');
    const plainText = stripHtmlToText(rawHtml);
    if (plainText.length < 25) continue; // skip empty cover/blank divider files

    const bodyHtml = extractBodyHtml(rawHtml);
    const headingMatch = bodyHtml.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
    const inferredHeading = headingMatch ? decodeXmlEntities(stripHtmlToText(headingMatch[1])).slice(0, 80) : '';
    const chapterIndex = chapters.length;
    const chapterTitle =
      labelByPath.get(resolvedPath) || inferredHeading || `Section ${chapterIndex + 1}`;

    chapters.push({
      index: chapterIndex,
      title: chapterTitle,
      href: resolvedPath,
      html: bodyHtml,
      plainText,
    });

    const words = plainText.split(/\s+/).filter(Boolean).length;
    totalWords += words;

    const chapterChunks = chunkText(plainText);
    const chunkStart = nextChunkId;
    for (const cText of chapterChunks) {
      chunks.push({
        chunk_id: nextChunkId++,
        chapter_index: chapterIndex,
        chapter_name: chapterTitle,
        text: cText,
      });
    }
    const chunkEnd = Math.max(chunkStart, nextChunkId - 1);

    toc.push({
      index: chapterIndex,
      title: chapterTitle,
      href: resolvedPath,
      chunkStart,
      chunkEnd,
    });
  }

  return {
    title: title || fallbackTitle,
    author: author || 'Unknown Author',
    coverBase64,
    coverExt,
    toc,
    chapters,
    chunks,
    totalWords,
  };
}

/**
 * Loads a single chapter's HTML on demand from a saved local EPUB file (base64).
 */
function guessImageMime(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/jpeg';
}

function resolveZipPath(baseHref: string, relative: string): string {
  const cleanRel = relative.split('#')[0].split('?')[0];
  const baseParts = baseHref.split('/').slice(0, -1);
  for (const part of cleanRel.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') baseParts.pop();
    else baseParts.push(part);
  }
  return baseParts.join('/');
}

export async function loadEpubChapterHtml(base64: string, href: string): Promise<string> {
  const zip = await JSZip.loadAsync(base64, { base64: true });
  const file = zip.file(href);
  if (!file) return '<p>Unable to load chapter content.</p>';
  const rawHtml = await file.async('string');
  let body = extractBodyHtml(rawHtml);

  const imgRegex = /(src|xlink:href)\s*=\s*(["'])([^"']+)\2/gi;
  const matches = [...body.matchAll(imgRegex)];
  const cache = new Map<string, string>();

  for (const match of matches) {
    const rawTarget = match[3].trim();
    if (/^(https?:|data:|blob:|mailto:|#)/i.test(rawTarget)) continue;
    const resolved = resolveZipPath(href, decodeURIComponent(rawTarget));
    if (cache.has(resolved)) continue;
    const entry = zip.file(resolved);
    if (!entry) continue;
    const mime = guessImageMime(resolved);
    if (/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(resolved)) {
      const b64 = await entry.async('base64');
      cache.set(resolved, `data:${mime};base64,${b64}`);
    }
  }

  if (cache.size > 0) {
    body = body.replace(imgRegex, (full, attr, quote, rawTarget) => {
      const trimmed = String(rawTarget).trim();
      if (/^(https?:|data:|blob:|mailto:|#)/i.test(trimmed)) return full;
      try {
        const resolved = resolveZipPath(href, decodeURIComponent(trimmed));
        const dataUri = cache.get(resolved);
        return dataUri ? `${attr}=${quote}${dataUri}${quote}` : full;
      } catch {
        return full;
      }
    });
  }

  return body;
}
