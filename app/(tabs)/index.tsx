import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  BookOpen,
  Clock,
  Flame,
  FolderPlus,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import {
  createCollection,
  deleteCollection,
  toggleBookInCollection,
} from '../../src/db/database';
import { importSampleBook, pickAndImportBook } from '../../src/services/bookImporter';
import { getLanSyncPairing, syncWithDesktop } from '../../src/services/lanSyncClient';
import { useAppStore } from '../../src/stores/appStore';
import type { Book } from '../../src/types';

const GNORIL_LOGO = require('../../assets/images/icon.png');

function formatTimeLeft(book: Book): string {
  if (!book.total_words) return '';
  const remainingWords = Math.max(0, book.total_words * (1 - (book.progress_percent || 0) / 100));
  const mins = Math.round(remainingWords / 250);
  if (mins <= 1) return '<1m left';
  if (mins < 60) return `~${mins}m left`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `~${h}h ${m}m left` : `~${h}h left`;
}

export default function LibraryScreen() {
  const router = useRouter();
  const palette = useAppStore((s) => s.palette);
  const books = useAppStore((s) => s.books);
  const collections = useAppStore((s) => s.collections);
  const stats = useAppStore((s) => s.stats);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);
  const removeBook = useAppStore((s) => s.removeBook);

  const [importing, setImporting] = useState(false);
  const [paired, setPaired] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState('');
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(null);
  const [newColOpen, setNewColOpen] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [manageBook, setManageBook] = useState<Book | null>(null);

  useFocusEffect(
    useCallback(() => {
      refreshLibrary();
      void getLanSyncPairing().then((p) => setPaired(Boolean(p)));
    }, [refreshLibrary])
  );

  const handleQuickSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await syncWithDesktop();
      refreshLibrary();
      if (res.downloadedBooks > 0 || res.uploadedBooks > 0) {
        Alert.alert(
          'Synced',
          `${res.downloadedBooks} downloaded, ${res.uploadedBooks} uploaded.`
        );
      }
    } catch (err: any) {
      Alert.alert('Sync failed', err?.message || 'Could not reach Desktop on Wi-Fi.');
    } finally {
      setSyncing(false);
    }
  };

  const handleImport = async () => {
    try {
      setImporting(true);
      const added = await pickAndImportBook();
      if (added) {
        refreshLibrary();
      }
    } catch (err: any) {
      Alert.alert('Import failed', err?.message || 'Could not import book.');
    } finally {
      setImporting(false);
    }
  };

  const handleLoadSample = () => {
    const book = importSampleBook();
    refreshLibrary();
    router.push({ pathname: '/reader/[id]', params: { id: book.id } });
  };

  const handleCreateCollection = () => {
    const name = newColName.trim();
    if (!name) return;
    createCollection(name);
    setNewColName('');
    setNewColOpen(false);
    refreshLibrary();
  };

  const lastReadBook = books[0] || null;

  const filteredBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const activeCol = collections.find((c) => c.id === activeCollectionId);
    return books.filter((b) => {
      if (activeCol && !activeCol.book_ids.includes(b.id)) return false;
      if (!q) return true;
      return b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q);
    });
  }, [books, collections, activeCollectionId, search]);

  const openBook = (book: Book) => {
    router.push({ pathname: '/reader/[id]', params: { id: book.id } });
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      {/* Top Header */}
      <View style={[styles.header, { borderBottomColor: palette.border }]}>
        <View style={styles.brandRow}>
          <Image
            source={GNORIL_LOGO}
            style={[styles.brandLogo, { tintColor: palette.text }]}
            resizeMode="contain"
          />
          <Text style={[styles.brand, { color: palette.text }]}>gnoril</Text>
          {stats.currentStreak > 0 && (
            <View style={[styles.streakPill, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
              <Flame size={12} color="#f59e0b" />
              <Text style={[styles.streakText, { color: palette.text }]}>{stats.currentStreak}d</Text>
            </View>
          )}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {paired && (
            <TouchableOpacity
              onPress={handleQuickSync}
              disabled={syncing}
              style={{
                width: 34,
                height: 34,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: palette.border,
                backgroundColor: palette.surface,
                alignItems: 'center',
                justifyContent: 'center',
              }}
              accessibilityLabel="Sync with Desktop"
            >
              {syncing ? (
                <ActivityIndicator size="small" color={palette.textMuted} />
              ) : (
                <RefreshCw size={15} color={palette.text} />
              )}
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={handleImport}
            disabled={importing}
            style={[styles.importBtn, { backgroundColor: palette.accent }]}
          >
            {importing ? (
              <ActivityIndicator size="small" color={palette.accentText} />
            ) : (
              <>
                <Plus size={15} color={palette.accentText} />
                <Text style={[styles.importText, { color: palette.accentText }]}>Import</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {books.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <BookOpen size={36} color={palette.textMuted} />
            <Text style={[styles.emptyTitle, { color: palette.text }]}>Your local library is empty</Text>
            <Text style={[styles.emptySub, { color: palette.textMuted }]}>
              Import an EPUB or PDF from your device — everything stays stored locally on your phone.
            </Text>
            <View style={styles.emptyActions}>
              <TouchableOpacity
                onPress={handleImport}
                style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
              >
                <Plus size={16} color={palette.accentText} />
                <Text style={[styles.primaryBtnText, { color: palette.accentText }]}>Import EPUB / PDF</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleLoadSample}
                style={[styles.secondaryBtn, { borderColor: palette.border, backgroundColor: palette.surfaceAlt }]}
              >
                <Sparkles size={15} color={palette.text} />
                <Text style={[styles.secondaryBtnText, { color: palette.text }]}>Try Sample Book</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <>
            {/* Reading Stats Strip */}
            <View style={styles.statsRow}>
              <View style={[styles.statBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Flame size={14} color="#f59e0b" />
                <Text style={[styles.statVal, { color: palette.text }]}>{stats.currentStreak}d</Text>
                <Text style={[styles.statLbl, { color: palette.textMuted }]}>Streak</Text>
              </View>
              <View style={[styles.statBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Clock size={14} color={palette.textMuted} />
                <Text style={[styles.statVal, { color: palette.text }]}>{stats.totalMinutes}m</Text>
                <Text style={[styles.statLbl, { color: palette.textMuted }]}>Read</Text>
              </View>
              <View style={[styles.statBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <BookOpen size={14} color={palette.textMuted} />
                <Text style={[styles.statVal, { color: palette.text }]}>{books.length}</Text>
                <Text style={[styles.statLbl, { color: palette.textMuted }]}>Books</Text>
              </View>
            </View>

            {/* Continue Reading Card */}
            {lastReadBook && (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => openBook(lastReadBook)}
                style={[styles.continueCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <View style={styles.continueTop}>
                  {lastReadBook.cover_uri ? (
                    <Image source={{ uri: lastReadBook.cover_uri }} style={styles.continueCover} />
                  ) : (
                    <View style={[styles.continueCoverFallback, { backgroundColor: palette.surfaceAlt }]}>
                      <BookOpen size={22} color={palette.textMuted} />
                    </View>
                  )}
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={[styles.kicker, { color: palette.textMuted }]}>CONTINUE READING</Text>
                    <Text style={[styles.continueTitle, { color: palette.text }]} numberOfLines={2}>
                      {lastReadBook.title}
                    </Text>
                    <Text style={[styles.continueAuthor, { color: palette.textMuted }]} numberOfLines={1}>
                      {lastReadBook.author}
                    </Text>
                  </View>
                  <View style={[styles.playCircle, { backgroundColor: palette.accent }]}>
                    <Play size={14} color={palette.accentText} fill={palette.accentText} />
                  </View>
                </View>

                {!!lastReadBook.last_snippet && (
                  <Text style={[styles.continueSnippet, { color: palette.textMuted }]} numberOfLines={3}>
                    “{lastReadBook.last_snippet.trim()}”
                  </Text>
                )}

                <View style={styles.progressRow}>
                  <View style={[styles.progressTrack, { backgroundColor: palette.surfaceAlt }]}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          backgroundColor: palette.accent,
                          width: `${Math.max(2, Math.min(100, lastReadBook.progress_percent || 0))}%`,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.progressMeta, { color: palette.textMuted }]}>
                    {Math.round(lastReadBook.progress_percent || 0)}%
                    {formatTimeLeft(lastReadBook) ? ` · ${formatTimeLeft(lastReadBook)}` : ''}
                  </Text>
                </View>
              </TouchableOpacity>
            )}

            {/* Search Input */}
            <View style={[styles.searchBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Search size={15} color={palette.textMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search library by title or author…"
                placeholderTextColor={palette.textMuted}
                style={[styles.searchInput, { color: palette.text }]}
              />
              {!!search && (
                <TouchableOpacity onPress={() => setSearch('')}>
                  <X size={15} color={palette.textMuted} />
                </TouchableOpacity>
              )}
            </View>

            {/* Collections Bar */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.collectionsRow}
            >
              <TouchableOpacity
                onPress={() => setActiveCollectionId(null)}
                style={[
                  styles.colPill,
                  {
                    backgroundColor: activeCollectionId === null ? palette.accent : palette.surface,
                    borderColor: activeCollectionId === null ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.colPillText,
                    { color: activeCollectionId === null ? palette.accentText : palette.text },
                  ]}
                >
                  All ({books.length})
                </Text>
              </TouchableOpacity>

              {collections.map((c) => {
                const active = activeCollectionId === c.id;
                return (
                  <TouchableOpacity
                    key={c.id}
                    onPress={() => setActiveCollectionId(active ? null : c.id)}
                    onLongPress={() =>
                      Alert.alert('Delete Collection', `Delete "${c.name}"?`, [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete',
                          style: 'destructive',
                          onPress: () => {
                            if (activeCollectionId === c.id) setActiveCollectionId(null);
                            deleteCollection(c.id);
                            refreshLibrary();
                          },
                        },
                      ])
                    }
                    style={[
                      styles.colPill,
                      {
                        backgroundColor: active ? palette.accent : palette.surface,
                        borderColor: active ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.colPillText, { color: active ? palette.accentText : palette.text }]}>
                      {c.name} ({c.book_ids.length})
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                onPress={() => setNewColOpen(true)}
                style={[styles.colPill, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
              >
                <FolderPlus size={13} color={palette.textMuted} />
                <Text style={[styles.colPillText, { color: palette.textMuted }]}>New</Text>
              </TouchableOpacity>
            </ScrollView>

            {/* Book Grid */}
            <View style={styles.grid}>
              {filteredBooks.map((book) => (
                <TouchableOpacity
                  key={book.id}
                  activeOpacity={0.85}
                  onPress={() => openBook(book)}
                  onLongPress={() => setManageBook(book)}
                  style={[styles.bookCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
                >
                  {book.cover_uri ? (
                    <Image source={{ uri: book.cover_uri }} style={styles.bookCover} resizeMode="cover" />
                  ) : (
                    <View style={[styles.bookCoverFallback, { backgroundColor: palette.surfaceAlt }]}>
                      <BookOpen size={26} color={palette.textMuted} />
                      <Text style={[styles.bookBadge, { color: palette.textMuted }]}>
                        {book.file_type.toUpperCase()}
                      </Text>
                    </View>
                  )}
                  <View style={styles.bookInfo}>
                    <Text style={[styles.bookTitle, { color: palette.text }]} numberOfLines={2}>
                      {book.title}
                    </Text>
                    <Text style={[styles.bookAuthor, { color: palette.textMuted }]} numberOfLines={1}>
                      {book.author}
                    </Text>
                    <View style={styles.bookProgressWrap}>
                      <View style={[styles.miniTrack, { backgroundColor: palette.surfaceAlt }]}>
                        <View
                          style={[
                            styles.miniFill,
                            {
                              backgroundColor: palette.accent,
                              width: `${Math.min(100, book.progress_percent || 0)}%`,
                            },
                          ]}
                        />
                      </View>
                      <Text style={[styles.miniPct, { color: palette.textMuted }]}>
                        {Math.round(book.progress_percent || 0)}%
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}
      </ScrollView>

      {/* New Collection Modal */}
      <Modal visible={newColOpen} transparent animationType="fade" onRequestClose={() => setNewColOpen(false)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setNewColOpen(false)}>
          <Pressable style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>New Collection</Text>
            <TextInput
              autoFocus
              value={newColName}
              onChangeText={setNewColName}
              placeholder="e.g. Philosophy, Engineering…"
              placeholderTextColor={palette.textMuted}
              onSubmitEditing={handleCreateCollection}
              style={[
                styles.modalInput,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
              ]}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity onPress={() => setNewColOpen(false)} style={styles.modalBtn}>
                <Text style={{ color: palette.textMuted, fontWeight: '500' }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleCreateCollection}
                style={[styles.modalPrimaryBtn, { backgroundColor: palette.accent }]}
              >
                <Text style={{ color: palette.accentText, fontWeight: '600' }}>Create</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Book Long-Press Action Modal */}
      <Modal visible={Boolean(manageBook)} transparent animationType="fade" onRequestClose={() => setManageBook(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setManageBook(null)}>
          {manageBook && (
            <Pressable style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]} numberOfLines={2}>
                {manageBook.title}
              </Text>
              {collections.length > 0 && (
                <View style={{ gap: 8, marginTop: 4 }}>
                  <Text style={[styles.kicker, { color: palette.textMuted }]}>COLLECTIONS</Text>
                  {collections.map((c) => {
                    const checked = c.book_ids.includes(manageBook.id);
                    return (
                      <TouchableOpacity
                        key={c.id}
                        onPress={() => {
                          toggleBookInCollection(c.id, manageBook.id);
                          refreshLibrary();
                        }}
                        style={[
                          styles.colCheckRow,
                          {
                            borderColor: checked ? palette.accent : palette.border,
                            backgroundColor: checked ? palette.accentSoft : 'transparent',
                          },
                        ]}
                      >
                        <Text style={{ color: palette.text, fontSize: 14 }}>{c.name}</Text>
                        <Text style={{ color: palette.textMuted, fontSize: 12 }}>
                          {checked ? 'Added' : 'Add'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              <TouchableOpacity
                onPress={() => {
                  const target = manageBook;
                  setManageBook(null);
                  Alert.alert('Remove Book', `Delete "${target.title}" and its local highlights?`, [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Delete', style: 'destructive', onPress: () => removeBook(target) },
                  ]);
                }}
                style={[styles.deleteRow, { borderColor: palette.border }]}
              >
                <Trash2 size={15} color={palette.danger} />
                <Text style={{ color: palette.danger, fontWeight: '600', fontSize: 14 }}>Delete Book</Text>
              </TouchableOpacity>
            </Pressable>
          )}
        </Pressable>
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
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandLogo: { width: 32, height: 32 },
  brand: { fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  streakPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  streakText: { fontSize: 12, fontWeight: '600' },
  importBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
  },
  importText: { fontSize: 13, fontWeight: '600' },
  scrollContent: { padding: 16, gap: 16, paddingBottom: 40 },
  emptyCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 28,
    alignItems: 'center',
    gap: 10,
    marginTop: 28,
  },
  emptyTitle: { fontSize: 18, fontWeight: '700', textAlign: 'center' },
  emptySub: { fontSize: 14, textAlign: 'center', lineHeight: 20, marginBottom: 8 },
  emptyActions: { width: '100%', gap: 10 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 12,
  },
  primaryBtnText: { fontSize: 14, fontWeight: '700' },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  secondaryBtnText: { fontSize: 14, fontWeight: '600' },
  statsRow: { flexDirection: 'row', gap: 10 },
  statBox: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 11,
    alignItems: 'center',
    gap: 2,
  },
  statVal: { fontSize: 16, fontWeight: '700' },
  statLbl: { fontSize: 11 },
  continueCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 12,
  },
  continueTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  continueCover: { width: 52, height: 74, borderRadius: 8 },
  continueCoverFallback: {
    width: 52,
    height: 74,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kicker: { fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  continueTitle: { fontSize: 16, fontWeight: '700', lineHeight: 21 },
  continueAuthor: { fontSize: 13 },
  playCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  continueSnippet: { fontSize: 13, lineHeight: 19, fontStyle: 'italic' },
  progressRow: { gap: 6 },
  progressTrack: { height: 5, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3 },
  progressMeta: { fontSize: 11, fontWeight: '500' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  searchInput: { flex: 1, fontSize: 14, padding: 0 },
  collectionsRow: { gap: 8, paddingVertical: 2 },
  colPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  colPillText: { fontSize: 12, fontWeight: '600' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  bookCard: {
    width: '48%',
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  bookCover: { width: '100%', height: 170 },
  bookCoverFallback: {
    width: '100%',
    height: 170,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  bookBadge: { fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  bookInfo: { padding: 10, gap: 3 },
  bookTitle: { fontSize: 13, fontWeight: '700', lineHeight: 17 },
  bookAuthor: { fontSize: 11 },
  bookProgressWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  miniTrack: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  miniFill: { height: '100%', borderRadius: 2 },
  miniPct: { fontSize: 10, fontWeight: '600' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 18,
    gap: 14,
  },
  modalTitle: { fontSize: 16, fontWeight: '700' },
  modalInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  modalBtn: { paddingHorizontal: 12, paddingVertical: 8 },
  modalPrimaryBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8 },
  colCheckRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  deleteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: 1,
    paddingTop: 14,
    marginTop: 4,
  },
});
