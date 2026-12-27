import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { Check, ChevronDown, ChevronRight, Cloud, Cpu, Palette, QrCode, RefreshCw, Type, Unlink, Wifi, X } from 'lucide-react-native';
import { type StoredLanSyncConfig } from '../../src/db/database';
import {
  getLanSyncPairing,
  pairWithDesktop,
  syncWithDesktop,
  unpairDesktop,
} from '../../src/services/lanSyncClient';
import { syncWithGnorilCloud } from '../../src/services/cloudSyncClient';
import { useAppStore } from '../../src/stores/appStore';
import { DESKTOP_PALETTES, type ThemeMode } from '../../src/theme/palettes';

const PROVIDER_PRESETS = [
  { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-3.5-sonnet' },
  { label: 'Ollama (LAN)', baseUrl: 'http://192.168.1.10:11434/v1', model: 'qwen2.5:7b' },
];

export default function SettingsScreen() {
  const palette = useAppStore((s) => s.palette);
  const paletteId = useAppStore((s) => s.paletteId);
  const theme = useAppStore((s) => s.theme);
  const readerSettings = useAppStore((s) => s.readerSettings);
  const llmSettings = useAppStore((s) => s.llmSettings);
  const setTheme = useAppStore((s) => s.setTheme);
  const setPalette = useAppStore((s) => s.setPalette);
  const updateReaderSettings = useAppStore((s) => s.updateReaderSettings);
  const updateLlmSettings = useAppStore((s) => s.updateLlmSettings);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);

  const [baseUrl, setBaseUrl] = useState(llmSettings.baseUrl);
  const [model, setModel] = useState(llmSettings.model);
  const [apiKey, setApiKey] = useState(llmSettings.apiKey);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  // Local Wi-Fi Sync state
  const [lanPairing, setLanPairing] = useState<StoredLanSyncConfig | null>(null);
  const [lanUrlInput, setLanUrlInput] = useState('');
  const [lanCodeInput, setLanCodeInput] = useState('');
  const [lanBusy, setLanBusy] = useState(false);
  const [lanStatusText, setLanStatusText] = useState('');
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [cloudToken, setCloudToken] = useState<string | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudStatusText, setCloudStatusText] = useState('');
  const [fusionEnabled, setFusionEnabled] = useState(false);
  const [fusionStats, setFusionStats] = useState<{
    plan?: string;
    ai_quota?: { enabled?: boolean; pct_5h?: number; pct_week?: number };
  } | null>(null);

  useEffect(() => {
    if (!cloudToken) {
      setFusionStats(null);
      return;
    }
    fetch('https://api.gnoril.com/v1/sync/stats', {
      headers: { 'X-Session-Token': cloudToken, Accept: 'application/json' },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setFusionStats(d);
      })
      .catch(() => {});
  }, [cloudToken]);

  const handleCloudSyncNow = async () => {
    if (cloudBusy) return;
    setCloudBusy(true);
    setCloudStatusText('Syncing with Gnoril Cloud…');
    try {
      const summary = await syncWithGnorilCloud((stage) => setCloudStatusText(stage));
      setCloudStatusText(
        `Synced (${summary.downloadedBooks} downloaded, ${summary.uploadedBooks} uploaded).`
      );
      refreshLibrary();
    } catch (err: any) {
      setCloudStatusText(err?.message || 'Cloud sync failed.');
    } finally {
      setCloudBusy(false);
    }
  };

  const toggleSection = (key: string) => {
    setOpenSection((cur) => (cur === key ? null : key));
  };

  useEffect(() => {
    if (Platform.OS === 'web') return;
    void SecureStore.getItemAsync('gnoril_cloud_session_token')
      .then((t) => setCloudToken(t))
      .catch(() => {});
  }, []);

  const handleCloudSignIn = async () => {
    if (cloudBusy) return;
    setCloudBusy(true);
    try {
      const result = await WebBrowser.openAuthSessionAsync(
        'https://cloud.gnoril.com/login?client=mobile',
        'gnoril://auth/callback'
      );
      if (result.type === 'success' && result.url) {
        const match = result.url.match(/[?&]token=([^&]+)/);
        const token = match ? decodeURIComponent(match[1]) : '';
        if (token) {
          if (Platform.OS !== 'web') {
            await SecureStore.setItemAsync('gnoril_cloud_session_token', token);
          }
          setCloudToken(token);
        }
      }
    } catch (err: any) {
      Alert.alert('Cloud sign-in failed', err?.message || 'Could not open Gnoril Cloud sign-in.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleCloudSignOut = async () => {
    if (Platform.OS !== 'web') {
      await SecureStore.deleteItemAsync('gnoril_cloud_session_token').catch(() => {});
    }
    setCloudToken(null);
  };
  const [qrOpen, setQrOpen] = useState(false);
  const [qrLocked, setQrLocked] = useState(false);
  const [cameraPerm, requestCameraPerm] = useCameraPermissions();

  const handleOpenQrScanner = async () => {
    if (Platform.OS === 'web') {
      Alert.alert('Not supported on web', 'Enter the Desktop address and 6-digit code manually.');
      return;
    }
    if (!cameraPerm?.granted) {
      const res = await requestCameraPerm();
      if (!res.granted) {
        Alert.alert('Camera permission needed', 'Allow camera access to scan Desktop’s QR code.');
        return;
      }
    }
    setQrLocked(false);
    setQrOpen(true);
  };

  const handleQrScanned = async (data: string) => {
    if (qrLocked) return;
    setQrLocked(true);
    setQrOpen(false);
    try {
      const parsed = JSON.parse(data) as { url?: string; code?: string };
      if (!parsed.url || !parsed.code) {
        throw new Error('QR code is missing Desktop URL or pairing code.');
      }
      setLanUrlInput(parsed.url);
      setLanCodeInput(String(parsed.code));
      setLanBusy(true);
      setLanStatusText('Pairing with Desktop…');
      const paired = await pairWithDesktop(parsed.url, String(parsed.code));
      setLanPairing(paired);
      setLanCodeInput('');
      setLanStatusText(`Paired with ${paired.serverName}. Tap Sync Now to transfer your library.`);
    } catch (err: any) {
      setLanStatusText(err?.message || 'Invalid pairing QR code.');
    } finally {
      setLanBusy(false);
    }
  };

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
          <TouchableOpacity
            onPress={() => toggleSection('appearance')}
            style={[styles.sectionHeader, { justifyContent: 'space-between' }]}
            activeOpacity={0.7}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Palette size={15} color={palette.textMuted} />
              <Text style={[styles.sectionTitle, { color: palette.text }]}>Appearance</Text>
            </View>
            {openSection === 'appearance' ? (
              <ChevronDown size={16} color={palette.textMuted} />
            ) : (
              <ChevronRight size={16} color={palette.textMuted} />
            )}
          </TouchableOpacity>
          {openSection === 'appearance' && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
              {DESKTOP_PALETTES.map((p) => {
                const active = paletteId === p.id;
                return (
                  <TouchableOpacity
                    key={p.id}
                    onPress={() => setPalette(p.id)}
                    style={{
                      width: '48%',
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      borderRadius: 10,
                      borderWidth: active ? 1.5 : 1,
                      borderColor: active ? palette.accent : palette.border,
                      backgroundColor: active ? palette.accentSoft : palette.surfaceAlt,
                    }}
                  >
                    <View style={{ flexDirection: 'row', gap: 2 }}>
                      {p.swatches.slice(0, 3).map((hex, i) => (
                        <View
                          key={i}
                          style={{
                            width: 9,
                            height: 9,
                            borderRadius: 4.5,
                            backgroundColor: hex,
                            borderWidth: 0.5,
                            borderColor: 'rgba(128,128,128,0.35)',
                          }}
                        />
                      ))}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        fontSize: 12,
                        fontWeight: active ? '700' : '500',
                        color: palette.text,
                      }}
                    >
                      {p.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
        </View>

        {/* Reader Typography */}
        <View style={[styles.section, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <TouchableOpacity
            onPress={() => toggleSection('typography')}
            style={[styles.sectionHeader, { justifyContent: 'space-between' }]}
            activeOpacity={0.7}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Type size={15} color={palette.textMuted} />
              <Text style={[styles.sectionTitle, { color: palette.text }]}>Reader Typography</Text>
            </View>
            {openSection === 'typography' ? (
              <ChevronDown size={16} color={palette.textMuted} />
            ) : (
              <ChevronRight size={16} color={palette.textMuted} />
            )}
          </TouchableOpacity>
          {openSection === 'typography' && (
            <>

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
            </>
          )}
        </View>

        {/* AI Provider (BYOM) */}
        <View style={[styles.section, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <TouchableOpacity
            onPress={() => toggleSection('ai')}
            style={[styles.sectionHeader, { justifyContent: 'space-between' }]}
            activeOpacity={0.7}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Cpu size={15} color={palette.textMuted} />
              <Text style={[styles.sectionTitle, { color: palette.text }]}>Intelligence</Text>
            </View>
            {openSection === 'ai' ? (
              <ChevronDown size={16} color={palette.textMuted} />
            ) : (
              <ChevronRight size={16} color={palette.textMuted} />
            )}
          </TouchableOpacity>
          {openSection === 'ai' && (
            <>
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

          {/* Gnoril Fusion — hosted compute */}
          <View style={{ gap: 8, paddingTop: 12, marginTop: 6, borderTopWidth: 1, borderTopColor: palette.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={[styles.sectionTitle, { color: palette.text, fontSize: 13 }]}>Gnoril Fusion</Text>
              <Text style={{ fontSize: 11, color: palette.textMuted }}>
                {fusionStats?.plan ? fusionStats.plan.toUpperCase() : 'Hosted Compute'}
              </Text>
            </View>
            <Text style={[styles.helper, { color: palette.textMuted }]}>
              Hosted AI for Chat, Research Mode, and chapter summaries with rolling 5-hour and weekly quotas.
            </Text>
            {fusionStats?.ai_quota?.enabled && (
              <View style={{ gap: 8 }}>
                <View style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 11, color: palette.textMuted }}>5-Hour AI Quota</Text>
                    <Text style={{ fontSize: 11, color: palette.textMuted }}>
                      {Math.round(fusionStats.ai_quota.pct_5h ?? 0)}%
                    </Text>
                  </View>
                  <View style={{ height: 5, borderRadius: 99, backgroundColor: palette.surfaceAlt, overflow: 'hidden' }}>
                    <View
                      style={{
                        height: '100%',
                        width: `${Math.min(100, fusionStats.ai_quota.pct_5h ?? 0)}%`,
                        backgroundColor: palette.accent,
                      }}
                    />
                  </View>
                </View>
                <View style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 11, color: palette.textMuted }}>Weekly AI Quota</Text>
                    <Text style={{ fontSize: 11, color: palette.textMuted }}>
                      {Math.round(fusionStats.ai_quota.pct_week ?? 0)}%
                    </Text>
                  </View>
                  <View style={{ height: 5, borderRadius: 99, backgroundColor: palette.surfaceAlt, overflow: 'hidden' }}>
                    <View
                      style={{
                        height: '100%',
                        width: `${Math.min(100, fusionStats.ai_quota.pct_week ?? 0)}%`,
                        backgroundColor: palette.accent,
                      }}
                    />
                  </View>
                </View>
              </View>
            )}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {fusionStats?.ai_quota?.enabled ? (
                <TouchableOpacity
                  onPress={() => setFusionEnabled((v) => !v)}
                  style={[
                    styles.saveBtn,
                    {
                      flex: 1,
                      backgroundColor: fusionEnabled ? palette.accent : palette.surfaceAlt,
                      borderWidth: 1,
                      borderColor: fusionEnabled ? palette.accent : palette.border,
                    },
                  ]}
                >
                  <Text style={[styles.saveBtnText, { color: fusionEnabled ? palette.accentText : palette.text }]}>
                    {fusionEnabled ? 'Gnoril Fusion · On' : 'Gnoril Fusion'}
                  </Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  onPress={() => void WebBrowser.openBrowserAsync('https://cloud.gnoril.com/?tab=usage')}
                  style={[styles.saveBtn, { flex: 1, backgroundColor: palette.accent }]}
                >
                  <Text style={[styles.saveBtnText, { color: palette.accentText }]}>Upgrade to Pro</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => void WebBrowser.openBrowserAsync('https://cloud.gnoril.com/?tab=usage')}
                style={[styles.saveBtn, { flex: 1, backgroundColor: palette.surfaceAlt, borderWidth: 1, borderColor: palette.border }]}
              >
                <Text style={[styles.saveBtnText, { color: palette.textMuted }]}>Plan &amp; Usage</Text>
              </TouchableOpacity>
            </View>
          </View>
            </>
          )}
        </View>

        {/* Sync (Local Wi-Fi + Gnoril Cloud under one collapsible section) */}
        <View style={[styles.section, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <TouchableOpacity
            onPress={() => toggleSection('sync')}
            style={[styles.sectionHeader, { justifyContent: 'space-between' }]}
            activeOpacity={0.7}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <RefreshCw size={15} color={palette.textMuted} />
              <Text style={[styles.sectionTitle, { color: palette.text }]}>Sync</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ fontSize: 11, color: palette.textMuted }}>
                {cloudToken || lanPairing ? 'Active' : 'Off'}
              </Text>
              {openSection === 'sync' ? (
                <ChevronDown size={16} color={palette.textMuted} />
              ) : (
                <ChevronRight size={16} color={palette.textMuted} />
              )}
            </View>
          </TouchableOpacity>
          {openSection === 'sync' && (
            <View style={{ gap: 14 }}>
              {/* Gnoril Cloud Sync */}
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Cloud size={14} color={palette.textMuted} />
                    <Text style={[styles.sectionTitle, { color: palette.text, fontSize: 13 }]}>Gnoril Cloud Sync</Text>
                  </View>
                  <Text style={{ fontSize: 11, color: palette.textMuted }}>
                    {cloudToken ? 'On' : 'Off'}
                  </Text>
                </View>
                <Text style={[styles.helper, { color: palette.textMuted }]}>
                  Sync across your devices.
                </Text>
              {!cloudToken ? (
                <TouchableOpacity
                  onPress={handleCloudSignIn}
                  disabled={cloudBusy}
                  style={[styles.saveBtn, { backgroundColor: palette.accent }]}
                >
                  {cloudBusy ? (
                    <ActivityIndicator size="small" color={palette.accentText} />
                  ) : (
                    <>
                      <Cloud size={15} color={palette.accentText} />
                      <Text style={[styles.saveBtnText, { color: palette.accentText }]}>
                        Sign in with Gnoril Cloud
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              ) : (
                <>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      onPress={handleCloudSyncNow}
                      disabled={cloudBusy}
                      style={[styles.saveBtn, { flex: 1, backgroundColor: palette.accent }]}
                    >
                      {cloudBusy ? (
                        <ActivityIndicator size="small" color={palette.accentText} />
                      ) : (
                        <>
                          <RefreshCw size={14} color={palette.accentText} />
                          <Text style={[styles.saveBtnText, { color: palette.accentText }]}>Sync Now</Text>
                        </>
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={handleCloudSignOut}
                      disabled={cloudBusy}
                      style={[
                        styles.saveBtn,
                        {
                          paddingHorizontal: 14,
                          backgroundColor: palette.surfaceAlt,
                          borderWidth: 1,
                          borderColor: palette.border,
                        },
                      ]}
                    >
                      <Unlink size={14} color={palette.text} />
                    </TouchableOpacity>
                  </View>
                  {!!cloudStatusText && (
                    <Text style={[styles.helper, { color: palette.textMuted, marginTop: 4 }]}>
                      {cloudStatusText}
                    </Text>
                  )}
                </>
              )}
              </View>

              {/* Local Wi-Fi Sync */}
              <View style={{ gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: palette.border }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Wifi size={14} color={palette.textMuted} />
                    <Text style={[styles.sectionTitle, { color: palette.text, fontSize: 13 }]}>Local Wi-Fi Sync</Text>
                  </View>
                  <Text style={{ fontSize: 11, color: palette.textMuted }}>
                    {lanPairing ? 'Paired' : 'Off'}
                  </Text>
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

              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity
                  onPress={handlePairDesktop}
                  disabled={lanBusy}
                  style={[styles.saveBtn, { flex: 1, backgroundColor: palette.accent }]}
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

                <TouchableOpacity
                  onPress={handleOpenQrScanner}
                  disabled={lanBusy}
                  style={[
                    styles.saveBtn,
                    {
                      paddingHorizontal: 14,
                      backgroundColor: palette.surfaceAlt,
                      borderWidth: 1,
                      borderColor: palette.border,
                    },
                  ]}
                  accessibilityLabel="Scan QR code"
                >
                  <QrCode size={16} color={palette.text} />
                  <Text style={[styles.saveBtnText, { color: palette.text }]}>Scan QR</Text>
                </TouchableOpacity>
              </View>

              <Modal
                visible={qrOpen}
                animationType="slide"
                onRequestClose={() => setQrOpen(false)}
              >
                <View style={{ flex: 1, backgroundColor: '#000' }}>
                  <CameraView
                    style={{ flex: 1 }}
                    facing="back"
                    barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                    onBarcodeScanned={({ data }) => {
                      void handleQrScanned(data);
                    }}
                  />
                  <TouchableOpacity
                    onPress={() => setQrOpen(false)}
                    style={{
                      position: 'absolute',
                      top: 52,
                      right: 20,
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      backgroundColor: 'rgba(0,0,0,0.65)',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                    accessibilityLabel="Close scanner"
                  >
                    <X size={20} color="#fff" />
                  </TouchableOpacity>
                </View>
              </Modal>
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
