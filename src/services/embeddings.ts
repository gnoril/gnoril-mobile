import { NativeModules, Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import type { InferenceSession, Tensor } from 'onnxruntime-react-native';
import { getUnembeddedChunks, saveChunkEmbeddings } from '../db/database';
import { WordPieceTokenizer, meanPoolAndNormalize } from './wordpiece';

export const EMBEDDING_MODEL_ID = 'Xenova/jina-embeddings-v2-small-en';
export const EMBEDDING_DIM = 512;

const MODEL_SUBDIR = 'models/jina-embeddings-v2-small-en';
const MODEL_FILENAME = 'model_quantized.onnx';
const VOCAB_FILENAME = 'vocab.txt';

const MODEL_URL = `https://huggingface.co/${EMBEDDING_MODEL_ID}/resolve/main/onnx/${MODEL_FILENAME}`;
const VOCAB_URL = `https://huggingface.co/${EMBEDDING_MODEL_ID}/resolve/main/${VOCAB_FILENAME}`;

export interface EmbeddingModelStatus {
  modelDownloaded: boolean;
  modelSizeMb: number;
  modelId: string;
}

let ortModuleCache: typeof import('onnxruntime-react-native') | null = null;
let sessionPromise: Promise<InferenceSession> | null = null;
let tokenizerCache: WordPieceTokenizer | null = null;

function loadOrt(): typeof import('onnxruntime-react-native') | null {
  if (Platform.OS === 'web' || !NativeModules?.Onnxruntime) return null;
  if (!ortModuleCache) {
    // Lazy require avoids crashing at startup if native module is unavailable
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ortModuleCache = require('onnxruntime-react-native');
  }
  return ortModuleCache;
}

function getModelFiles(): { dir: Directory; modelFile: File; vocabFile: File } {
  const dir = new Directory(Paths.document, MODEL_SUBDIR);
  const modelFile = new File(dir, MODEL_FILENAME);
  const vocabFile = new File(dir, VOCAB_FILENAME);
  return { dir, modelFile, vocabFile };
}

function stripFileScheme(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\//i, ''));
}

export function getEmbeddingModelStatus(): EmbeddingModelStatus {
  const { modelFile, vocabFile } = getModelFiles();
  const exists = modelFile.exists && vocabFile.exists;
  const bytes = exists ? Number(modelFile.size || 0) : 0;
  return {
    modelDownloaded: exists && bytes > 1_000_000,
    modelSizeMb: Math.round((bytes / (1024 * 1024)) * 10) / 10,
    modelId: EMBEDDING_MODEL_ID,
  };
}

export async function downloadEmbeddingModel(
  onStage?: (stage: string) => void
): Promise<EmbeddingModelStatus> {
  const { dir, modelFile, vocabFile } = getModelFiles();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }

  onStage?.('Downloading tokenizer vocabulary…');
  await File.downloadFileAsync(VOCAB_URL, vocabFile, { idempotent: true });

  onStage?.('Downloading quantized ONNX model (~31 MB)…');
  await File.downloadFileAsync(MODEL_URL, modelFile, { idempotent: true });

  tokenizerCache = null;
  sessionPromise = null;

  return getEmbeddingModelStatus();
}

export async function deleteEmbeddingModel(): Promise<void> {
  tokenizerCache = null;
  if (sessionPromise) {
    try {
      const s = await sessionPromise;
      await s.release();
    } catch {
      // ignore
    }
    sessionPromise = null;
  }
  const { modelFile, vocabFile } = getModelFiles();
  if (modelFile.exists) modelFile.delete();
  if (vocabFile.exists) vocabFile.delete();
}

async function ensureSessionAndTokenizer(): Promise<{
  ort: typeof import('onnxruntime-react-native');
  session: InferenceSession;
  tokenizer: WordPieceTokenizer;
} | null> {
  const ort = loadOrt();
  if (!ort) return null;

  const status = getEmbeddingModelStatus();
  if (!status.modelDownloaded) return null;

  const { modelFile, vocabFile } = getModelFiles();

  if (!tokenizerCache) {
    const vocabText = await vocabFile.text();
    tokenizerCache = new WordPieceTokenizer(vocabText);
  }

  if (!sessionPromise) {
    const nativePath = stripFileScheme(modelFile.uri);
    sessionPromise = ort.InferenceSession.create(nativePath, {
      executionProviders: Platform.OS === 'ios' ? ['coreml', 'cpu'] : ['cpu'],
    });
  }

  const session = await sessionPromise;
  return { ort, session, tokenizer: tokenizerCache };
}

/**
 * Generates a normalized 512-dim embedding vector using on-device ONNX Runtime.
 */
export async function embedTextOnDevice(
  text: string,
  maxLength = 512
): Promise<Float32Array | null> {
  const cleaned = (text || '').trim();
  if (!cleaned) return null;

  const ctx = await ensureSessionAndTokenizer();
  if (!ctx) return null;

  const { ort, session, tokenizer } = ctx;
  const encoded = tokenizer.encode(cleaned, maxLength);

  const feeds: Record<string, Tensor> = {
    input_ids: new ort.Tensor('int64', encoded.inputIds, [1, encoded.length]),
    attention_mask: new ort.Tensor('int64', encoded.attentionMask, [1, encoded.length]),
  };

  if (session.inputNames.includes('token_type_ids')) {
    feeds.token_type_ids = new ort.Tensor('int64', encoded.tokenTypeIds, [1, encoded.length]);
  }

  const outputs = await session.run(feeds);
  const outputName = session.outputNames[0] || 'last_hidden_state';
  const tensor = outputs[outputName];
  if (!tensor || !tensor.data) return null;

  const dims = tensor.dims;
  const hiddenSize = dims.length >= 3 ? Number(dims[2]) : EMBEDDING_DIM;
  const raw =
    tensor.data instanceof Float32Array
      ? tensor.data
      : Float32Array.from(tensor.data as ArrayLike<number>);

  return meanPoolAndNormalize(raw, encoded.attentionMask, hiddenSize);
}

/**
 * Embeds all unindexed chunks (for one book or the entire library) on-device
 * and saves them in batches to SQLite.
 */
export async function indexPendingLibraryVectors(
  bookId?: string,
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  const status = getEmbeddingModelStatus();
  if (!status.modelDownloaded) return 0;

  let indexed = 0;
  const pending = getUnembeddedChunks(bookId, 1000);
  const total = pending.length;
  if (total === 0) return 0;

  const batch: { book_id: string; chunk_id: number; embedding: Float32Array }[] = [];

  for (let i = 0; i < pending.length; i++) {
    const chunk = pending[i];
    const vec = await embedTextOnDevice(chunk.text);
    if (vec) {
      batch.push({ book_id: chunk.book_id, chunk_id: chunk.chunk_id, embedding: vec });
      indexed += 1;
    }
    if (batch.length >= 16) {
      saveChunkEmbeddings(batch.splice(0, batch.length));
    }
    onProgress?.(i + 1, total);
    await new Promise((r) => setTimeout(r, 0));
  }

  if (batch.length > 0) {
    saveChunkEmbeddings(batch);
  }
  return indexed;
}
