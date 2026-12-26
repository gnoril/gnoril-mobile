import fs from 'node:fs';
import path from 'node:path';

export function extractChangelogSection(markdown, versionOrTag) {
  const cleanVersion = String(versionOrTag || '').trim().replace(/^v/i, '');
  if (!cleanVersion || !markdown) return '';

  const lines = markdown.split(/\r?\n/);
  const headingRe = new RegExp(`^##\\s+\\[?v?${cleanVersion.replace(/\./g, '\\.')}\\]?(?:\\s|$)`);

  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (headingRe.test(lines[i])) {
      start = i + 1;
      break;
    }
  }
  if (start === -1) return '';

  const body = [];
  for (let i = start; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) break;
    body.push(lines[i]);
  }
  return body.join('\n').trim();
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isMain) {
  const tag = process.argv[2] || '';
  const changelogPath = path.resolve('CHANGELOG.md');
  if (fs.existsSync(changelogPath)) {
    const md = fs.readFileSync(changelogPath, 'utf8');
    const section = extractChangelogSection(md, tag);
    if (section) {
      process.stdout.write(`${section}\n`);
    }
  }
}
