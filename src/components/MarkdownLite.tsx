import React from 'react';
import { Text, View, StyleSheet, TouchableOpacity } from 'react-native';
import type { Palette } from '../theme/palettes';
import type { ChatCitation } from '../types';

interface MarkdownLiteProps {
  content: string;
  palette: Palette;
  citations?: ChatCitation[];
  onPressCitation?: (citation: ChatCitation) => void;
}

const INLINE_RE = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[\d+\])/g;

export function MarkdownLite({
  content,
  palette,
  citations = [],
  onPressCitation,
}: MarkdownLiteProps) {
  const lines = (content || '').split('\n');

  const renderInline = (text: string, baseStyle: any) => {
    const parts = text.split(INLINE_RE);
    return parts.map((part, idx) => {
      if (!part) return null;
      if (part.startsWith('**') && part.endsWith('**')) {
        return (
          <Text key={idx} style={[baseStyle, { fontWeight: '700', color: palette.text }]}>
            {part.slice(2, -2)}
          </Text>
        );
      }
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        return (
          <Text key={idx} style={[baseStyle, { fontStyle: 'italic' }]}>
            {part.slice(1, -1)}
          </Text>
        );
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <Text
            key={idx}
            style={[
              baseStyle,
              {
                fontFamily: 'monospace',
                fontSize: 13,
                backgroundColor: palette.surfaceAlt,
              },
            ]}
          >
            {' '}{part.slice(1, -1)}{' '}
          </Text>
        );
      }
      const citeMatch = part.match(/^\[(\d+)\]$/);
      if (citeMatch) {
        const num = Number(citeMatch[1]);
        const target = citations.find((c) => c.index === num) || citations[num - 1];
        if (target && onPressCitation) {
          return (
            <Text
              key={idx}
              onPress={() => onPressCitation(target)}
              style={{
                color: palette.success,
                fontWeight: '700',
                fontSize: 13,
              }}
            >
              [{num}]
            </Text>
          );
        }
      }
      return (
        <Text key={idx} style={baseStyle}>
          {part}
        </Text>
      );
    });
  };

  return (
    <View style={styles.container}>
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <View key={idx} style={{ height: 6 }} />;

        if (line.startsWith('### ')) {
          return (
            <Text key={idx} style={[styles.h3, { color: palette.text }]}>
              {renderInline(line.slice(4), [styles.h3, { color: palette.text }])}
            </Text>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <Text key={idx} style={[styles.h2, { color: palette.text, borderBottomColor: palette.border }]}>
              {renderInline(line.slice(3), [styles.h2, { color: palette.text }])}
            </Text>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <Text key={idx} style={[styles.h1, { color: palette.text }]}>
              {renderInline(line.slice(2), [styles.h1, { color: palette.text }])}
            </Text>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <View key={idx} style={styles.bulletRow}>
              <Text style={[styles.bulletDot, { color: palette.textMuted }]}>•</Text>
              <Text style={[styles.body, { color: palette.text, flex: 1 }]}>
                {renderInline(line.slice(2), [styles.body, { color: palette.text }])}
              </Text>
            </View>
          );
        }
        if (line.startsWith('> ')) {
          return (
            <View key={idx} style={[styles.quote, { borderLeftColor: palette.accent }]}>
              <Text style={[styles.body, { color: palette.textMuted, fontStyle: 'italic' }]}>
                {renderInline(line.slice(2), [styles.body, { color: palette.textMuted, fontStyle: 'italic' }])}
              </Text>
            </View>
          );
        }

        return (
          <Text key={idx} style={[styles.body, { color: palette.text }]}>
            {renderInline(line, [styles.body, { color: palette.text }])}
          </Text>
        );
      })}

      {citations.length > 0 && onPressCitation && (
        <View style={styles.citationList}>
          {citations.slice(0, 6).map((c) => (
            <TouchableOpacity
              key={`${c.book_id}_${c.chunk_id}`}
              onPress={() => onPressCitation(c)}
              style={[
                styles.citationChip,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.citationChipText, { color: palette.text }]} numberOfLines={1}>
                [{c.index}] {c.book_title} · {c.chapter_name}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 4 },
  h1: { fontSize: 20, fontWeight: '700', marginTop: 8, marginBottom: 4, lineHeight: 26 },
  h2: { fontSize: 17, fontWeight: '700', marginTop: 8, marginBottom: 3, lineHeight: 23 },
  h3: { fontSize: 15, fontWeight: '600', marginTop: 6, marginBottom: 2, lineHeight: 21 },
  body: { fontSize: 15, lineHeight: 23 },
  bulletRow: { flexDirection: 'row', gap: 8, paddingLeft: 4 },
  bulletDot: { fontSize: 15, lineHeight: 23 },
  quote: { borderLeftWidth: 2, paddingLeft: 10, marginVertical: 4 },
  citationList: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  citationChip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    maxWidth: '100%',
  },
  citationChipText: { fontSize: 11, fontWeight: '500' },
});
