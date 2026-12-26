import type { ThemeMode } from '../theme/palettes';

export interface TocEntry {
  index: number;
  title: string;
  href: string;
  chunkStart: number;
  chunkEnd: number;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  file_type: 'epub' | 'pdf';
  file_uri: string;
  cover_uri: string;
  content_hash?: string;
  toc_json: string;
  total_chapters: number;
  total_words: number;
  progress_percent: number;
  current_chapter_index: number;
  current_scroll_ratio: number;
  last_snippet: string;
  created_at: string;
  last_opened_at: string;
}

export interface BookChunk {
  id?: number;
  book_id: string;
  chunk_id: number;
  chapter_index: number;
  chapter_name: string;
  text: string;
  book_title?: string;
  book_author?: string;
  score?: number;
}

export interface Annotation {
  id: string;
  book_id: string;
  book_title?: string;
  chapter_index: number;
  chapter_title: string;
  text: string;
  note: string;
  color: string;
  created_at: string;
}

export interface Bookmark {
  id: string;
  book_id: string;
  book_title?: string;
  chapter_index: number;
  scroll_ratio: number;
  label: string;
  chapter_title: string;
  progress_percent: number;
  created_at: string;
}

export interface Collection {
  id: string;
  name: string;
  book_ids: string[];
  created_at: string;
}

export interface ChatCitation {
  index: number;
  book_id: string;
  book_title: string;
  chapter_index: number;
  chapter_name: string;
  chunk_id: number;
  text: string;
}

export interface ChatSession {
  id: string;
  book_id: string; // '__library__' for global chat
  mode: 'chat' | 'research';
  title: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: ChatCitation[];
  created_at: string;
}

export interface ReaderSettings {
  fontFamily: 'serif' | 'sans' | 'mono';
  fontSize: number; // px, 14–28
  lineHeight: number; // 1.4–2.1
  paddingHorizontal: number; // px, 16–36
  removeIndent: boolean;
}

export interface LLMSettings {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface AppSettings {
  theme: ThemeMode;
  reader: ReaderSettings;
  llm: LLMSettings;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  fontFamily: 'serif',
  fontSize: 18,
  lineHeight: 1.7,
  paddingHorizontal: 22,
  removeIndent: true,
};

export const DEFAULT_LLM_SETTINGS: LLMSettings = {
  baseUrl: 'https://api.groq.com/openai/v1',
  model: 'llama-3.3-70b-versatile',
  apiKey: '',
};
