import { useEffect } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { palette } from './styles';

const pools: { style: ViewStyle; duration: number; x: number; y: number }[] = [
  {
    style: {
      left: '0%', top: 0, width: '86%', height: '75%',
      backgroundImage: 'radial-gradient(ellipse closest-side at 39% 40%, #cce3d1 0%, rgba(219,234,220,0.76) 44%, rgba(219,234,220,0) 100%)',
    },
    duration: 22_000, x: 28, y: 22,
  },
  {
    style: {
      right: '0%', top: '7%', width: '72%', height: '76%',
      backgroundImage: 'radial-gradient(ellipse closest-side at 65% 40%, #dce8d4 0%, rgba(232,241,227,0.8) 45%, rgba(232,241,227,0) 100%)',
    },
    duration: 27_000, x: -24, y: 33,
  },
  {
    style: {
      left: '8%', bottom: 0, width: '88%', height: '60%',
      backgroundImage: 'radial-gradient(ellipse closest-side at 48% 62%, #d4e6dd 0%, rgba(228,240,233,0.82) 45%, rgba(228,240,233,0) 100%)',
    },
    duration: 31_000, x: 12, y: -32,
  },
];

function Pool({ pool, reduce }: { pool: typeof pools[number]; reduce: boolean }) {
  const drift = useSharedValue(0);
  useEffect(() => {
    if (reduce) drift.value = 0;
    else drift.value = withRepeat(withTiming(1, { duration: pool.duration, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => cancelAnimation(drift);
  }, [drift, pool.duration, reduce]);
  const motion = useAnimatedStyle(() => ({
    transform: [{ translateX: drift.value * pool.x }, { translateY: drift.value * pool.y }],
  }));
  return <Animated.View style={[styles.pool, pool.style, !reduce && motion]} />;
}

export function Background({ reduce }: { reduce: boolean }) {
  return (
    <View pointerEvents="none" style={styles.background}>
      {pools.map(pool => <Pool key={pool.duration} pool={pool} reduce={reduce} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  background: { ...StyleSheet.absoluteFill, overflow: 'hidden', backgroundColor: palette.paper },
  pool: { position: 'absolute' },
});
