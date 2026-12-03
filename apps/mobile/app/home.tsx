import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { current } from '../src/auth/manager';
import { colors, fontSizes, spacing } from '../src/theme/tokens';
import { Button } from '../src/ui/Button';
import { Screen } from '../src/ui/Screen';

// #437: landing screen after sign-in. Placeholder content until the money screens arrive
// (#438+); owns signing out, which revokes the server session and wipes local tokens.
export default function HomeScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const session = current();

  useEffect(() => {
    if (!session) return router.replace('/');
    const unsub = session.subscribe((state) => {
      if (state.kind === 'signedOut') router.replace('/sign-in');
    });
    return unsub;
  }, [session, router]);

  if (!session || session.state.kind !== 'signedIn') return null;
  const { user } = session.state;

  const onSignOut = async () => {
    await session.logout();
    router.replace('/');
  };

  return (
    <Screen>
      <View style={styles.body}>
        <Text style={styles.title}>Cash-habibi</Text>
        <Text style={styles.line}>{t('auth.signedInAs', { email: user.email })}</Text>
        <Button title={t('auth.signOut')} onPress={() => void onSignOut()} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, justifyContent: 'center', gap: spacing(4) },
  title: { color: colors.fg, fontSize: fontSizes.title, fontWeight: '700' },
  line: { color: colors.dim, fontSize: fontSizes.body },
});
