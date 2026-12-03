import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { colors, fontSizes, radii, TOUCH_TARGET } from '../theme/tokens';

type Props = {
  title: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
};

/** Primary action button. Uses the brand color with the dark "on brand" text. */
export function Button({ title, onPress, loading, disabled, accessibilityLabel }: Props) {
  const busy = loading || disabled;
  return (
    <Pressable
      style={({ pressed }) => [styles.button, pressed && styles.pressed, busy && styles.dimmed]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ busy: loading, disabled: busy }}
    >
      {loading ? (
        <ActivityIndicator color={colors.onBrand} />
      ) : (
        <Text style={styles.text}>{title}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    backgroundColor: colors.brand,
    borderRadius: radii.input,
    paddingVertical: 14,
    alignItems: 'center',
    minHeight: TOUCH_TARGET + 4,
    justifyContent: 'center',
  },
  pressed: { opacity: 0.85 },
  dimmed: { opacity: 0.7 },
  text: { color: colors.onBrand, fontSize: fontSizes.body, fontWeight: '600' },
});
