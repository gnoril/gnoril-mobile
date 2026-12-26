import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Check, Cpu, Database, Download, Palette, RefreshCw, Trash2, Type, Unlink, Wifi } from 'lucide-react-native';
import { getEmbeddingStats, type StoredLanSyncConfig } from '../../src/db/database';
import {
  deleteEmbeddingModel,
  downloadEmbeddingModel,
  getEmbeddingModelStatus,
  indexPendingLibraryVectors,
  type EmbeddingModelStatus,
} from '../../src/services/embeddings';
import {
  getLanSyncPairing,
  pairWithDesktop,
  syncWithDesktop,
  unpairDesktop,
} from '../../src/services/lanSyncClient';
import { useAppStore } from '../../src/stores/appStore';
import type { ThemeMode } from '../../src/theme/palettes';

const PROVIDER_PRESETS = [
  { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-3.5-sonnet' },
  { label: 'Ollama (LAN)', baseUrl: 'http://192.168.1.10:11434/v1', model: 'qwen2.5:7b' },
];

export default function SettingsScreen() {
  const palette = useAppStore((s) => s.palette);
  const theme = useAppStore((s) => s.theme);
  const readerSettings = useAppStore((s) => s.readerSettings);
  const llmSettings = useAppStore((s) => s.llmSettings);
  const setTheme = useAppStore((s) => s.setTheme);
  const updateReaderSettings = useAppStore((s) => s.updateReaderSettings);
  const updateLlmSettings = useAppStore((s) => s.updateLlmSettings);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);

  const [baseUrl, setBaseUrl] = useState(llmSettings.baseUrl);
  const [model, setModel] = useState(llmSettings.model);
  const [apiKey, setApiKey] = useState(llmSettings.apiKey);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // On-device ONNX embedding state
  const [onnxStatus, setOnnxStatus] = useState<EmbeddingModelStatus>(() =>
    getEmbeddingModelStatus()
  );
  const [vecStats, setVecStats] = useState(() => getEmbeddingStats());
  const [onnxBusy, setOnnxBusy] = useState(false);
  const [onnxProgress, setOnnxProgress] = useState('');

  // Local Wi-Fi Sync state
  const [lanPairing, setLanPairing] = useState<StoredLanSyncConfig | null>(null);
  const [lanUrlInput, setLanUrlInput] = useState('');
  const [lanCodeInput, setLanCodeInput] = useState('');
  const [lanBusy, setLanBusy] = useState(false);
  const [lanStatusText, setLanStatusText] = useState('');

  useEffect(() => {
    void getLanSyncPairing().then((p) => {
      if (p) setLanPairing(p);
    });
  }, []);

  const handlePairDesktop = async () => {
    if (lanBusy) return;
    setLanBusy(true);
    setLanStatusText('Pairing with Desktop…');
    try {
      const paired = await pairWithDesktop(lanUrlInput, lanCodeInput);
      setLanPairing(paired);
      setLanCodeInput('');
      setLanStatusText(`Paired with ${paired.serverName}. Tap Sync Now to transfer your library.`);
    } catch (err: any) {
      setLanStatusText('');
      Alert.alert('Pairing failed', err?.message || 'Could not pair with Desktop.');
    } finally {
      setLanBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (lanBusy) return;
    setLanBusy(true);
    setLanStatusText('Connecting…');
    try {
      const res = await syncWithDesktop((stage) => setLanStatusText(stage));
      refreshLibrary();
      refreshOnnx();
      const updated = await getLanSyncPairing();
      if (updated) setLanPairing(updated);
      setLanStatusText(
        `Synced · ${res.downloadedBooks} downloaded, ${res.uploadedBooks} uploaded`
      );
    } catch (err: any) {
      setLanStatusText('');
      Alert.alert('Sync failed', err?.message || 'Could not reach Desktop on Wi-Fi.');
    } finally {
      setLanBusy(false);
    }
  };

  const handleUnpair = () => {
    Alert.alert('Unpair Desktop', 'Disconnect from this Desktop Gnoril instance? Local books stay on your phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unpair',
        style: 'destructive',
        onPress: async () => {
          await unpairDesktop();
          setLanPairing(null);
          setLanStatusText('');
        },
      },
    ]);
  };

  const refreshOnnx = () => {
    setOnnxStatus(getEmbeddingModelStatus());
    setVecStats(getEmbeddingStats());
  };

  const handleDownloadOnnx = async () => {
    setOnnxBusy(true);
    setOnnxProgress('Starting download…');
    try {
      const next = await downloadEmbeddingModel((stage) => setOnnxProgress(stage));
      setOnnxStatus(next);
      setOnnxProgress('');
    } catch (err: any) {
      Alert.alert('Download failed', err?.message || 'Could not download ONNX model.');
      setOnnxProgress('');
    } finally {
      setOnnxBusy(false);
      refreshOnnx();
    }
  };

  const handleIndexVectors = async () => {
    setOnnxBusy(true);
    setOnnxProgress('Indexing chunks…');
    try {
      await indexPendingLibraryVectors(undefined, (done, total) => {
        setOnnxProgress(`Indexing ${done} / ${total} passages…`);
      });
      setOnnxProgress('');
    } catch (err: any) {
      Alert.alert('Indexing failed', err?.message || 'Could not embed library passages.');
      setOnnxProgress('');
    } finally {
      setOnnxBusy(false);
      refreshOnnx();
    }
  };

  const handleDeleteModel = () => {
    Alert.alert('Delete ONNX Model', 'Remove the 31 MB local embedding model from this device?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteEmbeddingModel();
          refreshOnnx();
        },
      },
    ]);
  };

  useEffect(() => {
    setBaseUrl(llmSettings.baseUrl);
    setModel(llmSettings.model);
    setApiKey(llmSettings.apiKey);
  }, [llmSettings]);

  const handleSaveAi = async () => {
    setSaving(true);
    try {
      await updateLlmSettings({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim(),
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Failed to save AI settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <View style={[styles.header, { borderBottomColor: palette.border }]}>
        <Text style={[styles.title, { color: palette.text }]}>Settings</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Theme */}
        <View style={[styles.section, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={styles.sectionHeader}>
            <Palette size={15} color={palette.textMuted} />
            <Text style={[styles.sectionTitle, { color: palette.text }]}>Appearance</Text>
          </View>
          <View style={styles.rowGap}>
            {(['light', 'dark', 'sepia'] as ThemeMode[]).map((t) => {
              const active = theme === t;
              return (
                <TouchableOpacity
                  key={t}
                  onPress={() => setTheme(t)}
                  style={[
                    styles.chip,
                    {
                      flex: 1,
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
        </View>

        {/* Reader Typography */}
        <View style={[styles.section, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={styles.sectionHeader}>
            <Type size={15} color={palette.textMuted} />
            <Text style={[styles.sectionTitle, { color: palette.text }]}>Reader Typography</Text>
          </View>

          <View style={styles.rowGap}>
            {(['serif', 'sans', 'mono'] as const).map((f) => {
              const active = readerSettings.fontFamily === f;
              return (
                <TouchableOpacity
                  key={f}
                  onPress={() => updateReaderSettings({ fontFamily: f })}
                  style={[
                    styles.chip,
                    {
                      flex: 1,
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

          <View style={styles.settingRow}>
            <Text style={[styles.settingLabel, { color: palette.text }]}>
              Font Size ({readerSettings.fontSize}px)
            </Text>
            <View style={styles.stepper}>
              <TouchableOpacity
                onPress={() =>
                  updateReaderSettings({ fontSize: Math.max(14, readerSettings.fontSize - 1) })
                }
                style={[styles.stepBtn, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
              >
                <Text style={{ color: palette.text, fontWeight: '700' }}>A-</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() =>
                  updateReaderSettings({ fontSize: Math.min(28, readerSettings.fontSize + 1) })
                }
                style={[styles.stepBtn, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
              >
                <Text style={{ color: palette.text, fontWeight: '700' }}>A+</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.settingRow}>
            <Text style={[styles.settingLabel, { color: palette.text }]}>Remove Paragraph Indent</Text>
            <Switch
              value={readerSettings.removeIndent}
              onValueChange={(v) => updateReaderSettings({ removeIndent: v })}
            />
          </View>
        </View>

        {/* AI Provider (BYOM) */}
        <View style={[styles.section, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={styles.sectionHeader}>
            <Cpu size={15} color={palette.textMuted} />
            <Text style={[styles.sectionTitle, { color: palette.text }]}>AI Companion (BYOM)</Text>
          </View>
          <Text style={[styles.helper, { color: palette.textMuted }]}>
            Connect any OpenAI-compatible provider. Your API key is stored locally in device secure storage.
          </Text>

          <View style={styles.presetWrap}>
            {PROVIDER_PRESETS.map((p) => (
              <TouchableOpacity
                key={p.label}
                onPress={() => {
                  setBaseUrl(p.baseUrl);
                  setModel(p.model);
                }}
                style={[styles.presetBtn, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
              >
                <Text style={{ color: palette.text, fontSize: 12, fontWeight: '600' }}>{p.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.field}>
            <Text style={[styles.fieldLabel, { color: palette.textMuted }]}>Base URL</Text>
            <TextInput
              value={baseUrl}
              onChangeText={setBaseUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="https://api.groq.com/openai/v1"
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
              ]}
            />
          </View>

          <View style={styles.field}>
            <Text style={[styles.fieldLabel, { color: palette.textMuted }]}>Model</Text>
            <TextInput
              value={model}
              onChangeText={setModel}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="llama-3.3-70b-versatile"
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
              ]}
            />
          </View>

          <View style={styles.field}>
            <Text style={[styles.fieldLabel, { color: palette.textMuted }]}>API Key</Text>
            <TextInput
              value={apiKey}
              onChangeText={setApiKey}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="gsk_… / sk-…"
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
              ]}
            />
          </View>

          <TouchableOpacity
            onPress={handleSaveAi}
            disabled={saving}
            style={[styles.saveBtn, { backgroundColor: palette.accent }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={palette.accentText} />
            ) : savedNotice ? (
              <>
                <Check size={15} color={palette.accentText} />
                <Text style={[styles.saveBtnText, { color: palette.accentText }]}>Saved</Text>
              </>
            ) : (
              <Text style={[styles.saveBtnText, { color: palette.accentText }]}>Save AI Settings</Text>
            )}
          </TouchableOpacity>
        </View>

        {/* Local Wi-Fi Sync */}
        <View style={[styles.section, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={styles.sectionHeader}>
            <Wifi size={15} color={palette.textMuted} />
            <Text style={[styles.sectionTitle, { color: palette.text }]}>Local Wi-Fi Sync</Text>
          </View>
          <Text style={[styles.helper, { color: palette.textMuted }]}>
            Sync books, reading progress, highlights, bookmarks, collections, and streaks directly with Gnoril Desktop on the same Wi-Fi—100% local, no cloud.
          </Text>

          {!lanPairing ? (
            <>
              <View style={styles.field}>
                <Text style={[styles.fieldLabel, { color: palette.textMuted }]}>Desktop Address</Text>
                <TextInput
                  value={lanUrlInput}
                  onChangeText={setLanUrlInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="http://192.168.1.5:43116"
                  placeholderTextColor={palette.textMuted}
                  style={[
                    styles.input,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
                  ]}
                />
              </View>

              <View style={styles.field}>
                <Text style={[styles.fieldLabel, { color: palette.textMuted }]}>6-Digit Pairing Code</Text>
                <TextInput
                  value={lanCodeInput}
                  onChangeText={setLanCodeInput}
                  keyboardType="number-pad"
                  maxLength={7}
                  placeholder="482910"
                  placeholderTextColor={palette.textMuted}
                  style={[
                    styles.input,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
                  ]}
                />
              </View>

              <TouchableOpacity
                onPress={handlePairDesktop}
                disabled={lanBusy}
                style={[styles.saveBtn, { backgroundColor: palette.accent }]}
              >
                {lanBusy ? (
                  <ActivityIndicator size="small" color={palette.accentText} />
                ) : (
                  <>
                    <Wifi size={15} color={palette.accentText} />
                    <Text style={[styles.saveBtnText, { color: palette.accentText }]}>
                      Pair with Desktop
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.settingRow}>
                <Text style={[styles.settingLabel, { color: palette.textMuted, fontSize: 13 }]}>
                  Desktop
                </Text>
                <Text style={{ color: palette.text, fontSize: 13, fontWeight: '600' }} numberOfLines={1}>
                  {lanPairing.serverName}
                </Text>
              </View>

              <View style={styles.settingRow}>
                <Text style={[styles.settingLabel, { color: palette.textMuted, fontSize: 13 }]}>
                  Address
                </Text>
                <Text style={{ color: palette.text, fontSize: 12 }} numberOfLines={1}>
                  {lanPairing.serverUrl}
                </Text>
              </View>

              <View style={styles.settingRow}>
                <Text style={[styles.settingLabel, { color: palette.textMuted, fontSize: 13 }]}>
                  Last Synced
                </Text>
                <Text style={{ color: palette.text, fontSize: 12 }}>
                  {lanPairing.lastSyncAt
                    ? new Date(lanPairing.lastSyncAt).toLocaleString()
                    : 'Never'}
                </Text>
              </View>

              {!!lanStatusText && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {lanBusy && <ActivityIndicator size="small" color={palette.textMuted} />}
                  <Text style={{ color: palette.textMuted, fontSize: 12, flex: 1 }}>
                    {lanStatusText}
                  </Text>
                </View>
              )}

              <View style={styles.rowGap}>
                <TouchableOpacity
                  onPress={handleSyncNow}
                  disabled={lanBusy}
                  style={[styles.saveBtn, { flex: 1, backgroundColor: palette.accent, marginTop: 0 }]}
                >
                  {lanBusy ? (
                    <ActivityIndicator size="small" color={palette.accentText} />
                  ) : (
                    <>
                      <RefreshCw size={14} color={palette.accentText} />
                      <Text style={[styles.saveBtnText, { color: palette.accentText }]}>
                        Sync Now
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleUnpair}
                  disabled={lanBusy}
                  style={[
                    styles.stepBtn,
                    {
                      backgroundColor: palette.surfaceAlt,
                      borderColor: palette.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                    },
                  ]}
                >
                  <Unlink size={15} color={palette.danger} />
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>

        {/* On-Device Vector Search (ONNX Runtime) */}
        <View style={[styles.section, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={styles.sectionHeader}>
            <Database size={15} color={palette.textMuted} />
            <Text style={[styles.sectionTitle, { color: palette.text }]}>
              On-Device Vector Search (ONNX)
            </Text>
          </View>
          <Text style={[styles.helper, { color: palette.textMuted }]}>
            Runs {onnxStatus.modelId} (q8, ~31 MB) locally via onnxruntime-react-native for hybrid semantic + keyword search—identical to Desktop Gnoril.
          </Text>

          <View style={styles.settingRow}>
            <Text style={[styles.settingLabel, { color: palette.textMuted, fontSize: 13 }]}>
              Model
            </Text>
            <Text style={{ color: palette.text, fontSize: 13, fontWeight: '600' }}>
              {onnxStatus.modelDownloaded ? `Downloaded (${onnxStatus.modelSizeMb} MB)` : 'Not downloaded'}
            </Text>
          </View>

          <View style={styles.settingRow}>
            <Text style={[styles.settingLabel, { color: palette.textMuted, fontSize: 13 }]}>
              Indexed Passages
            </Text>
            <Text style={{ color: palette.text, fontSize: 13, fontWeight: '600' }}>
              {vecStats.embeddedChunks} / {vecStats.totalChunks}
            </Text>
          </View>

          {!!onnxProgress && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ActivityIndicator size="small" color={palette.textMuted} />
              <Text style={{ color: palette.textMuted, fontSize: 12 }}>{onnxProgress}</Text>
            </View>
          )}

          {!onnxStatus.modelDownloaded ? (
            <TouchableOpacity
              onPress={handleDownloadOnnx}
              disabled={onnxBusy}
              style={[styles.saveBtn, { backgroundColor: palette.accent }]}
            >
              <Download size={15} color={palette.accentText} />
              <Text style={[styles.saveBtnText, { color: palette.accentText }]}>
                Download Model (~31 MB)
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.rowGap}>
              <TouchableOpacity
                onPress={handleIndexVectors}
                disabled={onnxBusy}
                style={[
                  styles.saveBtn,
                  {
                    flex: 1,
                    backgroundColor: palette.accent,
                    marginTop: 0,
                  },
                ]}
              >
                <Text style={[styles.saveBtnText, { color: palette.accentText }]}>
                  Index Library
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleDeleteModel}
                disabled={onnxBusy}
                style={[
                  styles.stepBtn,
                  {
                    backgroundColor: palette.surfaceAlt,
                    borderColor: palette.border,
                    alignItems: 'center',
                    justifyContent: 'center',
                  },
                ]}
              >
                <Trash2 size={15} color={palette.danger} />
              </TouchableOpacity>
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  title: { fontSize: 20, fontWeight: '800' },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  section: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 14 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  helper: { fontSize: 12, lineHeight: 18 },
  rowGap: { flexDirection: 'row', gap: 8 },
  chip: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  settingLabel: { fontSize: 14, fontWeight: '500' },
  stepper: { flexDirection: 'row', gap: 8 },
  stepBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  presetWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presetBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  field: { gap: 5 },
  fieldLabel: { fontSize: 12, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 4,
  },
  saveBtnText: { fontSize: 14, fontWeight: '700' },
});
