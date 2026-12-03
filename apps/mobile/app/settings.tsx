import { useEffect, useState } from 'react';
import { ActivityIndicator, I18nManager, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { current } from '../src/auth/manager';
import { isRtl, LANGS, storeLanguage, type Lang } from '../src/i18n';
import { canRevoke, sortSessions } from '../src/settings/sessions';
import { useRevokeSession, useSessions } from '../src/settings/useSessions';
import { colors, fontSizes, spacing } from '../src/theme/tokens';
import { Button } from '../src/ui/Button';
import { ListRow } from '../src/ui/ListRow';
import { Screen } from '../src/ui/Screen';

// #442: settings - language, server info, signed-in devices with revoke, sign-out,
// and the way to About.
export default function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const session = current();
  const sessionsQuery = useSessions();
  const revoke = useRevokeSession();
  const [restartHint, setRestartHint] = useState(false);

  useEffect(() => {
    if (!session) return router.replace('/');
    const unsub = session.subscribe((state) => {
      if (state.kind === 'signedOut') router.replace('/sign-in');
    });
    return unsub;
  }, [session, router]);

  if (!session || session.state.kind !== 'signedIn') return null;

  const onLanguage = async (lang: Lang) => {
    await storeLanguage(lang);
    await i18n.changeLanguage(lang);
    if (isRtl(lang) !== I18nManager.isRTL) {
      I18nManager.forceRTL(isRtl(lang));
      setRestartHint(true);
    }
  };

  const onSignOut = async () => {
    await session.logout();
    router.replace('/');
  };

  const sessions = sortSessions(sessionsQuery.data ?? []);

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.title}>{t('settings.title')}</Text>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.language')}</Text>
          <View style={styles.langRow}>
            {(Object.keys(LANGS) as Lang[]).map((lang) => (
              <Pressable
                key={lang}
                onPress={() => void onLanguage(lang)}
                accessibilityRole="button"
                accessibilityState={{ selected: i18n.language === lang }}
                style={[styles.langButton, i18n.language === lang && styles.langActive]}
              >
                <Text style={styles.langText}>{LANGS[lang]}</Text>
              </Pressable>
            ))}
          </View>
          {restartHint ? <Text style={styles.dim}>{t('settings.restartToApply')}</Text> : null}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.server')}</Text>
          <Text style={styles.value}>{session.serverUrl}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.sessions')}</Text>
          {sessionsQuery.isPending ? <ActivityIndicator color={colors.brand} /> : null}
          {sessionsQuery.isError ? <Text style={styles.dim}>{t('offline.banner')}</Text> : null}
          {sessions.map((s) => (
            <ListRow
              key={s.id}
              title={s.current ? t('settings.thisDevice') : (s.deviceName ?? s.id)}
              subtitle={t('settings.lastUsed', {
                time: new Intl.DateTimeFormat(i18n.language, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }).format(new Date(s.lastUsedAt)),
              })}
              end={
                canRevoke(s) ? (
                  <Button
                    title={t('settings.revoke')}
                    loading={revoke.isPending && revoke.variables === s.id}
                    onPress={() => revoke.mutate(s.id)}
                  />
                ) : undefined
              }
            />
          ))}
          {revoke.isError ? <Text style={styles.error}>{t('settings.revokeFailed')}</Text> : null}
        </View>

        <Button title={t('settings.about')} onPress={() => router.push('/about')} />
        <Button title={t('auth.signOut')} onPress={() => void onSignOut()} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing(4), paddingBottom: spacing(6) },
  title: { color: colors.fg, fontSize: fontSizes.title, fontWeight: '700' },
  section: { gap: spacing(2) },
  sectionTitle: { color: colors.sub, fontSize: fontSizes.small, fontWeight: '600' },
  langRow: { flexDirection: 'row', gap: spacing(2) },
  langButton: {
    paddingVertical: spacing(2),
    paddingHorizontal: spacing(4),
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.edge,
  },
  langActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  langText: { color: colors.fg, fontSize: fontSizes.body },
  value: { color: colors.fg, fontSize: fontSizes.body },
  dim: { color: colors.dim, fontSize: fontSizes.small },
  error: { color: colors.crit, fontSize: fontSizes.small },
});
