import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as SecureStore from 'expo-secure-store';

const CLOUD_TOKEN_KEY = 'gnoril_cloud_session_token';

export default function AuthCallbackScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string }>();

  useEffect(() => {
    const token = typeof params.token === 'string' ? params.token.trim() : '';
    (async () => {
      if (token) {
        try {
          await SecureStore.setItemAsync(CLOUD_TOKEN_KEY, token);
        } catch {
          // ignore storage errors on unsupported platforms
        }
      }
      router.replace('/settings');
    })();
  }, [params.token, router]);

  return (
    <View style={styles.container}>
      <ActivityIndicator size="small" />
      <Text style={styles.text}>Completing sign-in…</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: '#09090b',
  },
  text: {
    fontSize: 14,
    color: '#a1a1aa',
  },
});
