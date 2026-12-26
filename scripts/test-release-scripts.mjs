import test from 'node:test';
import assert from 'node:assert/strict';
import { computeVersionCode } from './set-release-version.mjs';
import { extractChangelogSection } from './extract-changelog.mjs';

test('computeVersionCode maps semver to monotonic Android versionCode', () => {
  assert.equal(computeVersionCode('0.1.0'), 100);
  assert.equal(computeVersionCode('0.2.5'), 205);
  assert.equal(computeVersionCode('1.4.2'), 10402);
});

test('extractChangelogSection extracts matching version notes without leaking later sections', () => {
  const md = `# Changelog

## [0.2.0] - 2026-12-30

### Added
- **Vector Search**: on-device ONNX embeddings (#12) — @ahmddv

## [0.1.0] - 2026-12-25

### Added
- Initial mobile MVP (#2) — @ahmddv
`;

  const section = extractChangelogSection(md, 'v0.2.0');
  assert.ok(section.includes('Vector Search'));
  assert.ok(!section.includes('Initial mobile MVP'));
  assert.equal(extractChangelogSection(md, 'v9.9.9'), '');
});
