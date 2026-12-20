import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { current } from '../src/auth/manager';
import type { AuthError } from '../src/auth/session';
import { colors, fontSizes, spacing } from '../src/theme/tokens';
import { Button } from '../src/ui/Button';
import { Screen } from '../src/ui/Screen';
import { TextField } from '../src/ui/TextField';

// #437: email/password sign-in against the connected server. The session state machine
// (src/auth/session.ts) owns the flow; this screen only renders it.
const ERROR_KEYS: Record<AuthError, string> = {
  'wrong-credentials': 'auth.errors.wrongCredentials',
  'wrong-code': 'auth.errors.wrongCode',
  'too-many-attempts': 'auth.errors.tooManyAttempts',
  unreachable: 'auth.errors.unreachable',
  'server-error': 'auth.errors.serverError',
};

export default function SignInScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const session = current();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) router.replace('/');
  }, [session, router]);

  if (!session) return null;

  const onSignIn = async () => {
    setBusy(true);
    setError(null);
    const r = await session.login(email.trim(), password);
    setBusy(false);
    if (r.ok) {
      if (session.state.kind === 'twoFactor') router.push('/two-factor');
      else router.replace(session.quickAdd ? '/add' : '/home');
    } else {
      setError(t(ERROR_KEYS[r.error]));
    }
  };

  return (
    <Screen>
      <View style={styles.form}>
        <Text style={styles.title}>{t('auth.signIn')}</Text>
        <TextField
          label={t('auth.email')}
          value={email}
          onChangeText={setEmail}
          placeholder="name@example.com"
          keyboardType="email-address"
        />
        <TextField
          label={t('auth.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
        />
        <Button
          title={busy ? t('auth.signingIn') : t('auth.signIn')}
          onPress={() => void onSignIn()}
          loading={busy}
        />
        {error && <Text style={styles.error}>{error}</Text>}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { flex: 1, justifyContent: 'center', gap: spacing(4) },
  title: { color: colors.fg, fontSize: fontSizes.title, fontWeight: '700' },
  error: { color: colors.crit, fontSize: fontSizes.small },
});
