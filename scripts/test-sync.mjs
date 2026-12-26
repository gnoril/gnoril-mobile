import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { base64ToBytes, bytesToBase64, sha256Bytes } from '../src/services/sha256.ts';

test('sha256Bytes matches Node crypto.createHash("sha256") across empty, ASCII, UTF-8, and multi-block data', () => {
  const cases = [
    new Uint8Array(0),
    new TextEncoder().encode('abc'),
    new TextEncoder().encode('Gnoril local Wi-Fi sync — Café & 📚'),
    new Uint8Array(Array.from({ length: 4096 }, (_, i) => (i * 31) & 0xff)),
  ];

  for (const data of cases) {
    const expected = crypto.createHash('sha256').update(data).digest('hex');
    const actual = sha256Bytes(data);
    assert.equal(actual, expected);
  }
});

test('base64ToBytes and bytesToBase64 round-trip arbitrary binary data', () => {
  const raw = new Uint8Array(Array.from({ length: 257 }, (_, i) => i & 0xff));
  const encoded = bytesToBase64(raw);
  const decoded = base64ToBytes(encoded);
  assert.deepEqual(Array.from(decoded), Array.from(raw));
});
