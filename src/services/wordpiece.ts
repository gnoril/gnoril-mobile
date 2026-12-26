/**
 * Pure-JS BERT WordPiece tokenizer + vector math utilities.
 * Zero React Native / Node native dependencies so it works identically in
 * ONNX Runtime mobile inference and Node unit tests.
 */

export interface TokenizedInput {
  inputIds: BigInt64Array;
  attentionMask: BigInt64Array;
  tokenTypeIds: BigInt64Array;
  length: number;
}

export class WordPieceTokenizer {
  private vocab: Map<string, number>;
  private clsId: number;
  private sepId: number;
  private unkId: number;
  private padId: number;

  constructor(vocabText: string) {
    this.vocab = new Map();
    const lines = vocabText.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const tok = lines[i];
      if (tok !== '') {
        this.vocab.set(tok, i);
      }
    }
    this.padId = this.vocab.get('[PAD]') ?? 0;
    this.unkId = this.vocab.get('[UNK]') ?? 100;
    this.clsId = this.vocab.get('[CLS]') ?? 101;
    this.sepId = this.vocab.get('[SEP]') ?? 102;
  }

  get vocabSize(): number {
    return this.vocab.size;
  }

  private basicTokenize(text: string): string[] {
    // Lowercase and strip combining accent marks (matching BertTokenizer do_lower_case=true)
    const normalized = text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    // Separate CJK characters and ASCII/Unicode punctuation
    const spaced = normalized.replace(
      /([\u4e00-\u9fff\u3400-\u4dbf]|[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~“”‘’—–…])/g,
      ' $1 '
    );

    return spaced.trim().split(/\s+/).filter(Boolean);
  }

  private wordPieceTokenize(word: string, maxWordChars = 100): number[] {
    if (word.length > maxWordChars) {
      return [this.unkId];
    }

    const subIds: number[] = [];
    let start = 0;
    while (start < word.length) {
      let end = word.length;
      let curId: number | undefined;

      while (start < end) {
        let sub = word.slice(start, end);
        if (start > 0) sub = `##${sub}`;
        const id = this.vocab.get(sub);
        if (id !== undefined) {
          curId = id;
          break;
        }
        end -= 1;
      }

      if (curId === undefined) {
        return [this.unkId];
      }
      subIds.push(curId);
      start = end;
    }

    return subIds;
  }

  encode(text: string, maxLength = 512): TokenizedInput {
    const cap = Math.max(4, maxLength);
    const ids: number[] = [this.clsId];

    for (const word of this.basicTokenize(text)) {
      const pieces = this.wordPieceTokenize(word);
      for (const pid of pieces) {
        if (ids.length >= cap - 1) break;
        ids.push(pid);
      }
      if (ids.length >= cap - 1) break;
    }
    ids.push(this.sepId);

    const len = ids.length;
    const inputIds = new BigInt64Array(len);
    const attentionMask = new BigInt64Array(len);
    const tokenTypeIds = new BigInt64Array(len);

    for (let i = 0; i < len; i++) {
      inputIds[i] = BigInt(ids[i]);
      attentionMask[i] = ids[i] === this.padId ? 0n : 1n;
      tokenTypeIds[i] = 0n;
    }

    return { inputIds, attentionMask, tokenTypeIds, length: len };
  }
}

/**
 * Mean-pools token hidden states [seqLen, hiddenSize] masked by attentionMask
 * and applies L2 normalization to match SentenceTransformers / Jina v2.
 */
export function meanPoolAndNormalize(
  tokenEmbeddings: Float32Array,
  attentionMask: BigInt64Array,
  hiddenSize: number
): Float32Array {
  const seqLen = attentionMask.length;
  const out = new Float32Array(hiddenSize);
  let activeTokens = 0;

  for (let t = 0; t < seqLen; t++) {
    if (attentionMask[t] === 0n) continue;
    activeTokens += 1;
    const base = t * hiddenSize;
    for (let d = 0; d < hiddenSize; d++) {
      out[d] += tokenEmbeddings[base + d];
    }
  }

  if (activeTokens > 0) {
    for (let d = 0; d < hiddenSize; d++) {
      out[d] /= activeTokens;
    }
  }

  let normSq = 0;
  for (let d = 0; d < hiddenSize; d++) {
    normSq += out[d] * out[d];
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-12) {
    for (let d = 0; d < hiddenSize; d++) {
      out[d] /= norm;
    }
  }

  return out;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

export function float32ToBytes(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength).slice();
}

export function bytesToFloat32(bytes: Uint8Array | ArrayBuffer | null | undefined): Float32Array | null {
  if (!bytes) return null;
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.byteLength < 4 || u8.byteLength % 4 !== 0) return null;
  const copy = u8.slice();
  return new Float32Array(copy.buffer, copy.byteOffset, copy.byteLength / 4);
}

/**
 * Reciprocal Rank Fusion (RRF) combining ranked candidate lists (e.g., vector + BM25).
 */
export function reciprocalRankFusion<T>(
  lists: T[][],
  keyOf: (item: T) => string,
  k = 60
): { item: T; score: number }[] {
  const scores = new Map<string, { item: T; score: number }>();

  for (const list of lists) {
    for (let rank = 0; rank < list.length; rank++) {
      const item = list[rank];
      const key = keyOf(item);
      const contrib = 1 / (k + rank + 1);
      const existing = scores.get(key);
      if (existing) {
        existing.score += contrib;
      } else {
        scores.set(key, { item, score: contrib });
      }
    }
  }

  return Array.from(scores.values()).sort((a, b) => b.score - a.score);
}
