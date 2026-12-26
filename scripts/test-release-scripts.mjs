import test from 'node:test';
import assert from 'node:assert/strict';
import { computeVersionCode } from './set-release-version.mjs';
import { extractChangelogSection } from './extract-changelog.mjs';
import {
  patchAppBuildGradle,
  patchGradleProperties,
} from './configure-android-abi-splits.mjs';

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

test('patchGradleProperties restricts reactNativeArchitectures to mobile ARM ABIs', () => {
  const input = 'org.gradle.jvmargs=-Xmx2048m\nreactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64\n';
  const out = patchGradleProperties(input);
  assert.ok(out.includes('reactNativeArchitectures=arm64-v8a,armeabi-v7a'));
  assert.ok(!out.includes('x86'));
});

test('patchAppBuildGradle injects ABI splits cleanly when absent', () => {
  const gradle = 'apply plugin: "com.android.application"\n\nandroid {\n    compileSdk 35\n}\n';
  const out = patchAppBuildGradle(gradle);
  assert.ok(out.includes('splits {'));
  assert.ok(out.includes('include "arm64-v8a", "armeabi-v7a"'));
  assert.ok(out.includes('universalApk false'));
});
