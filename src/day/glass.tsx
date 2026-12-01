import { useEffect, useState, type PropsWithChildren } from 'react';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { AccessibilityInfo, Platform, StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import Animated, { type AnimatedProps } from 'react-native-reanimated';
import { glassStyles } from './styles';

export type GlassProps = PropsWithChildren<{ style?: StyleProp<ViewStyle>; small?: boolean; sheet?: boolean; testID?: string }>;
export type GlassScrimProps = Pick<AnimatedProps<ViewProps>, 'style'>;

function useGlassMaterial() {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let current = true;
    void AccessibilityInfo.isReduceTransparencyEnabled().then(value => { if (current) setSolid(value); });
    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setSolid);
    return () => { current = false; sub.remove(); };
  }, []);

  return { solid, liquid: Platform.OS === 'ios' && !solid && isLiquidGlassAvailable() && isGlassEffectAPIAvailable() };
}

export function Glass({ children, style, small, sheet, testID }: GlassProps) {
  const { solid, liquid } = useGlassMaterial();
  const surface: StyleProp<ViewStyle> = [glassStyles.surface, small && glassStyles.small, sheet && glassStyles.sheet, style];
  const borderRadius = StyleSheet.flatten(surface)?.borderRadius;
  const layer = [StyleSheet.absoluteFill, { borderRadius, overflow: 'hidden' as const }];
  const fallbackColor = sheet ? 'rgba(246,251,247,0.88)' : 'rgba(255,255,255,0.36)';
  return (
    <View testID={testID} style={surface}>
      <View pointerEvents="none" style={layer}>
        {liquid ? (
          <GlassView glassEffectStyle="regular" tintColor={sheet ? 'rgba(255,255,255,0.76)' : 'rgba(255,255,255,0.44)'}
            style={[StyleSheet.absoluteFill, { borderRadius }]} />
        ) : (
          <View style={[StyleSheet.absoluteFill, !solid && glassStyles.sheen, { backgroundColor: solid ? '#fff' : fallbackColor }]} />
        )}
      </View>
      {children}
    </View>
  );
}

export function GlassScrim({ style }: GlassScrimProps) {
  const { solid, liquid } = useGlassMaterial();
  return (
    <Animated.View pointerEvents="none" style={[
      StyleSheet.absoluteFill, { backgroundColor: solid ? 'rgba(29,51,36,0.56)' : 'rgba(29,51,36,0.29)' }, style,
    ]}>
      {liquid && <GlassView glassEffectStyle="regular" tintColor="rgba(24,38,29,0.31)" style={StyleSheet.absoluteFill} />}
    </Animated.View>
  );
}
