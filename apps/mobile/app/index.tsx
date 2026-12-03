import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { checkServer } from '../src/lib/health';
import { normalizeServerUrl } from '../src/lib/server-url';

// Walking skeleton (#431): one screen that validates a server URL against /healthz.
// Strings are English-only until the i18n base lands in #433; full theme tokens too.
type CheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'connected'; version: string }
  | { kind: 'error'; message: string };

export default function SignInScreen() {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<CheckState>({ kind: 'idle' });

  const onCheck = async () => {
    const normalized = normalizeServerUrl(url);
    if (!normalized) {
      setState({
        kind: 'error',
        message: 'Enter a valid server address, for example demo.example.com',
      });
      return;
    }
    setState({ kind: 'checking' });
    const result = await checkServer(normalized);
    if (result.ok) {
      setState({ kind: 'connected', version: result.version });
    } else if (result.reason === 'unreachable') {
      setState({
        kind: 'error',
        message: 'Server unreachable. Check the address and your connection.',
      });
    } else if (result.reason === 'not-cash-habibi') {
      setState({ kind: 'error', message: 'That server does not look like Cash-habibi.' });
    } else {
      setState({ kind: 'error', message: 'The server answered with an error. Try again later.' });
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.container}>
        <Text style={styles.title}>Cash-habibi</Text>
        <Text style={styles.subtitle}>Connect to your server</Text>
        <TextInput
          style={styles.input}
          value={url}
          onChangeText={setUrl}
          placeholder="demo.example.com"
          placeholderTextColor="#5b6672"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Server address"
        />
        <Pressable
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
          onPress={onCheck}
          disabled={state.kind === 'checking'}
          accessibilityRole="button"
          accessibilityLabel="Check server"
        >
          {state.kind === 'checking' ? (
            <ActivityIndicator color="#0b0f14" />
          ) : (
            <Text style={styles.buttonText}>Check server</Text>
          )}
        </Pressable>
        {state.kind === 'connected' && (
          <Text style={styles.connected}>Connected, server {state.version}</Text>
        )}
        {state.kind === 'error' && <Text style={styles.error}>{state.message}</Text>}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#0b0f14' },
  container: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
  title: { color: '#e8edf2', fontSize: 28, fontWeight: '700' },
  subtitle: { color: '#9aa5b1', fontSize: 16, marginBottom: 8 },
  input: {
    borderWidth: 1,
    borderColor: '#2a3440',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#e8edf2',
    fontSize: 16,
    backgroundColor: '#12181f',
  },
  button: {
    backgroundColor: '#22d3ee',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  buttonPressed: { opacity: 0.85 },
  buttonText: { color: '#0b0f14', fontSize: 16, fontWeight: '600' },
  connected: { color: '#4ade80', fontSize: 15 },
  error: { color: '#f87171', fontSize: 15 },
});
