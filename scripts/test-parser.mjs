import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  loadEpubChapterHtml,
  parseEpubFromBase64,
} from '../src/services/epubParser.ts';
import { cleanLookupTerm } from '../src/services/lookup.ts';

async function buildSampleEpubBase64() {
  const zip = new JSZip();

  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Test Treatise &amp; Notes</dc:title>
    <dc:creator>Ada Example</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`
  );

  zip.file(
    'OEBPS/nav.xhtml',
    `<!DOCTYPE html>
<html><body><nav epub:type="toc"><ol>
  <li><a href="text/ch1.xhtml">Chapter One: Beginnings</a></li>
  <li><a href="text/ch2.xhtml">Chapter Two: Craft</a></li>
</ol></nav></body></html>`
  );

  zip.file('OEBPS/images/cover.png', 'fake-png-bytes');

  zip.file(
    'OEBPS/text/ch1.xhtml',
    `<html><head><title>Ch 1</title><style>p{color:red}</style></head>
<body>
  <h1>Chapter One: Beginnings</h1>
  <p>Reading locally gives you calm ownership over your library and every highlight you save.</p>
  <script>alert('strip me')</script>
</body></html>`
  );

  zip.file(
    'OEBPS/text/ch2.xhtml',
    `<html><body>
  <h1>Chapter Two: Craft</h1>
  <p>Every citation should resolve directly back to the exact chapter and passage in the source text.</p>
</body></html>`
  );

  return zip.generateAsync({ type: 'base64' });
}

test('parseEpubFromBase64 extracts metadata, cover, TOC, chapters, and chunks', async () => {
  const b64 = await buildSampleEpubBase64();
  const parsed = await parseEpubFromBase64(b64, 'Fallback');

  assert.equal(parsed.title, 'Test Treatise & Notes');
  assert.equal(parsed.author, 'Ada Example');
  assert.equal(parsed.coverExt, 'png');
  assert.ok(parsed.coverBase64 && parsed.coverBase64.length > 0);
  assert.equal(parsed.chapters.length, 2);
  assert.equal(parsed.toc.length, 2);
  assert.equal(parsed.toc[0].title, 'Chapter One: Beginnings');
  assert.equal(parsed.toc[1].title, 'Chapter Two: Craft');
  assert.ok(parsed.chunks.length >= 2);
  assert.ok(parsed.totalWords >= 20);
  assert.ok(!parsed.chapters[0].html.includes('<script'));
  assert.ok(!parsed.chapters[0].plainText.includes('alert'));
});

test('loadEpubChapterHtml loads individual chapter HTML cleanly', async () => {
  const b64 = await buildSampleEpubBase64();
  const parsed = await parseEpubFromBase64(b64, 'Fallback');
  const html = await loadEpubChapterHtml(b64, parsed.toc[1].href);

  assert.ok(html.includes('exact chapter and passage'));
});

test('cleanLookupTerm trims punctuation and whitespace cleanly', () => {
  assert.equal(cleanLookupTerm('  “ephemeral,”  '), 'ephemeral');
  assert.equal(cleanLookupTerm('Marcus   Aurelius.'), 'Marcus Aurelius');
  assert.equal(cleanLookupTerm('...'), '');
});
