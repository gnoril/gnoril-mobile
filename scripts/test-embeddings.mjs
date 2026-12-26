import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WordPieceTokenizer,
  bytesToFloat32,
  cosineSimilarity,
  float32ToBytes,
  meanPoolAndNormalize,
  reciprocalRankFusion,
} from '../src/services/wordpiece.ts';

const MINI_VOCAB = [
  '[PAD]',
  '[UNK]',
  '[CLS]',
  '[SEP]',
  'the',
  'inner',
  'citadel',
  'play',
  '##ing',
  'cafe',
  ',',
  '.',
].join('\n');

test('WordPieceTokenizer tokenizes lowercase, accents, punctuation, and ## subwords', () => {
  const tok = new WordPieceTokenizer(MINI_VOCAB);
  const out = tok.encode('The Café, playing.');

  assert.equal(out.length, 8); // [CLS] the cafe , play ##ing . [SEP]
  assert.deepEqual(
    Array.from(out.inputIds, (n) => Number(n)),
    [2, 4, 9, 10, 7, 8, 11, 3]
  );
  assert.deepEqual(
    Array.from(out.attentionMask, (n) => Number(n)),
    [1, 1, 1, 1, 1, 1, 1, 1]
  );
});

test('WordPieceTokenizer respects maxLength truncation with [SEP]', () => {
  const tok = new WordPieceTokenizer(MINI_VOCAB);
  const out = tok.encode('the inner citadel playing', 4);
  assert.equal(out.length, 4);
  assert.equal(Number(out.inputIds[0]), 2); // [CLS]
  assert.equal(Number(out.inputIds[3]), 3); // [SEP]
});

test('meanPoolAndNormalize ignores padded tokens and returns a unit vector', () => {
  // 3 tokens, hiddenSize=2; token 2 is padded (mask=0)
  const hidden = new Float32Array([3, 0, 0, 4, 999, 999]);
  const mask = new BigInt64Array([1n, 1n, 0n]);
  const pooled = meanPoolAndNormalize(hidden, mask, 2);

  // Mean of [3,0] and [0,4] is [1.5, 2.0] -> L2 norm 2.5 -> [0.6, 0.8]
  assert.ok(Math.abs(pooled[0] - 0.6) < 1e-5);
  assert.ok(Math.abs(pooled[1] - 0.8) < 1e-5);
});

test('float32ToBytes / bytesToFloat32 round-trip and cosineSimilarity', () => {
  const a = new Float32Array([0.6, 0.8, 0]);
  const b = new Float32Array([0.6, 0.8, 0]);
  const c = new Float32Array([-0.8, 0.6, 0]);

  const roundTrip = bytesToFloat32(float32ToBytes(a));
  assert.ok(roundTrip);
  assert.ok(Math.abs(cosineSimilarity(roundTrip, b) - 1) < 1e-5);
  assert.ok(Math.abs(cosineSimilarity(roundTrip, c)) < 1e-5);
});

test('reciprocalRankFusion prioritizes items appearing in both semantic and lexical lists', () => {
  const semantic = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const lexical = [{ id: 'd' }, { id: 'b' }, { id: 'e' }];

  const fused = reciprocalRankFusion([semantic, lexical], (x) => x.id);
  assert.equal(fused[0].item.id, 'b');
});
