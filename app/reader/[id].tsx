import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { File } from 'expo-file-system';
import * as WebBrowser from 'expo-web-browser';
import {
  ArrowLeft,
  ArrowUp,
  BookA,
  Bookmark as BookmarkIcon,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Globe,
  List,
  MessageCircle,
  MessageSquarePlus,
  Minus,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Type,
  X,
} from 'lucide-react-native';
import {
  createAnnotation,
  createBookmark,
  createChatSession,
  deleteBookmark,
  findChapterForQuoteOrTitle,
  getBookById,
  getBookToc,
  getChapterChunks,
  insertChatMessage,
  listAnnotations,
  listBookmarks,
  listChatMessages,
  listChatSessions,
  recordReadingSession,
  searchChunks,
  touchBookOpened,
  updateBookProgress,
} from '../../src/db/database';
import { askGnoril } from '../../src/services/aiAgent';
import { readBookBase64 } from '../../src/services/bookImporter';
import { repairHollowLocalEpub } from '../../src/services/cloudSyncClient';
import { loadEpubChapterHtml } from '../../src/services/epubParser';
import {
  lookupDictionary,
  lookupWikipedia,
  type DictionaryResult,
  type WikipediaResult,
} from '../../src/services/lookup';
import { useAppStore } from '../../src/stores/appStore';
import { HIGHLIGHT_COLORS, type ThemeMode } from '../../src/theme/palettes';
import { MarkdownLite } from '../../src/components/MarkdownLite';
import type {
  Annotation,
  Book,
  BookChunk,
  Bookmark,
  ChatCitation,
  ChatMessage,
  ReaderSettings,
  TocEntry,
} from '../../src/types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSampleChapterHtml(title: string, chunks: BookChunk[]): string {
  const body = chunks
    .map((c) =>
      c.text
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p>${escapeHtml(p)}</p>`)
        .join('\n')
    )
    .join('\n');
  return `<h1>${escapeHtml(title)}</h1>\n${body}`;
}

function fontStackFor(family: ReaderSettings['fontFamily']): string {
  if (family === 'sans') {
    return `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  }
  if (family === 'mono') {
    return `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  }
  return `Georgia, "Iowan Old Style", "Palatino Linotype", "Book Antiqua", serif`;
}

function buildReaderDocument(params: {
  bodyHtml: string;
  bg: string;
  text: string;
  muted: string;
  border: string;
  settings: ReaderSettings;
  initialScrollRatio: number;
  highlights: Annotation[];
  targetQuote?: string;
}): string {
  const { bodyHtml, bg, text, muted, border, settings, initialScrollRatio, highlights, targetQuote } = params;
  const serializedHighlights = JSON.stringify(
    highlights.map((h) => ({ text: h.text, color: h.color }))
  ).replace(/</g, '\\u003c');
  const serializedTargetQuote = JSON.stringify((targetQuote || '').trim()).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<style>
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0;
    padding: 0;
    background: ${bg};
    color: ${text};
    font-family: ${fontStackFor(settings.fontFamily)};
    font-size: ${settings.fontSize}px;
    line-height: ${settings.lineHeight};
    word-wrap: break-word;
    overflow-wrap: break-word;
    -webkit-font-smoothing: antialiased;
  }
  #reader-root {
    max-width: 720px;
    margin: 0 auto;
    padding: 28px ${settings.paddingHorizontal}px 96px ${settings.paddingHorizontal}px;
  }
  h1, h2, h3, h4 {
    line-height: 1.3;
    margin-top: 1.4em;
    margin-bottom: 0.6em;
    color: ${text};
  }
  h1 { font-size: 1.45em; margin-top: 0.4em; }
  h2 { font-size: 1.25em; }
  h3 { font-size: 1.1em; }
  p {
    margin: 0 0 1em 0;
    text-indent: ${settings.removeIndent ? '0' : '1.4em'};
  }
  blockquote {
    margin: 1em 0;
    padding: 0.2em 0 0.2em 1em;
    border-left: 2px solid ${border};
    color: ${muted};
    font-style: italic;
  }
  img, svg {
    max-width: 100%;
    height: auto;
    display: block;
    margin: 1.2em auto;
    border-radius: 6px;
  }
  a { color: inherit; text-decoration: none; }
  body { -webkit-touch-callout: none; }
  mark.gnoril-hl {
    color: inherit;
    border-radius: 3px;
    padding: 0 1px;
  }
</style>
</head>
<body>
  <article id="reader-root">${bodyHtml}</article>
  <script>
    (function () {
      function post(payload) {
        var encoded = JSON.stringify(payload);
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(encoded);
        } else if (window.parent && window.parent !== window) {
          window.parent.postMessage(encoded, '*');
        }
      }

      // Apply saved highlights by matching text inside paragraph/block nodes
      var savedHighlights = ${serializedHighlights};
      function applyHighlights() {
        if (!savedHighlights || !savedHighlights.length) return;
        var root = document.getElementById('reader-root');
        if (!root) return;
        savedHighlights.forEach(function (hl) {
          var needle = (hl.text || '').trim();
          if (needle.length < 3) return;
          var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
          var node;
          while ((node = walker.nextNode())) {
            var val = node.nodeValue || '';
            var idx = val.indexOf(needle);
            if (idx !== -1) {
              var parent = node.parentNode;
              if (!parent || parent.nodeName === 'MARK') continue;
              var range = document.createRange();
              range.setStart(node, idx);
              range.setEnd(node, idx + needle.length);
              var mark = document.createElement('mark');
              mark.className = 'gnoril-hl';
              mark.style.backgroundColor = hl.color || 'rgba(255, 220, 120, 0.55)';
              try {
                range.surroundContents(mark);
              } catch (e) {}
              break;
            }
          }
        });
      }

      var targetQuote = ${serializedTargetQuote};
      function scrollToTargetQuote() {
        if (!targetQuote || targetQuote.length < 3) return false;
        var marks = document.querySelectorAll('mark.gnoril-hl');
        var qLower = targetQuote.slice(0, 60).toLowerCase();
        for (var i = 0; i < marks.length; i++) {
          if ((marks[i].textContent || '').toLowerCase().indexOf(qLower) !== -1) {
            marks[i].scrollIntoView({ behavior: 'auto', block: 'center' });
            return true;
          }
        }
        var root = document.getElementById('reader-root');
        if (!root) return false;
        var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
        var node;
        while ((node = walker.nextNode())) {
          if ((node.nodeValue || '').toLowerCase().indexOf(qLower) !== -1 && node.parentElement) {
            node.parentElement.scrollIntoView({ behavior: 'auto', block: 'center' });
            return true;
          }
        }
        return false;
      }

      function applyInitialScroll() {
        if (scrollToTargetQuote()) return;
        var initRatio = ${Number(initialScrollRatio) || 0};
        if (initRatio > 0.01) {
          var maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
          if (maxY > 0) window.scrollTo(0, Math.round(maxY * initRatio));
        }
      }

      window.addEventListener('load', function () {
        applyHighlights();
        applyInitialScroll();
        requestAnimationFrame(applyInitialScroll);
        setTimeout(applyInitialScroll, 180);
      });

      // Scroll progress tracking
      var scrollTimer = null;
      function visibleSnippet() {
        var paragraphs = document.querySelectorAll('#reader-root p');
        for (var i = 0; i < paragraphs.length; i++) {
          var rect = paragraphs[i].getBoundingClientRect();
          if (rect.bottom > 40 && rect.top < window.innerHeight) {
            return (paragraphs[i].innerText || '').trim().slice(0, 280);
          }
        }
        return '';
      }

      window.addEventListener('scroll', function () {
        if (scrollTimer) clearTimeout(scrollTimer);
        scrollTimer = setTimeout(function () {
          var maxY = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
          var ratio = Math.max(0, Math.min(1, window.scrollY / maxY));
          post({ type: 'scroll', ratio: ratio, snippet: visibleSnippet() });
        }, 350);
      }, { passive: true });

      // Selection detection
      var selTimer = null;
      document.addEventListener('selectionchange', function () {
        if (selTimer) clearTimeout(selTimer);
        selTimer = setTimeout(function () {
          var sel = window.getSelection();
          var text = sel ? sel.toString().trim() : '';
          post({ type: 'selection', text: text.slice(0, 1200) });
        }, 220);
      });

      // Center tap to toggle reader chrome when nothing is selected
      var touchStartY = 0;
      var touchStartX = 0;
      var touchMoved = false;
      document.addEventListener('touchstart', function (e) {
        if (e.touches && e.touches.length === 1) {
          touchStartX = e.touches[0].clientX;
          touchStartY = e.touches[0].clientY;
          touchMoved = false;
        }
      }, { passive: true });

      document.addEventListener('touchmove', function (e) {
        if (e.touches && e.touches.length === 1) {
          if (Math.abs(e.touches[0].clientX - touchStartX) > 10 || Math.abs(e.touches[0].clientY - touchStartY) > 10) {
            touchMoved = true;
          }
        }
      }, { passive: true });

      document.addEventListener('click', function (e) {
        if (touchMoved) return;
        var target = e.target;
        if (target && target.closest && target.closest('a')) return;
        var sel = window.getSelection();
        if (sel && sel.toString().trim().length > 0) return;
        post({ type: 'toggleChrome' });
      });
    })();
  </script>
</body>
</html>`;
}

