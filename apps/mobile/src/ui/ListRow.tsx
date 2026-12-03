import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, fontSizes, spacing, TOUCH_TARGET } from '../theme/tokens';

type Props = {
  title: string;
  subtitle?: string;
  /** Trailing content, typically an Amount. */
  end?: React.ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
};

/** One row in a list: title, optional subtitle, optional trailing content. */
export function ListRow({ title, subtitle, end, onPress, accessibilityLabel }: Props) {
  const body = (
    <View style={styles.row}>
      <View style={styles.texts}>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
      {end}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      style={({ pressed }) => pressed && styles.pressed}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: TOUCH_TARGET,
    paddingVertical: spacing(3),
    gap: spacing(3),
  },
  pressed: { opacity: 0.7 },
  texts: { flex: 1, gap: 2 },
  title: { color: colors.fg, fontSize: fontSizes.body },
  subtitle: { color: colors.dim, fontSize: fontSizes.caption },
});
