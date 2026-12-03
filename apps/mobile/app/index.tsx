import { useState } from 'react';
import { I18nManager, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { checkServer } from '../src/lib/health';
import { normalizeServerUrl } from '../src/lib/server-url';
import i18n, { isRtl, LANGS, storeLanguage } from '../src/i18n';
import type { Lang } from '../src/i18n';
import { colors, fontSizes, spacing } from '../src/theme/tokens';
import { Button } from '../src/ui/Button';
import { Screen } from '../src/ui/Screen';
import { TextField } from '../src/ui/TextField';

// Walking skeleton (#431) with the i18n/RTL base (#433): validates a server URL against
// /healthz. Strings come from the catalogs; the language picker persists the choice and asks
// for a restart when the layout direction flips (RN applies direction at native boot).
type CheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'connected'; version: string }
  | { kind: 'error'; message: string };

export default function SignInScreen() {
  const { t } = useTranslation();
  const [url, setUrl] = useState('');
  const [state, setState] = useState<CheckState>({ kind: 'idle' });
  const [restartHint, setRestartHint] = useState(false);

  const onCheck = async () => {
    const normalized = normalizeServerUrl(url);
    if (!normalized) {
      setState({ kind: 'error', message: t('auth.errors.invalidUrl') });
      return;
    }
    setState({ kind: 'checking' });
    const result = await checkServer(normalized);
    if (result.ok) {
      setState({ kind: 'connected', version: result.version });
    } else if (result.reason === 'unreachable') {
      setState({ kind: 'error', message: t('auth.errors.unreachable') });
    } else if (result.reason === 'not-cash-habibi') {
      setState({ kind: 'error', message: t('auth.errors.notCashHabibi') });
    } else {
      setState({ kind: 'error', message: t('auth.errors.serverError') });
    }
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
  connected: { color: colors.ok, fontSize: fontSizes.small },
  error: { color: colors.crit, fontSize: fontSizes.small },
  hint: { color: colors.warn, fontSize: fontSizes.caption },
});
