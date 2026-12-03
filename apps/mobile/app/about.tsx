import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { useTranslation } from 'react-i18next';

import { colors, fontSizes, spacing } from '../src/theme/tokens';
import { ListRow } from '../src/ui/ListRow';
import { Screen } from '../src/ui/Screen';

const REPO = 'https://github.com/ahmad-thabet/cash-habibi';

// #442: About. The version comes from the build (app.config.ts), never hardcoded here.
export default function AboutScreen() {
  const { t } = useTranslation();
  const version = Constants.expoConfig?.version ?? '?';

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.title}>{t('about.title')}</Text>
        <Text style={styles.app}>Cash-habibi</Text>
        <Text style={styles.dim}>{t('about.version', { version })}</Text>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('about.licence')}</Text>
          <Text style={styles.value}>{t('about.licenceBody')}</Text>
        </View>

        <ListRow
          title={t('about.releases')}
          onPress={() => void Linking.openURL(`${REPO}/releases`)}
        />
        <ListRow
          title={t('about.signing')}
          onPress={() => void Linking.openURL(`${REPO}/blob/main/docs/mobile/SIGNING.md`)}
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing(3), paddingBottom: spacing(6) },
  title: { color: colors.fg, fontSize: fontSizes.title, fontWeight: '700' },
  app: { color: colors.fg, fontSize: fontSizes.heading, fontWeight: '600' },
  section: { gap: spacing(1) },
  sectionTitle: { color: colors.sub, fontSize: fontSizes.small, fontWeight: '600' },
  value: { color: colors.fg, fontSize: fontSizes.body },
  dim: { color: colors.dim, fontSize: fontSizes.small },
});