export default function ReaderScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    id?: string;
    chapter?: string;
    scroll?: string;
    quote?: string;
    chapterTitle?: string;
    bmProgress?: string;
  }>();
  const bookId = Array.isArray(params.id) ? params.id[0] : params.id || '';
  const paramQuote = Array.isArray(params.quote) ? params.quote[0] : params.quote || '';
  const paramChapterTitle = Array.isArray(params.chapterTitle) ? params.chapterTitle[0] : params.chapterTitle || '';
  const paramBmProgress = Number(Array.isArray(params.bmProgress) ? params.bmProgress[0] : params.bmProgress);

  const palette = useAppStore((s) => s.palette);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const readerSettings = useAppStore((s) => s.readerSettings);
  const updateReaderSettings = useAppStore((s) => s.updateReaderSettings);
  const llmSettings = useAppStore((s) => s.llmSettings);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);

  const [book, setBook] = useState<Book | null>(null);
  const [toc, setToc] = useState<TocEntry[]>([]);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [scrollRatio, setScrollRatio] = useState(0);
  const [initialScrollRatio, setInitialScrollRatio] = useState(0);
  const [targetQuote, setTargetQuote] = useState(paramQuote);
  const [chapterHtml, setChapterHtml] = useState('');
  const [loadingChapter, setLoadingChapter] = useState(true);
  const [showChrome, setShowChrome] = useState(true);

  // Selection & annotations
  const [selectedText, setSelectedText] = useState('');
  const [chapterAnnotations, setChapterAnnotations] = useState<Annotation[]>([]);
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [noteColor, setNoteColor] = useState(HIGHLIGHT_COLORS[0].value);

  // Modals
  const [tocOpen, setTocOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<BookChunk[]>([]);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  // Lookup modal (Dictionary / Wikipedia)
  const [lookupKind, setLookupKind] = useState<'dictionary' | 'wikipedia' | null>(null);
  const [lookupTerm, setLookupTerm] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [dictResult, setDictResult] = useState<DictionaryResult | null>(null);
  const [wikiResult, setWikiResult] = useState<WikipediaResult | null>(null);

  // In-book AI chat modal
  const [chatOpen, setChatOpen] = useState(false);
  const [chatSessionId, setChatSessionId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [spoilerFree, setSpoilerFree] = useState(true);

  const webViewRef = useRef<WebView<Record<string, unknown>>>(null);
  const epubBase64Ref = useRef<string | null>(null);
  const sessionStartRef = useRef<number>(Date.now());
  const chatListRef = useRef<FlatList<ChatMessage>>(null);

  // Load book metadata & TOC
  useEffect(() => {
    if (!bookId) return;
    const found = getBookById(bookId);
    if (!found) {
      setBook(null);
      setLoadingChapter(false);
      return;
    }

    if (found.progress_percent > 0) {
      touchBookOpened(bookId);
    }
    const parsedToc = getBookToc(bookId);
    setBook(found);
    setToc(parsedToc);
    setBookmarks(listBookmarks(bookId));

    // Self-heal hollow EPUBs (missing TOC/chapters/cover from older syncs) immediately on open
    if (
      found.file_type === 'epub' &&
      !found.file_uri.startsWith('sample://') &&
      (parsedToc.length <= 1 || !found.cover_uri)
    ) {
      void repairHollowLocalEpub(found).then((repaired) => {
        const nextToc = getBookToc(bookId);
        if (nextToc.length > parsedToc.length || repaired.cover_uri !== found.cover_uri) {
          setBook(repaired);
          setToc(nextToc);
          if (repaired.current_chapter_index > 0) {
            setChapterIndex(repaired.current_chapter_index);
            setScrollRatio(repaired.current_scroll_ratio);
            setInitialScrollRatio(repaired.current_scroll_ratio);
          }
          refreshLibrary();
        }
      });
    }

    const paramChapter = params.chapter !== undefined ? Number(params.chapter) : NaN;
    const paramScroll = params.scroll !== undefined ? Number(params.scroll) : NaN;
    let startChapter = Number.isFinite(paramChapter)
      ? Math.max(0, Math.min(Math.max(0, parsedToc.length - 1), paramChapter))
      : found.current_chapter_index;
    let startScroll = Number.isFinite(paramScroll)
      ? Math.max(0, Math.min(1, paramScroll))
      : Number.isFinite(paramChapter)
        ? 0
        : found.current_scroll_ratio;

    if (paramQuote && startChapter === 0) {
      const resolved = findChapterForQuoteOrTitle(bookId, paramQuote, paramChapterTitle);
      if (resolved !== null && resolved > 0) startChapter = resolved;
    } else if (Number.isFinite(paramBmProgress) && paramBmProgress > 0 && startChapter === 0 && startScroll === 0 && parsedToc.length > 1) {
      const byTitle = findChapterForQuoteOrTitle(bookId, '', paramChapterTitle);
      if (byTitle !== null) {
        startChapter = byTitle;
      } else {
        const exact = (Math.min(100, paramBmProgress) / 100) * parsedToc.length;
        startChapter = Math.min(parsedToc.length - 1, Math.floor(exact));
        startScroll = Math.max(0, Math.min(1, exact - startChapter));
      }
    }

    setTargetQuote(paramQuote);
    setChapterIndex(startChapter);
    setScrollRatio(startScroll);
    setInitialScrollRatio(startScroll);

    // Load or reuse latest in-book chat session
    const sessions = listChatSessions(bookId, 'chat');
    if (sessions.length > 0) {
      setChatSessionId(sessions[0].id);
      setChatMessages(listChatMessages(sessions[0].id));
    } else {
      setChatSessionId(null);
      setChatMessages([]);
    }

    sessionStartRef.current = Date.now();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'inactive') {
        const secs = Math.floor((Date.now() - sessionStartRef.current) / 1000);
        if (secs >= 5) {
          recordReadingSession(bookId, secs);
          sessionStartRef.current = Date.now();
        }
      } else if (state === 'active') {
        sessionStartRef.current = Date.now();
      }
    });

    return () => {
      sub.remove();
      const secs = Math.floor((Date.now() - sessionStartRef.current) / 1000);
      if (secs >= 5) {
        recordReadingSession(bookId, secs);
      }
      refreshLibrary();
    };
  }, [bookId, params.chapter, params.scroll, refreshLibrary]);

  // Load current chapter HTML + annotations
  useEffect(() => {
    if (!book || book.file_type === 'pdf') {
      setLoadingChapter(false);
      return;
    }

    let cancelled = false;
    setLoadingChapter(true);
    setSelectedText('');

    const allAnns = listAnnotations(book.id);
    setChapterAnnotations(allAnns.filter((a) => a.chapter_index === chapterIndex));

    const entry = toc[chapterIndex];
    (async () => {
      try {
        let html = '';
        if (book.file_uri.startsWith('sample://')) {
          const chunks = getChapterChunks(book.id, chapterIndex, 50);
          html = buildSampleChapterHtml(entry?.title || book.title, chunks);
        } else {
          if (!epubBase64Ref.current) {
            epubBase64Ref.current = await readBookBase64(book.file_uri);
          }
          if (entry?.href) {
            html = await loadEpubChapterHtml(epubBase64Ref.current, entry.href);
          } else {
            const chunks = getChapterChunks(book.id, chapterIndex, 50);
            html = buildSampleChapterHtml(entry?.title || book.title, chunks);
          }
        }
        if (!cancelled) {
          setChapterHtml(html || '<p>Empty chapter.</p>');
          setLoadingChapter(false);
        }
      } catch (err: any) {
        if (!cancelled) {
          setChapterHtml(
            `<p>Unable to open this chapter locally (${escapeHtml(err?.message || 'file error')}).</p>`
          );
          setLoadingChapter(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [book, chapterIndex, toc]);

  const currentChapterTitle = toc[chapterIndex]?.title || book?.title || 'Reader';
  const totalChapters = Math.max(1, toc.length || book?.total_chapters || 1);
  const overallProgress = Math.min(
    100,
    Math.round(((chapterIndex + scrollRatio) / totalChapters) * 100)
  );

  const persistProgress = useCallback(
    (nextChapter: number, nextScroll: number, snippet?: string) => {
      if (!book) return;
      const pct = Math.min(100, ((nextChapter + nextScroll) / totalChapters) * 100);
      updateBookProgress(book.id, pct, nextChapter, nextScroll, snippet);
    },
    [book, totalChapters]
  );

  const jumpToChapter = (nextIndex: number, nextScroll = 0) => {
    const clamped = Math.max(0, Math.min(totalChapters - 1, nextIndex));
    setInitialScrollRatio(nextScroll);
    setScrollRatio(nextScroll);
    setChapterIndex(clamped);
    setTargetQuote('');
    setSelectedText('');
    persistProgress(clamped, nextScroll);
  };

  const handleReaderPayload = useCallback(
    (rawData: string) => {
      try {
        const msg = JSON.parse(rawData);
        if (msg.type === 'toggleChrome') {
          setShowChrome((v) => !v);
        } else if (msg.type === 'selection') {
          setSelectedText(String(msg.text || '').trim());
        } else if (msg.type === 'scroll') {
          const ratio = Number(msg.ratio) || 0;
          setScrollRatio(ratio);
          persistProgress(chapterIndex, ratio, msg.snippet ? String(msg.snippet) : undefined);
        }
      } catch {
        // ignore malformed messages
      }
    },
    [chapterIndex, persistProgress]
  );

  const handleWebMessage = (event: WebViewMessageEvent) => {
    handleReaderPayload(event.nativeEvent.data);
  };

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onMessage = (e: MessageEvent) => {
      if (typeof e.data === 'string') {
        handleReaderPayload(e.data);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [handleReaderPayload]);

  const clearWebSelection = () => {
    setSelectedText('');
    webViewRef.current?.injectJavaScript(
      `window.getSelection && window.getSelection().removeAllRanges(); true;`
    );
  };

  const saveHighlight = (color: string, note = '') => {
    if (!book || !selectedText.trim()) return;
    createAnnotation({
      book_id: book.id,
      chapter_index: chapterIndex,
      chapter_title: currentChapterTitle,
      text: selectedText.trim(),
      note: note.trim(),
      color,
    });
    const updated = listAnnotations(book.id).filter((a) => a.chapter_index === chapterIndex);
    setChapterAnnotations(updated);
    setNoteModalOpen(false);
    setNoteText('');
    clearWebSelection();
  };

  const runLookup = async (kind: 'dictionary' | 'wikipedia') => {
    const term = selectedText.trim();
    if (!term) return;
    setLookupKind(kind);
    setLookupTerm(term);
    setLookupLoading(true);
    setLookupError('');
    setDictResult(null);
    setWikiResult(null);

    try {
      if (kind === 'dictionary') {
        const res = await lookupDictionary(term);
        setDictResult(res);
      } else {
        const res = await lookupWikipedia(term);
        setWikiResult(res);
      }
    } catch (err: any) {
      setLookupError(err?.message || 'Lookup failed.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleAskAboutSelection = () => {
    const snippet = selectedText.trim().slice(0, 320);
    clearWebSelection();
    setChatInput(`Explain this passage in context: "${snippet}"`);
    setChatOpen(true);
  };

  const handleAddBookmark = () => {
    if (!book) return;
    createBookmark({
      book_id: book.id,
      chapter_index: chapterIndex,
      scroll_ratio: scrollRatio,
      label: currentChapterTitle,
      chapter_title: currentChapterTitle,
      progress_percent: overallProgress,
    });
    setBookmarks(listBookmarks(book.id));
  };

  const handleDeleteBookmark = (id: string) => {
    if (!book) return;
    deleteBookmark(id);
    setBookmarks(listBookmarks(book.id));
  };

  const handleSearchInBook = (q: string) => {
    setSearchQuery(q);
    if (!book || q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const hits = searchChunks({ query: q.trim(), bookIds: [book.id], limit: 15 });
    setSearchResults(hits);
  };

  const handleSendBookChat = async () => {
    if (!book || !chatInput.trim() || chatLoading) return;
    const text = chatInput.trim();

    let sid = chatSessionId;
    if (!sid) {
      const created = createChatSession(book.id, 'chat', text);
      sid = created.id;
      setChatSessionId(created.id);
    }

    const userMsg = insertChatMessage(sid, 'user', text, []);
    setChatMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setChatLoading(true);
    requestAnimationFrame(() => chatListRef.current?.scrollToEnd({ animated: true }));

    try {
      const res = await askGnoril({
        query: text,
        bookId: book.id,
        mode: 'chat',
        spoilerFree,
        history: chatMessages,
        llm: llmSettings,
      });
      const assistantMsg = insertChatMessage(
        sid,
        'assistant',
        res.content || 'No response received.',
        res.citations
      );
      setChatMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      const errMsg = insertChatMessage(
        sid,
        'assistant',
        `Could not reach your AI provider.\n\n${err?.message || 'Check your Settings.'}`,
        []
      );
      setChatMessages((prev) => [...prev, errMsg]);
    } finally {
      setChatLoading(false);
      requestAnimationFrame(() => chatListRef.current?.scrollToEnd({ animated: true }));
    }
  };

  const handleOpenExternalPdf = async () => {
    if (!book) return;
    try {
      const file = new File(book.file_uri);
      if (typeof (file as any).preview === 'function') {
        await (file as any).preview();
      } else {
        Alert.alert('PDF Saved Locally', 'Use iOS preview or a native device build to open this PDF.');
      }
    } catch (err: any) {
      Alert.alert('Unable to open PDF', err?.message || 'Could not launch system PDF viewer.');
    }
  };

  const documentHtml = useMemo(() => {
    if (!chapterHtml) return '';
    return buildReaderDocument({
      bodyHtml: chapterHtml,
      bg: palette.readerBg,
      text: palette.readerText,
      muted: palette.textMuted,
      border: palette.border,
      settings: readerSettings,
      initialScrollRatio,
      highlights: chapterAnnotations,
      targetQuote,
    });
  }, [
    chapterHtml,
    palette.readerBg,
    palette.readerText,
    palette.textMuted,
    palette.border,
    readerSettings,
    initialScrollRatio,
    chapterAnnotations,
    targetQuote,
  ]);

  if (!book) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]}>
        <View style={styles.missingWrap}>
          <Text style={[styles.missingTitle, { color: palette.text }]}>Book not found</Text>
          <TouchableOpacity
            onPress={() => router.back()}
            style={[styles.backPill, { backgroundColor: palette.accent }]}
          >
            <Text style={{ color: palette.accentText, fontWeight: '600' }}>Back to Library</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: palette.readerBg }]}
      edges={['top']}
    >
      {/* Top Reader Chrome */}
      {showChrome && (
        <View
          style={[
            styles.topBar,
            { backgroundColor: palette.surface, borderBottomColor: palette.border },
          ]}
        >
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.topIconBtn}
            accessibilityLabel="Back to library"
          >
            <ArrowLeft size={20} color={palette.text} />
          </TouchableOpacity>

          <View style={styles.topTitleWrap}>
            <Text numberOfLines={1} style={[styles.topBookTitle, { color: palette.text }]}>
              {book.title}
            </Text>
            <Text numberOfLines={1} style={[styles.topChapter, { color: palette.textMuted }]}>
              {currentChapterTitle}
            </Text>
          </View>

          <View style={styles.topActions}>
            {book.file_type === 'epub' && (
              <>
                <TouchableOpacity
                  onPress={() => setSearchOpen(true)}
                  style={styles.topIconBtn}
                  accessibilityLabel="Search in book"
                >
                  <Search size={18} color={palette.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setTocOpen(true)}
                  style={styles.topIconBtn}
                  accessibilityLabel="Table of contents"
                >
                  <List size={18} color={palette.text} />
                </TouchableOpacity>
              </>
            )}
            <TouchableOpacity
              onPress={() => setBookmarksOpen(true)}
              style={styles.topIconBtn}
              accessibilityLabel="Bookmarks"
            >
              <BookmarkIcon size={18} color={palette.text} />
            </TouchableOpacity>
            {book.file_type === 'epub' && (
              <TouchableOpacity
                onPress={() => setAppearanceOpen(true)}
                style={styles.topIconBtn}
                accessibilityLabel="Reading appearance"
              >
                <Type size={18} color={palette.text} />
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={() => setChatOpen(true)}
              style={styles.topIconBtn}
              accessibilityLabel="Ask AI about this book"
            >
              <Sparkles size={18} color={palette.text} />
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Reader Content */}
      <View style={{ flex: 1 }}>
        {book.file_type === 'pdf' ? (
          Platform.OS === 'ios' ? (
            <WebView<Record<string, unknown>>
              source={{ uri: book.file_uri }}
              originWhitelist={['*']}
              allowingReadAccessToURL={book.file_uri}
              style={{ flex: 1, backgroundColor: palette.readerBg }}
            />
          ) : (
            <View style={styles.pdfFallback}>
              <FileText size={42} color={palette.textMuted} />
              <Text style={[styles.pdfTitle, { color: palette.text }]}>{book.title}</Text>
              <Text style={[styles.pdfSub, { color: palette.textMuted }]}>
                Open this PDF in your device viewer, or use Bookmarks and Ask AI from the top bar.
              </Text>
              <TouchableOpacity
                onPress={handleOpenExternalPdf}
                style={[styles.pdfOpenBtn, { backgroundColor: palette.accent }]}
              >
                <ExternalLink size={16} color={palette.accentText} />
                <Text style={[styles.pdfOpenText, { color: palette.accentText }]}>
                  Open PDF Document
                </Text>
              </TouchableOpacity>
            </View>
          )
        ) : loadingChapter ? (
          <View style={styles.loaderWrap}>
            <ActivityIndicator size="small" color={palette.textMuted} />
          </View>
        ) : Platform.OS === 'web' ? (
          <View style={{ flex: 1, backgroundColor: palette.readerBg }}>
            {React.createElement('iframe', {
              srcDoc: documentHtml,
              title: currentChapterTitle,
              style: {
                width: '100%',
                height: '100%',
                border: 'none',
                backgroundColor: palette.readerBg,
              },
            })}
          </View>
        ) : (
          <WebView<Record<string, unknown>>
            ref={webViewRef}
            key={`${book.id}_${chapterIndex}_${palette.mode}_${readerSettings.fontFamily}_${readerSettings.fontSize}_${readerSettings.lineHeight}_${readerSettings.removeIndent}_${chapterAnnotations.length}`}
            originWhitelist={['*']}
            source={{ html: documentHtml }}
            onMessage={handleWebMessage}
            javaScriptEnabled
            showsVerticalScrollIndicator={false}
            style={{ flex: 1, backgroundColor: palette.readerBg }}
          />
        )}

        {/* Selection Floating Action Sheet */}
        {selectedText.length > 0 && (
          <View
            style={[
              styles.selectionBar,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={styles.selectionTopRow}>
              <Text numberOfLines={1} style={[styles.selectionPreview, { color: palette.textMuted }]}>
                “{selectedText}”
              </Text>
              <TouchableOpacity onPress={clearWebSelection} style={{ padding: 2 }}>
                <X size={16} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <View style={styles.swatchRow}>
              {HIGHLIGHT_COLORS.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  onPress={() => saveHighlight(c.value)}
                  style={[styles.swatch, { backgroundColor: c.value, borderColor: c.border }]}
                  accessibilityLabel={`Highlight ${c.label}`}
                />
              ))}
              <TouchableOpacity
                onPress={() => {
                  setNoteColor(HIGHLIGHT_COLORS[0].value);
                  setNoteText('');
                  setNoteModalOpen(true);
                }}
                accessibilityLabel="Add note"
                style={[
                  styles.selChip,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.border, paddingHorizontal: 10 },
                ]}
              >
                <MessageSquarePlus size={16} color={palette.text} />
              </TouchableOpacity>
            </View>

            <View style={styles.selectionActionRow}>
              <TouchableOpacity
                onPress={() => runLookup('dictionary')}
                accessibilityLabel="Dictionary"
                style={[
                  styles.selActionBtn,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                ]}
              >
                <BookA size={16} color={palette.text} />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => runLookup('wikipedia')}
                accessibilityLabel="Wikipedia"
                style={[
                  styles.selActionBtn,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                ]}
              >
                <Text style={{ color: palette.text, fontSize: 15, fontWeight: '700', fontFamily: 'serif', lineHeight: 17 }}>
                  W
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleAskAboutSelection}
                accessibilityLabel="Ask AI"
                style={[styles.selActionBtn, { backgroundColor: palette.accent, borderColor: palette.accent }]}
              >
                <MessageCircle size={16} color={palette.accentText} />
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>

      {/* Bottom Reader Chrome */}
      {showChrome && book.file_type === 'epub' && (
        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: palette.surface,
              borderTopColor: palette.border,
              paddingBottom: Math.max(insets.bottom, 8) + 10,
            },
          ]}
        >
          <TouchableOpacity
            onPress={() => jumpToChapter(chapterIndex - 1)}
            disabled={chapterIndex <= 0}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={[styles.navBtn, chapterIndex <= 0 && { opacity: 0.35 }]}
          >
            <ChevronLeft size={20} color={palette.text} />
          </TouchableOpacity>

          <View style={styles.progressCenter}>
            <Text style={[styles.progressLabel, { color: palette.textMuted }]}>
              Section {chapterIndex + 1} of {totalChapters} · {overallProgress}%
            </Text>
            <View style={[styles.progressTrack, { backgroundColor: palette.surfaceAlt }]}>
              <View
                style={[
                  styles.progressFill,
                  { backgroundColor: palette.accent, width: `${overallProgress}%` },
                ]}
              />
            </View>
          </View>

          <TouchableOpacity
            onPress={() => jumpToChapter(chapterIndex + 1)}
            disabled={chapterIndex >= totalChapters - 1}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={[styles.navBtn, chapterIndex >= totalChapters - 1 && { opacity: 0.35 }]}
          >
            <ChevronRight size={20} color={palette.text} />
          </TouchableOpacity>
        </View>
      )}

      {/* Highlight + Note Modal */}
      <Modal
        visible={noteModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setNoteModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>Highlight & Note</Text>
              <TouchableOpacity onPress={() => setNoteModalOpen(false)}>
                <X size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <Text
              numberOfLines={3}
              style={[
                styles.quotePreview,
                {
                  color: palette.text,
                  backgroundColor: palette.surfaceAlt,
                  borderLeftColor: palette.accent,
                },
              ]}
            >
              “{selectedText}”
            </Text>

            <View style={[styles.swatchRow, { marginBottom: 12 }]}>
              {HIGHLIGHT_COLORS.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  onPress={() => setNoteColor(c.value)}
                  style={[
                    styles.swatch,
                    {
                      backgroundColor: c.value,
                      borderColor: noteColor === c.value ? palette.text : c.border,
                      borderWidth: noteColor === c.value ? 2 : 1,
                    },
                  ]}
                />
              ))}
            </View>

            <TextInput
              value={noteText}
              onChangeText={setNoteText}
              placeholder="Write a note about this passage…"
              placeholderTextColor={palette.textMuted}
              multiline
              style={[
                styles.noteInput,
                {
                  color: palette.text,
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                },
              ]}
            />

            <TouchableOpacity
              onPress={() => saveHighlight(noteColor, noteText)}
              style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
            >
              <Text style={[styles.primaryBtnText, { color: palette.accentText }]}>
                Save Highlight
              </Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Dictionary / Wikipedia Modal */}
      <Modal
        visible={lookupKind !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setLookupKind(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>
                {lookupKind === 'dictionary' ? 'Dictionary' : 'Wikipedia'}
              </Text>
              <TouchableOpacity onPress={() => setLookupKind(null)}>
                <X size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            {lookupLoading ? (
              <View style={styles.lookupLoader}>
                <ActivityIndicator size="small" color={palette.textMuted} />
                <Text style={{ color: palette.textMuted, fontSize: 13 }}>
                  Looking up “{lookupTerm.slice(0, 40)}”…
                </Text>
              </View>
            ) : lookupError ? (
              <Text style={[styles.lookupError, { color: palette.textMuted }]}>{lookupError}</Text>
            ) : lookupKind === 'dictionary' && dictResult ? (
              <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
                <View style={styles.dictHeader}>
                  <Text style={[styles.dictWord, { color: palette.text }]}>{dictResult.word}</Text>
                  {dictResult.phonetic ? (
                    <Text style={[styles.dictPhonetic, { color: palette.textMuted }]}>
                      {dictResult.phonetic}
                    </Text>
                  ) : null}
                </View>
                {dictResult.meanings.map((m, idx) => (
                  <View key={idx} style={{ marginBottom: 12 }}>
                    <Text style={[styles.dictPos, { color: palette.textMuted }]}>
                      {m.partOfSpeech}
                    </Text>
                    {m.definitions.map((d, dIdx) => (
                      <View key={dIdx} style={{ marginTop: 4 }}>
                        <Text style={[styles.dictDef, { color: palette.text }]}>
                          • {d.definition}
                        </Text>
                        {d.example ? (
                          <Text style={[styles.dictExample, { color: palette.textMuted }]}>
                            “{d.example}”
                          </Text>
                        ) : null}
                      </View>
                    ))}
                  </View>
                ))}
              </ScrollView>
            ) : lookupKind === 'wikipedia' && wikiResult ? (
              <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
                <View style={styles.wikiTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.dictWord, { color: palette.text }]}>
                      {wikiResult.title}
                    </Text>
                    {wikiResult.description ? (
                      <Text style={[styles.wikiDesc, { color: palette.textMuted }]}>
                        {wikiResult.description}
                      </Text>
                    ) : null}
                  </View>
                  {wikiResult.thumbnailUrl ? (
                    <Image
                      source={{ uri: wikiResult.thumbnailUrl }}
                      style={styles.wikiThumb}
                      resizeMode="cover"
                    />
                  ) : null}
                </View>
                <Text style={[styles.wikiExtract, { color: palette.text }]}>
                  {wikiResult.extract}
                </Text>
                {wikiResult.pageUrl ? (
                  <TouchableOpacity
                    onPress={() => WebBrowser.openBrowserAsync(wikiResult.pageUrl!)}
                    style={[
                      styles.wikiLinkBtn,
                      { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                    ]}
                  >
                    <ExternalLink size={14} color={palette.text} />
                    <Text style={{ color: palette.text, fontSize: 13, fontWeight: '600' }}>
                      Read full article on Wikipedia
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>

      {/* TOC Modal */}
      <Modal
        visible={tocOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setTocOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>Table of Contents</Text>
              <TouchableOpacity onPress={() => setTocOpen(false)}>
                <X size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 420 }}>
              {toc.map((entry) => {
                const active = entry.index === chapterIndex;
                return (
                  <TouchableOpacity
                    key={entry.index}
                    onPress={() => {
                      setTocOpen(false);
                      jumpToChapter(entry.index, 0);
                    }}
                    style={[
                      styles.tocRow,
                      {
                        backgroundColor: active ? palette.surfaceAlt : 'transparent',
                        borderBottomColor: palette.border,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.tocText,
                        { color: palette.text, fontWeight: active ? '700' : '400' },
                      ]}
                    >
                      {entry.title}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Search in Book Modal */}
      <Modal
        visible={searchOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSearchOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>Search in Book</Text>
              <TouchableOpacity onPress={() => setSearchOpen(false)}>
                <X size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <TextInput
              value={searchQuery}
              onChangeText={handleSearchInBook}
              placeholder="Search words or phrases…"
              placeholderTextColor={palette.textMuted}
              autoFocus
              style={[
                styles.searchInput,
                {
                  color: palette.text,
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                },
              ]}
            />

            <ScrollView style={{ maxHeight: 360 }}>
              {searchQuery.trim().length < 2 ? (
                <Text style={[styles.emptySheetText, { color: palette.textMuted }]}>
                  Type at least 2 characters to search this book locally.
                </Text>
              ) : searchResults.length === 0 ? (
                <Text style={[styles.emptySheetText, { color: palette.textMuted }]}>
                  No matches found.
                </Text>
              ) : (
                searchResults.map((hit) => (
                  <TouchableOpacity
                    key={`${hit.book_id}_${hit.chunk_id}`}
                    onPress={() => {
                      setSearchOpen(false);
                      jumpToChapter(hit.chapter_index, 0);
                    }}
                    style={[styles.searchHit, { borderBottomColor: palette.border }]}
                  >
                    <Text style={[styles.searchHitChapter, { color: palette.textMuted }]}>
                      {hit.chapter_name}
                    </Text>
                    <Text numberOfLines={3} style={[styles.searchHitText, { color: palette.text }]}>
                      {hit.text}
                    </Text>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Bookmarks Modal */}
      <Modal
        visible={bookmarksOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setBookmarksOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>Bookmarks</Text>
              <TouchableOpacity onPress={() => setBookmarksOpen(false)}>
                <X size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={handleAddBookmark}
              style={[styles.primaryBtn, { backgroundColor: palette.accent, marginBottom: 12 }]}
            >
              <Text style={[styles.primaryBtnText, { color: palette.accentText }]}>
                + Bookmark Current Spot ({overallProgress}%)
              </Text>
            </TouchableOpacity>

            <ScrollView style={{ maxHeight: 340 }}>
              {bookmarks.length === 0 ? (
                <Text style={[styles.emptySheetText, { color: palette.textMuted }]}>
                  No bookmarks in this book yet.
                </Text>
              ) : (
                bookmarks.map((bm) => (
                  <View
                    key={bm.id}
                    style={[styles.bmRow, { borderBottomColor: palette.border }]}
                  >
                    <TouchableOpacity
                      style={{ flex: 1 }}
                      onPress={() => {
                        setBookmarksOpen(false);
                        let targetCh = bm.chapter_index;
                        let targetScroll = bm.scroll_ratio;
                        if (targetCh === 0 && targetScroll === 0 && bm.progress_percent > 0 && totalChapters > 1) {
                          const byTitle = findChapterForQuoteOrTitle(book.id, '', bm.chapter_title);
                          if (byTitle !== null) {
                            targetCh = byTitle;
                          } else {
                            const exact = (Math.min(100, bm.progress_percent) / 100) * totalChapters;
                            targetCh = Math.min(totalChapters - 1, Math.floor(exact));
                            targetScroll = Math.max(0, Math.min(1, exact - targetCh));
                          }
                        }
                        jumpToChapter(targetCh, targetScroll);
                      }}
                    >
                      <Text numberOfLines={1} style={[styles.bmTitle, { color: palette.text }]}>
                        {bm.label || bm.chapter_title}
                      </Text>
                      <Text style={[styles.bmMeta, { color: palette.textMuted }]}>
                        {Math.round(bm.progress_percent)}% ·{' '}
                        {new Date(bm.created_at).toLocaleDateString()}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleDeleteBookmark(bm.id)}
                      style={{ padding: 6 }}
                    >
                      <Trash2 size={15} color={palette.textMuted} />
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Appearance Modal */}
      <Modal
        visible={appearanceOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setAppearanceOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>Appearance</Text>
              <TouchableOpacity onPress={() => setAppearanceOpen(false)}>
                <X size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.settingLabel, { color: palette.textMuted }]}>Theme</Text>
            <View style={styles.pillRow}>
              {(['light', 'sepia', 'dark'] as ThemeMode[]).map((t) => {
                const active = theme === t;
                return (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setTheme(t)}
                    style={[
                      styles.settingPill,
                      {
                        backgroundColor: active ? palette.accent : palette.surfaceAlt,
                        borderColor: active ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? palette.accentText : palette.text,
                        fontWeight: '600',
                        fontSize: 13,
                        textTransform: 'capitalize',
                      }}
                    >
                      {t}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={[styles.settingLabel, { color: palette.textMuted }]}>Font</Text>
            <View style={styles.pillRow}>
              {(['serif', 'sans', 'mono'] as const).map((f) => {
                const active = readerSettings.fontFamily === f;
                return (
                  <TouchableOpacity
                    key={f}
                    onPress={() => updateReaderSettings({ fontFamily: f })}
                    style={[
                      styles.settingPill,
                      {
                        backgroundColor: active ? palette.accent : palette.surfaceAlt,
                        borderColor: active ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: active ? palette.accentText : palette.text,
                        fontWeight: '600',
                        fontSize: 13,
                        textTransform: 'capitalize',
                      }}
                    >
                      {f}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.stepperRow}>
              <Text style={[styles.stepperLabel, { color: palette.text }]}>
                Font Size ({readerSettings.fontSize}px)
              </Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  onPress={() =>
                    updateReaderSettings({
                      fontSize: Math.max(14, readerSettings.fontSize - 1),
                    })
                  }
                  style={[styles.stepBtn, { borderColor: palette.border }]}
                >
                  <Minus size={16} color={palette.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() =>
                    updateReaderSettings({
                      fontSize: Math.min(28, readerSettings.fontSize + 1),
                    })
                  }
                  style={[styles.stepBtn, { borderColor: palette.border }]}
                >
                  <Plus size={16} color={palette.text} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.stepperRow}>
              <Text style={[styles.stepperLabel, { color: palette.text }]}>
                Line Height ({readerSettings.lineHeight.toFixed(1)})
              </Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  onPress={() =>
                    updateReaderSettings({
                      lineHeight: Math.max(
                        1.4,
                        Math.round((readerSettings.lineHeight - 0.1) * 10) / 10
                      ),
                    })
                  }
                  style={[styles.stepBtn, { borderColor: palette.border }]}
                >
                  <Minus size={16} color={palette.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() =>
                    updateReaderSettings({
                      lineHeight: Math.min(
                        2.1,
                        Math.round((readerSettings.lineHeight + 0.1) * 10) / 10
                      ),
                    })
                  }
                  style={[styles.stepBtn, { borderColor: palette.border }]}
                >
                  <Plus size={16} color={palette.text} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.stepperRow}>
              <Text style={[styles.stepperLabel, { color: palette.text }]}>
                Remove Paragraph Indent
              </Text>
              <Switch
                value={readerSettings.removeIndent}
                onValueChange={(val) => updateReaderSettings({ removeIndent: val })}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* In-Book AI Chat Modal */}
      <Modal
        visible={chatOpen}
        animationType="slide"
        onRequestClose={() => setChatOpen(false)}
      >
        <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
          <View
            style={[
              styles.chatModalHeader,
              { borderBottomColor: palette.border, backgroundColor: palette.surface },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={[styles.sheetTitle, { color: palette.text }]}>
                Ask about {book.title}
              </Text>
              <Text style={{ fontSize: 11, color: palette.textMuted }}>
                {spoilerFree
                  ? `Spoiler-Free · up to Section ${chapterIndex + 1}`
                  : 'Full book context'}
              </Text>
            </View>

            <TouchableOpacity
              onPress={() => setSpoilerFree((v) => !v)}
              style={[
                styles.chatHeaderBtn,
                {
                  backgroundColor: spoilerFree ? palette.accentSoft : palette.surfaceAlt,
                  borderColor: palette.border,
                },
              ]}
            >
              {spoilerFree ? (
                <EyeOff size={15} color={palette.text} />
              ) : (
                <Eye size={15} color={palette.textMuted} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                setChatSessionId(null);
                setChatMessages([]);
              }}
              style={[
                styles.chatHeaderBtn,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
              ]}
            >
              <Plus size={16} color={palette.text} />
            </TouchableOpacity>

            <TouchableOpacity onPress={() => setChatOpen(false)} style={{ padding: 6 }}>
              <X size={20} color={palette.text} />
            </TouchableOpacity>
          </View>

          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <FlatList
              ref={chatListRef}
              data={chatMessages}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.bookChatList}
              ListEmptyComponent={
                <View style={styles.bookChatEmpty}>
                  <Sparkles size={20} color={palette.textMuted} />
                  <Text style={[styles.bookChatEmptyText, { color: palette.textMuted }]}>
                    Ask about characters, themes, or passages in this book. Tap any [1] citation to jump directly to that section.
                  </Text>
                </View>
              }
              renderItem={({ item }) =>
                item.role === 'user' ? (
                  <View style={{ alignItems: 'flex-end' }}>
                    <View
                      style={[
                        styles.bookChatUserBubble,
                        { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                      ]}
                    >
                      <Text style={{ color: palette.text, fontSize: 15, lineHeight: 21 }}>
                        {item.content}
                      </Text>
                    </View>
                  </View>
                ) : (
                  <MarkdownLite
                    content={item.content}
                    palette={palette}
                    citations={item.citations}
                    onPressCitation={(c: ChatCitation) => {
                      setChatOpen(false);
                      jumpToChapter(c.chapter_index, 0);
                    }}
                  />
                )
              }
              ListFooterComponent={
                chatLoading ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 }}>
                    <ActivityIndicator size="small" color={palette.textMuted} />
                    <Text style={{ color: palette.textMuted, fontSize: 13 }}>Searching book…</Text>
                  </View>
                ) : undefined
              }
            />

            <View style={styles.bookChatComposerWrap}>
              <View
                style={[
                  styles.bookChatComposer,
                  { backgroundColor: palette.surface, borderColor: palette.border },
                ]}
              >
                <TextInput
                  value={chatInput}
                  onChangeText={setChatInput}
                  placeholder="Ask about this book…"
                  placeholderTextColor={palette.textMuted}
                  multiline
                  style={[styles.bookChatInput, { color: palette.text }]}
                />
                <TouchableOpacity
                  onPress={handleSendBookChat}
                  disabled={!chatInput.trim() || chatLoading}
                  style={[
                    styles.bookChatSend,
                    {
                      backgroundColor:
                        chatInput.trim() && !chatLoading ? palette.accent : palette.surfaceAlt,
                    },
                  ]}
                >
                  <ArrowUp
                    size={17}
                    color={
                      chatInput.trim() && !chatLoading ? palette.accentText : palette.textMuted
                    }
                  />
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  missingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  missingTitle: { fontSize: 18, fontWeight: '700' },
  backPill: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  topIconBtn: {
    padding: 6,
    borderRadius: 8,
  },
  topTitleWrap: {
    flex: 1,
    paddingHorizontal: 4,
  },
  topBookTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  topChapter: {
    fontSize: 11,
    marginTop: 1,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  loaderWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pdfFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 12,
  },
  pdfTitle: { fontSize: 18, fontWeight: '700', textAlign: 'center' },
  pdfSub: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  pdfOpenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 6,
  },
  pdfOpenText: { fontSize: 14, fontWeight: '600' },
  selectionBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  selectionTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  selectionPreview: {
    flex: 1,
    fontSize: 12,
    fontStyle: 'italic',
  },
  swatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  swatch: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
  },
  selChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginLeft: 'auto',
  },
  selChipText: { fontSize: 12, fontWeight: '600' },
  selectionActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  selActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
  },
  selActionText: { fontSize: 12, fontWeight: '600' },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    gap: 8,
  },
  navBtn: {
    padding: 6,
  },
  progressCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
  },
  progressLabel: {
    fontSize: 11,
    fontWeight: '500',
  },
  progressTrack: {
    width: '100%',
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 40,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: { fontSize: 16, fontWeight: '700' },
  quotePreview: {
    fontSize: 13,
    lineHeight: 19,
    padding: 10,
    borderRadius: 10,
    borderLeftWidth: 3,
    marginBottom: 12,
    fontStyle: 'italic',
  },
  noteInput: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    minHeight: 84,
    textAlignVertical: 'top',
    fontSize: 14,
    marginBottom: 12,
  },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontSize: 14, fontWeight: '600' },
  lookupLoader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 26,
    justifyContent: 'center',
  },
  lookupError: { fontSize: 14, textAlign: 'center', paddingVertical: 20 },
  dictHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 10 },
  dictWord: { fontSize: 20, fontWeight: '700' },
  dictPhonetic: { fontSize: 14 },
  dictPos: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  dictDef: { fontSize: 14, lineHeight: 21 },
  dictExample: { fontSize: 13, fontStyle: 'italic', marginTop: 2, paddingLeft: 10 },
  wikiTop: { flexDirection: 'row', gap: 12, marginBottom: 10 },
  wikiDesc: { fontSize: 13, marginTop: 2 },
  wikiThumb: { width: 64, height: 64, borderRadius: 8 },
  wikiExtract: { fontSize: 14, lineHeight: 22, marginBottom: 14 },
  wikiLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
  },
  tocRow: {
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
  },
  tocText: { fontSize: 14, lineHeight: 20 },
  searchInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 10,
  },
  emptySheetText: { fontSize: 14, textAlign: 'center', paddingVertical: 24 },
  searchHit: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  searchHitChapter: { fontSize: 11, fontWeight: '600' },
  searchHitText: { fontSize: 13, lineHeight: 19 },
  bmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bmTitle: { fontSize: 14, fontWeight: '600' },
  bmMeta: { fontSize: 11, marginTop: 2 },
  settingLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: 4,
  },
  pillRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  settingPill: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
  },
  stepperLabel: { fontSize: 14, fontWeight: '500' },
  stepperControls: { flexDirection: 'row', gap: 8 },
  stepBtn: {
    width: 36,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  chatHeaderBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookChatList: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 16,
    flexGrow: 1,
  },
  bookChatEmpty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingTop: 60,
    gap: 10,
  },
  bookChatEmptyText: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  bookChatUserBubble: {
    maxWidth: '86%',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bookChatComposerWrap: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 18,
  },
  bookChatComposer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderWidth: 1,
    borderRadius: 20,
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 6,
    gap: 8,
  },
  bookChatInput: {
    flex: 1,
    fontSize: 15,
    maxHeight: 100,
    paddingVertical: 6,
  },
  bookChatSend: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
