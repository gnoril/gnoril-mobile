import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Bookmark as BookmarkIcon, Highlighter, Search, Trash2, X } from 'lucide-react-native';
import {
  deleteAnnotation,
  deleteBookmark,
  listAnnotations,
  listBookmarks,
} from '../../src/db/database';
import { useAppStore } from '../../src/stores/appStore';
import type { Annotation, Bookmark } from '../../src/types';

export default function SavedScreen() {
  const router = useRouter();
  const palette = useAppStore((s) => s.palette);

  const [tab, setTab] = useState<'highlights' | 'bookmarks'>('highlights');
  const [search, setSearch] = useState('');
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);

  const reload = useCallback(() => {
    setAnnotations(listAnnotations());
    setBookmarks(listBookmarks());
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload])
  );

  const filteredAnnotations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return annotations;
    return annotations.filter(
      (a) =>
        a.text.toLowerCase().includes(q) ||
        a.note.toLowerCase().includes(q) ||
        (a.book_title || '').toLowerCase().includes(q)
    );
  }, [annotations, search]);

  const filteredBookmarks = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return bookmarks;
    return bookmarks.filter(
      (b) =>
        b.label.toLowerCase().includes(q) ||
        b.chapter_title.toLowerCase().includes(q) ||
        (b.book_title || '').toLowerCase().includes(q)
    );
  }, [bookmarks, search]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: palette.border }]}>
        <Text style={[styles.title, { color: palette.text }]}>Saved</Text>
        <View style={[styles.toggle, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
          <TouchableOpacity
            onPress={() => setTab('highlights')}
            style={[
              styles.toggleBtn,
              tab === 'highlights' && { backgroundColor: palette.surface },
            ]}
          >
            <Highlighter size={13} color={tab === 'highlights' ? palette.text : palette.textMuted} />
            <Text style={[styles.toggleText, { color: tab === 'highlights' ? palette.text : palette.textMuted }]}>
              Highlights
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setTab('bookmarks')}
            style={[
              styles.toggleBtn,
              tab === 'bookmarks' && { backgroundColor: palette.surface },
            ]}
          >
            <BookmarkIcon size={13} color={tab === 'bookmarks' ? palette.text : palette.textMuted} />
            <Text style={[styles.toggleText, { color: tab === 'bookmarks' ? palette.text : palette.textMuted }]}>
              Bookmarks
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.searchWrap}>
        <View style={[styles.searchBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Search size={15} color={palette.textMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={tab === 'highlights' ? 'Search highlights & notes…' : 'Search bookmarks…'}
            placeholderTextColor={palette.textMuted}
            style={[styles.searchInput, { color: palette.text }]}
          />
          {!!search && (
            <TouchableOpacity onPress={() => setSearch('')}>
              <X size={15} color={palette.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
        {tab === 'highlights' ? (
          filteredAnnotations.length === 0 ? (
            <View style={styles.empty}>
              <Highlighter size={28} color={palette.textMuted} />
              <Text style={[styles.emptyText, { color: palette.textMuted }]}>
                No highlights yet. Select text while reading any book to highlight or add a note.
              </Text>
            </View>
          ) : (
            filteredAnnotations.map((a) => (
              <TouchableOpacity
                key={a.id}
                activeOpacity={0.85}
                onPress={() =>
                  router.push({
                    pathname: '/reader/[id]',
                    params: {
                      id: a.book_id,
                      chapter: String(a.chapter_index),
                      quote: a.text.slice(0, 140),
                      chapterTitle: a.chapter_title || '',
                    },
                  })
                }
                style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.bookLabel, { color: palette.text }]} numberOfLines={1}>
                      {a.book_title || 'Book'}
                    </Text>
                    {!!a.chapter_title && (
                      <Text style={[styles.chapterLabel, { color: palette.textMuted }]} numberOfLines={1}>
                        {a.chapter_title}
                      </Text>
                    )}
                  </View>
                  <TouchableOpacity
                    onPress={() =>
                      Alert.alert('Delete Highlight', 'Remove this highlight?', [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete',
                          style: 'destructive',
                          onPress: () => {
                            deleteAnnotation(a.id);
                            reload();
                          },
                        },
                      ])
                    }
                    hitSlop={8}
                  >
                    <Trash2 size={15} color={palette.textMuted} />
                  </TouchableOpacity>
                </View>

                <View style={[styles.quoteBar, { borderLeftColor: a.color || '#f59e0b' }]}>
                  <Text style={[styles.quoteText, { color: palette.text }]}>“{a.text}”</Text>
                </View>

                {!!a.note && (
                  <Text style={[styles.noteText, { color: palette.textMuted }]}>Note: {a.note}</Text>
                )}
              </TouchableOpacity>
            ))
          )
        ) : filteredBookmarks.length === 0 ? (
          <View style={styles.empty}>
            <BookmarkIcon size={28} color={palette.textMuted} />
            <Text style={[styles.emptyText, { color: palette.textMuted }]}>
              No bookmarks yet. Tap the bookmark icon inside the reader to save your spot.
            </Text>
          </View>
        ) : (
          filteredBookmarks.map((bm) => (
            <TouchableOpacity
              key={bm.id}
              activeOpacity={0.85}
              onPress={() =>
                router.push({
                  pathname: '/reader/[id]',
                  params: {
                    id: bm.book_id,
                    chapter: String(bm.chapter_index),
                    scroll: String(bm.scroll_ratio),
                    bmProgress: String(bm.progress_percent || 0),
                    chapterTitle: bm.chapter_title || '',
                  },
                })
              }
              style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <View style={styles.cardHeader}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.bookLabel, { color: palette.text }]} numberOfLines={1}>
                    {bm.label || bm.chapter_title || 'Bookmark'}
                  </Text>
                  <Text style={[styles.chapterLabel, { color: palette.textMuted }]} numberOfLines={1}>
                    {bm.book_title || 'Book'} · {bm.chapter_title} · {Math.round(bm.progress_percent)}%
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    deleteBookmark(bm.id);
                    reload();
                  }}
                  hitSlop={8}
                >
                  <Trash2 size={15} color={palette.textMuted} />
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>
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
  },
  title: { fontSize: 20, fontWeight: '800' },
  toggle: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 10,
    borderWidth: 1,
    gap: 2,
  },
  toggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
  },
  toggleText: { fontSize: 12, fontWeight: '600' },
  searchWrap: { paddingHorizontal: 16, paddingTop: 12 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchInput: { flex: 1, fontSize: 14, padding: 0 },
  list: { padding: 16, gap: 12, paddingBottom: 40 },
  empty: { alignItems: 'center', paddingTop: 64, paddingHorizontal: 24, gap: 10 },
  emptyText: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  bookLabel: { fontSize: 14, fontWeight: '700' },
  chapterLabel: { fontSize: 12 },
  quoteBar: { borderLeftWidth: 3, paddingLeft: 10 },
  quoteText: { fontSize: 14, lineHeight: 21 },
  noteText: { fontSize: 13, lineHeight: 19 },
});
