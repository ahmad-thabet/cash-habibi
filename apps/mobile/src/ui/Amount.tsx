import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';

import { formatAmount } from '../lib/amount';
import { colors, fontSizes } from '../theme/tokens';

type Props = {
  /** Integer minor units. Strings are accepted because API JSON carries them as strings. */
  minor: bigint | string;
  currency: string;
  tone?: 'default' | 'ok' | 'crit';
  size?: keyof typeof fontSizes;
};

/**
 * Renders a money amount from integer minor units. Amounts and the currency code always
 * stay left-to-right, including inside RTL text.
 */
export function Amount({ minor, currency, tone = 'default', size = 'body' }: Props) {
  const { i18n } = useTranslation();
  const value = formatAmount(BigInt(minor), currency, i18n.language);
  const label = i18n.t('a11y.amount', { value, currency });
  return (
    <Text
      style={[styles.base, { fontSize: fontSizes[size] }, toneStyles[tone]]}
      accessibilityLabel={label}
      allowFontScaling
    >
      {value} {currency}
    </Text>
  );
}

const styles = StyleSheet.create({
  base: { color: colors.fg, fontVariant: ['tabular-nums'], writingDirection: 'ltr' },
});

const toneStyles = StyleSheet.create({
  default: { color: colors.fg },
  ok: { color: colors.ok },
  crit: { color: colors.crit },
});
