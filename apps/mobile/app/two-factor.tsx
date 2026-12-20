import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { current } from '../src/auth/manager';
import { colors, fontSizes, spacing } from '../src/theme/tokens';
import { Button } from '../src/ui/Button';
import { Screen } from '../src/ui/Screen';
import { TextField } from '../src/ui/TextField';

// #437: second factor after a password-only sign-in answered totp_required. Accepts the
// current authenticator code or one of the account's recovery codes (same endpoint).
export default function TwoFactorScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const session = current();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session || session.state.kind !== 'twoFactor') router.replace('/sign-in');
  }, [session, router]);

  if (!session || session.state.kind !== 'twoFactor') return null;

  const onVerify = async () => {
    setBusy(true);
    setError(null);
    const r = await session.submitTwoFactor(code.trim());
    setBusy(false);
    if (r.ok) router.dismissTo(session.quickAdd ? '/add' : '/home');
    else
      setError(
        t(r.error === 'wrong-code' ? 'auth.errors.wrongCode' : 'auth.errors.serverError'),
      );
  };

  return (
    <Screen>
      <View style={styles.form}>
        <Text style={styles.title}>{t('auth.twoFactor.title')}</Text>
        <TextField
          label={t('auth.twoFactor.code')}
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
        />
        <Text style={styles.hint}>{t('auth.twoFactor.recoveryHint')}</Text>
        <Button
          title={busy ? t('auth.checking') : t('auth.twoFactor.submit')}
          onPress={() => void onVerify()}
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
  hint: { color: colors.dim, fontSize: fontSizes.caption },
  error: { color: colors.crit, fontSize: fontSizes.small },
});
