import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import type { GlassProps, GlassScrimProps } from './glass';
import { glassStyles } from './styles';

function frost(radius: number, color: string, saturation = 126) {
  const filter = `blur(${radius}px) saturate(${saturation}%)`;
  return { backdropFilter: filter, WebkitBackdropFilter: filter, backgroundColor: color } as ViewStyle;
}

const surface = frost(19, 'rgba(255,255,255,0.35)');
const chip = frost(11, 'rgba(255,255,255,0.32)');
const panel = frost(26, 'rgba(246,251,247,0.82)');
const scrim = frost(7, 'rgba(29,51,36,0.26)', 85);
const innerRim = 'inset 1px 1px 1px rgba(255,255,255,0.87), inset 0px -1px 2px rgba(67,97,75,0.11)';

export function Glass({ children, style, small, sheet, testID }: GlassProps) {
  const material: StyleProp<ViewStyle> = [
    glassStyles.surface, small && glassStyles.small, sheet && glassStyles.sheet, sheet ? panel : small ? chip : surface, style,
  ];
  const borderRadius = StyleSheet.flatten(material)?.borderRadius;
  return (
    <View testID={testID} style={material}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, glassStyles.sheen, { borderRadius, boxShadow: innerRim }]} />
      {children}
    </View>
  );
}

export function GlassScrim({ style }: GlassScrimProps) {
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, scrim, style]} />;
}
