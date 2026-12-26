import {
  getBookById,
  getBookToc,
  getChapterChunks,
  getEmbeddingStats,
  hybridSearchChunks,
  listBooks,
} from '../db/database';
import { embedTextOnDevice } from './embeddings';
import type { BookChunk, ChatCitation, ChatMessage, LLMSettings } from '../types';

export interface AskGnorilParams {
  query: string;
  bookId?: string; // omit or '__library__' for cross-book chat
  mode: 'chat' | 'research';
  spoilerFree?: boolean;
  scopedBookIds?: string[];
  history?: ChatMessage[];
  llm: LLMSettings;
}

export interface AskGnorilResult {
  content: string;
  citations: ChatCitation[];
}

async function callChatCompletion(
  llm: LLMSettings,
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
  temperature = 0.25
): Promise<string> {
  const baseUrl = llm.baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(llm.apiKey ? { Authorization: `Bearer ${llm.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: llm.model,
      messages,
      temperature,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`AI provider error (${res.status}): ${errText.slice(0, 200) || res.statusText}`);
  }
  const data = await res.json();
  return String(data?.choices?.[0]?.message?.content || '').trim();
}

function buildCitations(chunks: BookChunk[]): ChatCitation[] {
  const seen = new Set<string>();
  const citations: ChatCitation[] = [];
  for (const c of chunks) {
    const key = `${c.book_id}:${c.chunk_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push({
      index: citations.length + 1,
      book_id: c.book_id,
      book_title: c.book_title || 'Book',
      chapter_index: c.chapter_index,
      chapter_name: c.chapter_name || `Section ${c.chapter_index + 1}`,
      chunk_id: c.chunk_id,
      text: c.text,
    });
    if (citations.length >= 14) break;
  }
  return citations;
}

/**
 * Runs local SQLite retrieval + OpenAI-compatible BYOM synthesis for both
 * single-book Chat, cross-book Library Chat, and structured Research Briefs.
 */
export async function askGnoril(params: AskGnorilParams): Promise<AskGnorilResult> {
  if (!params.llm.apiKey && !params.llm.baseUrl.includes('localhost') && !params.llm.baseUrl.includes('127.0.0.1')) {
    return {
      content:
        'Add your **API Key**, **Base URL**, and **Model** in the **Settings** tab to chat and research across your books.',
      citations: [],
    };
  }

  const isSingleBook = Boolean(params.bookId && params.bookId !== '__library__');
  const allBooks = listBooks();
  const targetBookIds = isSingleBook
    ? [params.bookId!]
    : params.scopedBookIds && params.scopedBookIds.length > 0
      ? params.scopedBookIds
      : undefined;

  const maxChapterByBook: Record<string, number> = {};
  if (params.spoilerFree) {
    for (const b of allBooks) {
      maxChapterByBook[b.id] = b.current_chapter_index;
    }
  }

  // 1. Gather grounded local chunks (hybrid Vector + FTS5 when ONNX vectors exist)
  let gathered: BookChunk[] = [];
  const hasVectors = getEmbeddingStats().embeddedChunks > 0;

  if (params.mode === 'research') {
    // Ask the model for 2–3 focused search queries across the catalog first
    const catalogLines = allBooks
      .filter((b) => !targetBookIds || targetBookIds.includes(b.id))
      .slice(0, 15)
      .map((b) => `- "${b.title}" by ${b.author}`)
      .join('\n');

    let subQueries = [params.query];
    try {
      const planRaw = await callChatCompletion(
        params.llm,
        [
          {
            role: 'system',
            content:
              'Break the user question into 2 to 3 focused keyword search queries for their local book library. Return ONLY JSON: {"queries": ["...", "..."]}.',
          },
          {
            role: 'user',
            content: `Books:\n${catalogLines || '(Empty library)'}\n\nQuestion: ${params.query}`,
          },
        ],
        0.1
      );
      const cleaned = planRaw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed?.queries) && parsed.queries.length > 0) {
        subQueries = parsed.queries.map((q: any) => String(q || '').trim()).filter(Boolean).slice(0, 3);
      }
    } catch {
      subQueries = [params.query];
    }

    for (const q of subQueries) {
      const qVec = hasVectors ? await embedTextOnDevice(q).catch(() => null) : null;
      const hits = hybridSearchChunks({
        query: q,
        queryEmbedding: qVec,
        bookIds: targetBookIds,
        maxChapterByBook,
        limit: 5,
      });
      gathered.push(...hits);
    }
  } else {
    const qVec = hasVectors ? await embedTextOnDevice(params.query).catch(() => null) : null;
    gathered = hybridSearchChunks({
      query: params.query,
      queryEmbedding: qVec,
      bookIds: targetBookIds,
      maxChapterByBook,
      limit: 8,
    });

    // If inside a single book and search returned < 2 hits, include current chapter passages as context
    if (isSingleBook && gathered.length < 2) {
      const book = getBookById(params.bookId!);
      if (book) {
        const currentChunks = getChapterChunks(book.id, book.current_chapter_index, 5);
        gathered.push(...currentChunks);
      }
    }
  }

  const citations = buildCitations(gathered);
  const passagesBlock =
    citations.length > 0
      ? citations
          .map(
            (c) =>
              `[${c.index}] (${c.book_title} — ${c.chapter_name}):\n${c.text.trim()}`
          )
          .join('\n\n')
      : '(No matching passages found in your local library.)';

  const tocNote = isSingleBook
    ? `\nBook Table of Contents:\n${getBookToc(params.bookId!)
        .slice(0, 20)
        .map((t) => `- ${t.title}`)
        .join('\n')}`
    : `\nBooks in library:\n${allBooks.map((b) => `- "${b.title}" by ${b.author}`).join('\n')}`;

  const spoilerRule = params.spoilerFree
    ? '\n- SPOILER-FREE MODE IS ON: Only discuss events and details present in the provided passages up to the reader’s current chapter. Never hint at later chapters.'
    : '';

  const systemPrompt =
    params.mode === 'research'
      ? `You are Gnoril Research Mode, an open knowledge harness for reading and cited research.
Synthesize a clear, grounded research brief strictly from the provided passages.
Structure your brief cleanly with:
## Summary
## Key Findings
## Connections & Takeaways

RULES:
- Ground every claim strictly in the provided passages. Never invent quotes or events.
- Cite sources inline with [1], [2], etc. matching the passage numbers.${spoilerRule}${tocNote}`
      : `You are Gnoril, a calm, insightful reading companion.
Answer thoroughly and concisely, grounded strictly in the provided book passages.
Cite passages inline with [1], [2], etc. matching the provided numbers. Never invent details not supported by the text.${spoilerRule}${tocNote}`;

  const recentHistory = (params.history || []).slice(-6).map((m) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content,
  }));

  const content = await callChatCompletion(params.llm, [
    { role: 'system', content: systemPrompt },
    ...recentHistory,
    {
      role: 'user',
      content: `${params.query}\n\n[BOOK PASSAGES]\n${passagesBlock}`,
    },
  ]);

  return { content, citations };
}
