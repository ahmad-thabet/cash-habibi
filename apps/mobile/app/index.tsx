import { useEffect, useState } from 'react';
import { I18nManager, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { lastUsedServer, sessionFor } from '../src/auth/manager';
import { checkCompatibility } from '../src/lib/compatibility';
import { checkServer } from '../src/lib/health';
import { createSecureStore } from '../src/lib/secure-store-device';
import { checkServerPolicy } from '../src/lib/server-policy';
import { ServerStore } from '../src/lib/servers';
import type { SavedServer } from '../src/lib/servers';
import i18n, { isRtl, LANGS, storeLanguage } from '../src/i18n';
import type { Lang } from '../src/i18n';
import { colors, fontSizes, spacing } from '../src/theme/tokens';
import { Button } from '../src/ui/Button';
import { Screen } from '../src/ui/Screen';
import { TextField } from '../src/ui/TextField';

// Server connection (#431, #433) with the #436 connection policy: HTTPS everywhere, plain
// HTTP only on local networks and only when the user opts in below. A healthy server also
// has to pass the /meta compatibility check before it is saved to the secure store.
type CheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'connected'; version: string }
  | { kind: 'error'; message: string };

const LOCAL_HTTP_KEY = 'server.allowLocalHttp';
const servers = new ServerStore(createSecureStore());

export default function ConnectScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [state, setState] = useState<CheckState>({ kind: 'idle' });
  const [restartHint, setRestartHint] = useState(false);
  const [allowLocalHttp, setAllowLocalHttp] = useState(false);
  const [saved, setSaved] = useState<SavedServer[]>([]);

  useEffect(() => {
    void AsyncStorage.getItem(LOCAL_HTTP_KEY).then((v) => setAllowLocalHttp(v === '1'));
    void servers.list().then(setSaved);
    // #437: a stored session survives restarts - restore it and skip straight to the app.
    void (async () => {
      const server = await lastUsedServer();
      if (!server) return;
      const session = sessionFor(server);
      await session.restore();
      if (session.state.kind === 'signedIn') router.replace('/home');
    })();
  }, [router]);

  const onToggleLocalHttp = async (on: boolean) => {
    setAllowLocalHttp(on);
    await AsyncStorage.setItem(LOCAL_HTTP_KEY, on ? '1' : '0');
  };

  const onCheck = async () => {
    const policy = checkServerPolicy(url, allowLocalHttp);
    if (!policy.ok) {
      const key =
        policy.reason === 'invalid'
          ? 'auth.errors.invalidUrl'
          : policy.reason === 'public-http'
            ? 'server.errors.publicHttp'
            : 'server.errors.localHttpOff';
      setState({ kind: 'error', message: t(key) });
      return;
    }
    setState({ kind: 'checking' });
    const health = await checkServer(policy.url);
    if (!health.ok) {
      const key =
        health.reason === 'unreachable'
          ? 'auth.errors.unreachable'
          : health.reason === 'not-cash-habibi'
            ? 'auth.errors.notCashHabibi'
            : 'auth.errors.serverError';
      setState({ kind: 'error', message: t(key) });
      return;
    }
    const compat = await checkCompatibility(policy.url);
    if (!compat.ok) {
      setState({
        kind: 'error',
        message:
          compat.reason === 'api-version'
            ? t('server.incompatible', { apiVersion: compat.apiVersion })
            : t(
                compat.reason === 'unreachable'
                  ? 'auth.errors.unreachable'
                  : 'auth.errors.notCashHabibi',
              ),
      });
      return;
    }
    setSaved(await servers.save(policy.url));
    setState({ kind: 'connected', version: health.version });
    sessionFor(policy.url);
    router.push('/sign-in');
  };

  const onLanguage = async (lang: Lang) => {
    await storeLanguage(lang);
    await i18n.changeLanguage(lang);
    if (isRtl(lang) !== I18nManager.isRTL) {
      I18nManager.forceRTL(isRtl(lang));
      setRestartHint(true);
    }
  };

  return (
    <Screen>
      <View style={styles.langRow} accessibilityLabel={t('settings.language')}>
        {(Object.keys(LANGS) as Lang[]).map((lang) => (
          <Pressable
            key={lang}
            onPress={() => void onLanguage(lang)}
            accessibilityRole="button"
            accessibilityLabel={t('a11y.switchLanguage')}
            style={({ pressed }) => [
              styles.langButton,
              i18n.language === lang && styles.langActive,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.langText}>{LANGS[lang]}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.form}>
        <Text style={styles.title}>Cash-habibi</Text>
        <Text style={styles.subtitle}>{t('auth.connectToServer')}</Text>
        {saved.length > 0 && (
          <View style={styles.savedBlock}>
            <Text style={styles.savedLabel}>{t('server.saved')}</Text>
            <View style={styles.savedRow}>
              {saved.map((s) => (
                <Pressable
                  key={s.url}
                  onPress={() => setUrl(s.url)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.savedChip, pressed && styles.pressed]}
                >
                  <Text style={styles.savedChipText}>{s.url.replace(/^https?:\/\//, '')}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
        <TextField
          label={t('auth.serverUrl')}
          value={url}
          onChangeText={setUrl}
          placeholder={t('auth.serverUrlPlaceholder')}
          keyboardType="url"
        />
        <Button
          title={state.kind === 'checking' ? t('auth.checking') : t('auth.checkServer')}
          onPress={() => void onCheck()}
          loading={state.kind === 'checking'}
        />
        {state.kind === 'connected' && (
          <Text style={styles.connected}>{t('auth.connected', { version: state.version })}</Text>
        )}
        {state.kind === 'error' && <Text style={styles.error}>{state.message}</Text>}
        <View style={styles.toggleRow}>
          <Switch
            value={allowLocalHttp}
            onValueChange={(v) => void onToggleLocalHttp(v)}
            accessibilityLabel={t('server.localToggle')}
          />
          <Text style={styles.toggleLabel}>{t('server.localToggle')}</Text>
        </View>
        {allowLocalHttp && <Text style={styles.hint}>{t('server.insecureWarning')}</Text>}
        {restartHint && <Text style={styles.hint}>{t('settings.restartToApply')}</Text>}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  langRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing(2) },
  langButton: {
    paddingHorizontal: spacing(3),
    paddingVertical: spacing(2),
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.edge,
  },
  langActive: { borderColor: colors.brand },
  pressed: { opacity: 0.7 },
  langText: { color: colors.fg, fontSize: fontSizes.caption },
  form: { flex: 1, justifyContent: 'center', gap: spacing(4) },
  title: { color: colors.fg, fontSize: fontSizes.title, fontWeight: '700' },
  subtitle: { color: colors.dim, fontSize: fontSizes.body, marginBottom: spacing(2) },
  savedBlock: { gap: spacing(2) },
  savedLabel: { color: colors.dim, fontSize: fontSizes.caption },
  savedRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing(2) },
  savedChip: {
    borderColor: colors.edge,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: spacing(3),
    paddingVertical: spacing(1),
  },
  savedChipText: { color: colors.fg, fontSize: fontSizes.caption },
  connected: { color: colors.ok, fontSize: fontSizes.small },
  error: { color: colors.crit, fontSize: fontSizes.small },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing(2) },
  toggleLabel: { color: colors.fg, fontSize: fontSizes.body, flexShrink: 1 },
  hint: { color: colors.warn, fontSize: fontSizes.caption },
});
