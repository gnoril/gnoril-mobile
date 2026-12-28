import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  ArrowUp,
  BookOpen,
  Check,
  Eye,
  EyeOff,
  History,
  Plus,
  Trash2,
  X,
} from 'lucide-react-native';
import {
  GLOBAL_CHAT_BOOK_ID,
  createChatSession,
  deleteChatSession,
  insertChatMessage,
  listChatMessages,
  listChatSessions,
} from '../../src/db/database';
import { askGnoril } from '../../src/services/aiAgent';
import { useAppStore } from '../../src/stores/appStore';
import { MarkdownLite } from '../../src/components/MarkdownLite';
import type { ChatCitation, ChatMessage, ChatSession } from '../../src/types';

const GNORIL_LOGO_DARK = require('../../assets/images/gnoril.png');
const GNORIL_LOGO_LIGHT = require('../../assets/images/gnoril-light.png');

export default function ChatScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = useAppStore((s) => s.palette);
  const theme = useAppStore((s) => s.theme);
  const books = useAppStore((s) => s.books);
  const llmSettings = useAppStore((s) => s.llmSettings);

  const [mode, setMode] = useState<'chat' | 'research'>('chat');
  const [spoilerFree, setSpoilerFree] = useState(false);
  const [scopedBookIds, setScopedBookIds] = useState<string[]>([]);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [activeCitation, setActiveCitation] = useState<ChatCitation | null>(null);

  const listRef = useRef<FlatList<ChatMessage>>(null);

  const loadSessionsForMode = useCallback((targetMode: 'chat' | 'research') => {
    const list = listChatSessions(GLOBAL_CHAT_BOOK_ID, targetMode);
    setSessions(list);
    if (list.length > 0) {
      setActiveSessionId(list[0].id);
      setMessages(listChatMessages(list[0].id));
    } else {
      setActiveSessionId(null);
      setMessages([]);
    }
  }, []);

  useEffect(() => {
    loadSessionsForMode(mode);
  }, [mode, loadSessionsForMode]);

  const handleNewSession = () => {
    setActiveSessionId(null);
    setMessages([]);
    setInput('');
  };

  const handleSelectSession = (session: ChatSession) => {
    setActiveSessionId(session.id);
    setMessages(listChatMessages(session.id));
    setHistoryOpen(false);
  };

  const handleDeleteSession = (sessionId: string) => {
    deleteChatSession(sessionId);
    const next = listChatSessions(GLOBAL_CHAT_BOOK_ID, mode);
    setSessions(next);
    if (activeSessionId === sessionId) {
      if (next.length > 0) {
        setActiveSessionId(next[0].id);
        setMessages(listChatMessages(next[0].id));
      } else {
        setActiveSessionId(null);
        setMessages([]);
      }
    }
  };

  const toggleBookScope = (bookId: string) => {
    setScopedBookIds((prev) =>
      prev.includes(bookId) ? prev.filter((id) => id !== bookId) : [...prev, bookId]
    );
  };

  const handleSend = async () => {
    const text = input.trim();
    if (!text || loading) return;

    let sessionId = activeSessionId;
    if (!sessionId) {
      const created = createChatSession(GLOBAL_CHAT_BOOK_ID, mode, text);
      sessionId = created.id;
      setActiveSessionId(created.id);
      setSessions(listChatSessions(GLOBAL_CHAT_BOOK_ID, mode));
    }

    const userMsg = insertChatMessage(sessionId, 'user', text, []);
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));

    try {
      const result = await askGnoril({
        query: text,
        bookId: GLOBAL_CHAT_BOOK_ID,
        mode,
        spoilerFree,
        scopedBookIds: scopedBookIds.length > 0 ? scopedBookIds : undefined,
        history: messages,
        llm: llmSettings,
      });

      const assistantMsg = insertChatMessage(
        sessionId,
        'assistant',
        result.content || 'No response received.',
        result.citations
      );
      setMessages((prev) => [...prev, assistantMsg]);
      setSessions(listChatSessions(GLOBAL_CHAT_BOOK_ID, mode));
    } catch (err: any) {
      const errMsg = insertChatMessage(
        sessionId,
        'assistant',
        `Could not reach your AI provider.\n\n${err?.message || 'Check your API key, base URL, and model in Settings.'}`,
        []
      );
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setLoading(false);
      requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
    }
  };

  const openCitationInReader = (citation: ChatCitation) => {
    setActiveCitation(null);
    router.push({
      pathname: '/reader/[id]',
      params: {
        id: citation.book_id,
        chapter: String(citation.chapter_index),
      },
    });
  };

  const needsApiKey =
    !llmSettings.apiKey &&
    !llmSettings.baseUrl.includes('localhost') &&
    !llmSettings.baseUrl.includes('127.0.0.1');

  const sheetBottom = Math.max(insets.bottom, 16) + 20;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      {/* Minimal Header */}
      <View style={styles.header}>
        <View style={styles.modeRow}>
          {(['chat', 'research'] as const).map((m) => {
            const active = mode === m;
            return (
              <TouchableOpacity
                key={m}
                onPress={() => setMode(m)}
                hitSlop={8}
                style={styles.modeTab}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Text
                    style={[
                      styles.modeText,
                      {
                        color: active ? palette.text : palette.textMuted,
                        fontWeight: active ? '700' : '500',
                      },
                    ]}
                  >
                    {m === 'chat' ? 'Chat' : 'Research'}
                  </Text>
                  {m === 'research' && (
                    <View
                      style={{
                        paddingHorizontal: 5,
                        paddingVertical: 1,
                        borderRadius: 999,
                        backgroundColor: palette.surfaceAlt,
                        borderWidth: 1,
                        borderColor: palette.border,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 8,
                          fontWeight: '700',
                          letterSpacing: 0.4,
                          color: palette.textMuted,
                          textTransform: 'uppercase',
                        }}
                      >
                        Preview
                      </Text>
                    </View>
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={() => setSpoilerFree((v) => !v)}
            hitSlop={8}
            style={styles.iconBtn}
            accessibilityLabel="Toggle spoiler-free mode"
          >
            {spoilerFree ? (
              <EyeOff size={18} color={palette.text} />
            ) : (
              <Eye size={18} color={palette.textMuted} />
            )}
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setHistoryOpen(true)}
            hitSlop={8}
            style={styles.iconBtn}
            accessibilityLabel="Session history"
          >
            <History size={18} color={palette.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleNewSession}
            hitSlop={8}
            style={styles.iconBtn}
            accessibilityLabel="New session"
          >
            <Plus size={20} color={palette.text} />
          </TouchableOpacity>
        </View>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 84 : 0}
      >
        {messages.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Image
              source={theme === 'dark' ? GNORIL_LOGO_LIGHT : GNORIL_LOGO_DARK}
              style={[styles.emptyLogo, { tintColor: palette.text }]}
              resizeMode="contain"
            />
            <Text style={[styles.emptyTitle, { color: palette.text }]}>
              {mode === 'research' ? 'Research your library' : 'Ask your library'}
            </Text>
            {(spoilerFree || scopedBookIds.length > 0) && (
              <Text style={[styles.emptyMeta, { color: palette.textMuted }]}>
                {[
                  scopedBookIds.length > 0
                    ? `${scopedBookIds.length} ${scopedBookIds.length === 1 ? 'book' : 'books'} selected`
                    : null,
                  spoilerFree ? 'Spoiler-free' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            )}
            {needsApiKey && (
              <TouchableOpacity
                onPress={() => router.push('/(tabs)/settings')}
                style={styles.setupLink}
              >
                <Text style={[styles.setupLinkText, { color: palette.textMuted }]}>
                  Add your API key in Settings →
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.messagesList}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            renderItem={({ item }) => {
              if (item.role === 'user') {
                return (
                  <View style={styles.userRow}>
                    <View
                      style={[
                        styles.userBubble,
                        { backgroundColor: palette.surfaceAlt },
                      ]}
                    >
                      <Text style={[styles.userText, { color: palette.text }]}>
                        {item.content}
                      </Text>
                    </View>
                  </View>
                );
              }
              return (
                <View style={styles.assistantBlock}>
                  <MarkdownLite
                    content={item.content}
                    palette={palette}
                    citations={item.citations}
                    onPressCitation={setActiveCitation}
                  />
                </View>
              );
            }}
            ListFooterComponent={
              loading ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator size="small" color={palette.textMuted} />
                  <Text style={[styles.loadingText, { color: palette.textMuted }]}>
                    {mode === 'research' ? 'Researching…' : 'Thinking…'}
                  </Text>
                </View>
              ) : undefined
            }
          />
        )}

        {/* Minimal Composer */}
        <View style={styles.composerOuter}>
          <View
            style={[
              styles.composerBox,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            {books.length > 0 && (
              <TouchableOpacity
                onPress={() => setScopeOpen(true)}
                hitSlop={6}
                style={styles.scopeBtn}
                accessibilityLabel="Filter books"
              >
                <BookOpen
                  size={17}
                  color={scopedBookIds.length > 0 ? palette.text : palette.textMuted}
                />
                {scopedBookIds.length > 0 && (
                  <Text style={[styles.scopeBadge, { color: palette.text }]}>
                    {scopedBookIds.length}
                  </Text>
                )}
              </TouchableOpacity>
            )}

            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder={mode === 'research' ? 'Research across books…' : 'Message…'}
              placeholderTextColor={palette.textMuted}
              style={[styles.composerInput, { color: palette.text }]}
              multiline
              maxLength={1500}
              editable={!loading}
              onSubmitEditing={() => {
                if (Platform.OS !== 'ios') handleSend();
              }}
            />

            <TouchableOpacity
              onPress={handleSend}
              disabled={!input.trim() || loading}
              style={[
                styles.sendBtn,
                {
                  backgroundColor:
                    input.trim() && !loading ? palette.accent : 'transparent',
                },
              ]}
              accessibilityLabel="Send message"
            >
              <ArrowUp
                size={18}
                color={input.trim() && !loading ? palette.accentText : palette.textMuted}
              />
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* Book Scope Sheet */}
      <Modal
        visible={scopeOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setScopeOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
                paddingBottom: sheetBottom,
              },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>Books in scope</Text>
              <TouchableOpacity onPress={() => setScopeOpen(false)} style={styles.closeBtn}>
                <X size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 360 }}>
              <TouchableOpacity
                onPress={() => setScopedBookIds([])}
                style={[styles.scopeRow, { borderBottomColor: palette.border }]}
              >
                <Text style={[styles.scopeRowText, { color: palette.text }]}>
                  All books ({books.length})
                </Text>
                {scopedBookIds.length === 0 && <Check size={16} color={palette.text} />}
              </TouchableOpacity>

              {books.map((b) => {
                const selected = scopedBookIds.includes(b.id);
                return (
                  <TouchableOpacity
                    key={b.id}
                    onPress={() => toggleBookScope(b.id)}
                    style={[styles.scopeRow, { borderBottomColor: palette.border }]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.scopeRowText, { color: palette.text, flex: 1 }]}
                    >
                      {b.title}
                    </Text>
                    {selected && <Check size={16} color={palette.text} />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* History Modal */}
      <Modal
        visible={historyOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setHistoryOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
                paddingBottom: sheetBottom,
              },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>
                {mode === 'research' ? 'Research History' : 'Chat History'}
              </Text>
              <TouchableOpacity onPress={() => setHistoryOpen(false)} style={styles.closeBtn}>
                <X size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            {sessions.length === 0 ? (
              <Text style={[styles.emptySheetText, { color: palette.textMuted }]}>
                No saved sessions yet.
              </Text>
            ) : (
              <ScrollView style={{ maxHeight: 380 }}>
                {sessions.map((s) => {
                  const active = s.id === activeSessionId;
                  return (
                    <View
                      key={s.id}
                      style={[
                        styles.historyRow,
                        {
                          backgroundColor: active ? palette.surfaceAlt : 'transparent',
                          borderBottomColor: palette.border,
                        },
                      ]}
                    >
                      <TouchableOpacity
                        style={{ flex: 1 }}
                        onPress={() => handleSelectSession(s)}
                      >
                        <Text
                          numberOfLines={1}
                          style={[styles.historyTitle, { color: palette.text }]}
                        >
                          {s.title}
                        </Text>
                        <Text style={[styles.historyMeta, { color: palette.textMuted }]}>
                          {new Date(s.updated_at).toLocaleDateString()}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeleteSession(s.id)}
                        style={{ padding: 6 }}
                      >
                        <Trash2 size={15} color={palette.textMuted} />
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Citation Passage Preview Modal */}
      <Modal
        visible={Boolean(activeCitation)}
        animationType="fade"
        transparent
        onRequestClose={() => setActiveCitation(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
                paddingBottom: sheetBottom,
              },
            ]}
          >
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text
                  numberOfLines={1}
                  style={[styles.sheetTitle, { color: palette.text }]}
                >
                  [{activeCitation?.index}] {activeCitation?.book_title}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.citationChapter, { color: palette.textMuted }]}
                >
                  {activeCitation?.chapter_name}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setActiveCitation(null)}
                style={styles.closeBtn}
              >
                <X size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.citationScroll}>
              <Text style={[styles.citationQuote, { color: palette.text }]}>
                {activeCitation?.text}
              </Text>
            </ScrollView>

            {activeCitation && (
              <TouchableOpacity
                onPress={() => openCitationInReader(activeCitation)}
                style={[styles.openReaderBtn, { backgroundColor: palette.accent }]}
              >
                <BookOpen size={16} color={palette.accentText} />
                <Text style={[styles.openReaderText, { color: palette.accentText }]}>
                  Open in Reader
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
  },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
  modeTab: {
    paddingVertical: 2,
  },
  modeText: {
    fontSize: 16,
    letterSpacing: -0.2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  iconBtn: {
    padding: 4,
  },
  emptyWrap: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
    gap: 8,
  },
  emptyLogo: {
    width: 64,
    height: 64,
    padding: 8,
    opacity: 0.85,
    marginBottom: 6,
  },
  emptyTitle: {
    fontSize: 21,
    fontWeight: '600',
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  emptyMeta: {
    fontSize: 12,
  },
  setupLink: {
    marginTop: 6,
    paddingVertical: 6,
  },
  setupLinkText: {
    fontSize: 13,
  },
  messagesList: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 20,
    gap: 20,
  },
  userRow: {
    alignItems: 'flex-end',
  },
  userBubble: {
    maxWidth: '84%',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  userText: {
    fontSize: 15,
    lineHeight: 22,
  },
  assistantBlock: {
    paddingHorizontal: 2,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  loadingText: {
    fontSize: 13,
  },
  composerOuter: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 14,
  },
  composerBox: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 24,
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 6,
    gap: 8,
  },
  scopeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingVertical: 7,
    paddingRight: 2,
  },
  scopeBadge: {
    fontSize: 11,
    fontWeight: '700',
  },
  composerInput: {
    flex: 1,
    fontSize: 15,
    lineHeight: 21,
    maxHeight: 110,
    paddingTop: Platform.OS === 'ios' ? 7 : 5,
    paddingBottom: Platform.OS === 'ios' ? 7 : 5,
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 32,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  closeBtn: {
    padding: 4,
  },
  emptySheetText: {
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 28,
  },
  scopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  scopeRowText: {
    fontSize: 14,
    fontWeight: '500',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
  },
  historyTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  historyMeta: {
    fontSize: 11,
    marginTop: 2,
  },
  citationChapter: {
    fontSize: 12,
    marginTop: 2,
  },
  citationScroll: {
    maxHeight: 280,
    marginBottom: 16,
  },
  citationQuote: {
    fontSize: 15,
    lineHeight: 23,
  },
  openReaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    paddingVertical: 12,
  },
  openReaderText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
