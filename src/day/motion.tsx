import { createElement, useEffect, useRef, useState, type PropsWithChildren, type RefObject } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing, FadeInDown, FadeInLeft, FadeInRight, FadeOut, LinearTransition, cancelAnimation, useAnimatedStyle, useSharedValue,
  withRepeat, withSequence, withSpring, withTiming,
} from 'react-native-reanimated';

import { Glass } from './glass';
import { inlineWeekArrowsWidth, palette, styles, wideScreen } from './styles';

export function useLessMotion(): boolean {
  const [reduce, setReduce] = useState(true);
  useEffect(() => {
    if (Platform.OS === 'web') {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      const read = () => setReduce(query.matches);
      read();
      query.addEventListener('change', read);
      return () => query.removeEventListener('change', read);
    }
    let current = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (current) setReduce(value); });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => { current = false; subscription.remove(); };
  }, []);
  return reduce;
}

export function Enter({ children, reduce, delay = 0, direction = 0 }: PropsWithChildren<{
  reduce: boolean; delay?: number; direction?: -1 | 0 | 1;
}>) {
  const entry = direction === 0 ? FadeInDown : direction < 0 ? FadeInRight : FadeInLeft;
  return (
    <Animated.View
      entering={reduce ? undefined : entry.duration(280).delay(delay)}
      layout={reduce ? undefined : LinearTransition.duration(210)}
    >
      {children}
    </Animated.View>
  );
}

export function DaySelection({ index, reduce }: { index: number; reduce: boolean }) {
  const position = useSharedValue(index);
  useEffect(() => {
    position.value = reduce ? index : withSpring(index, { damping: 26, stiffness: 300, overshootClamping: true });
  }, [index, position, reduce]);
  const motion = useAnimatedStyle(() => ({ left: `${position.value * (100 / 7)}%` }));
  return (
    <Animated.View pointerEvents="none" style={[styles.daySelection, reduce ? { left: `${index * (100 / 7)}%` } : motion]}>
      <Glass small style={styles.daySelected} />
    </Animated.View>
  );
}

export type TapRef = RefObject<HostInstance | null>;

// 同じ題名を登録できる。一覧の中で重なった名前だけに、表示順を添える。
export function accessibilityNames(titles: string[]) {
  const counts = new Map<string, number>();
  for (const title of titles) counts.set(title, (counts.get(title) ?? 0) + 1);
  return titles.map((title, index) => counts.get(title) === 1 ? title : `${title}（一覧の${index + 1}番目）`);
}

export function Tap({ children, reduce, label, accessibilityLabel = label, buttonRef, onPress, disabled, disabledStyle, selected, checked, gloss, style, contentStyle, testID }: PropsWithChildren<{
  reduce: boolean; label: string; accessibilityLabel?: string; buttonRef?: TapRef; onPress: (source: TapRef) => void; disabled?: boolean; selected?: boolean;
  disabledStyle?: StyleProp<ViewStyle>; checked?: boolean; gloss?: boolean;
  style?: StyleProp<ViewStyle>; contentStyle?: StyleProp<ViewStyle>; testID?: string;
}>) {
  const localRef = useRef<HostInstance>(null);
  const source = buttonRef ?? localRef;
  const press = useSharedValue(0);
  const motion = useAnimatedStyle(() => ({ transform: [{ scale: 1 - press.value * 0.04 }] }));
  const sheen = useAnimatedStyle(() => ({ opacity: press.value * 0.68, transform: [{ translateY: (press.value - 1) * 4 }] }));
  return (
    <Animated.View style={[style, !reduce && motion]}>
      <Pressable
        ref={source}
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole={checked === undefined ? 'button' : 'checkbox'}
        aria-checked={checked}
        aria-pressed={selected}
        aria-disabled={disabled}
        accessibilityState={{ checked, disabled, selected }}
        style={[styles.tapTarget, contentStyle, disabled && (disabledStyle ?? styles.disabled)]}
        disabled={disabled}
        onPress={() => onPress(source)}
        onPressIn={() => { if (!reduce) press.value = withTiming(1, { duration: 85 }); }}
        onPressOut={() => { press.value = reduce ? 0 : withSpring(0, { damping: 22, stiffness: 290 }); }}
      >
        {gloss && !reduce && (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 1, overflow: 'hidden', borderRadius: 12 }]}>
            <Animated.View style={[styles.pressSheen, sheen]} />
          </View>
        )}
        {children}
      </Pressable>
    </Animated.View>
  );
}

export function Button({ label, accessibilityLabel, buttonRef, reduce, onPress, selected, primary, disabled, disabledStyle, style }: {
  label: string; accessibilityLabel?: string; buttonRef?: TapRef; reduce: boolean; onPress: (source: TapRef) => void; selected?: boolean; primary?: boolean;
  disabled?: boolean; disabledStyle?: StyleProp<ViewStyle>; style?: StyleProp<ViewStyle>;
}) {
  return (
    <Tap label={label} accessibilityLabel={accessibilityLabel} buttonRef={buttonRef} reduce={reduce} onPress={onPress}
      disabled={disabled} disabledStyle={disabledStyle} selected={selected} gloss={!primary}>
      <Glass small>
        <View style={[styles.button, selected && styles.activeButton, primary && styles.primaryButton, style]}>
          <Text style={[styles.buttonText, primary && styles.primaryText]}>{label}</Text>
        </View>
      </Glass>
    </Tap>
  );
}

export function CheckMark({ checked, reduce, square }: { checked: boolean; reduce: boolean; square?: boolean }) {
  const draw = useSharedValue(checked ? 1 : 0);
  useEffect(() => {
    draw.value = reduce || !checked ? Number(checked) : withTiming(1, { duration: 240, easing: Easing.linear });
  }, [checked, draw, reduce]);
  const fill = useAnimatedStyle(() => ({ transform: [{ scale: Math.min(1, draw.value * 2.8) }] }));
  const start = useAnimatedStyle(() => ({ height: Math.min(1, Math.max(0, (draw.value - 0.28) / 0.26)) * 7 }));
  const end = useAnimatedStyle(() => ({ width: Math.min(1, Math.max(0, (draw.value - 0.54) / 0.46)) * 11 }));
  return (
    <View style={[styles.checkbox, square && styles.bagBox, checked && styles.checkOn]}>
      {checked && (
        <>
          <Animated.View testID="check-fill" style={[styles.checkFill, square && { borderRadius: 4 }, !reduce && fill]} />
          <View style={styles.tick}>
            <Animated.View style={[styles.tickStart, reduce ? { height: 7 } : start]} />
            <Animated.View style={[styles.tickEnd, reduce ? { width: 11 } : end]} />
          </View>
        </>
      )}
    </View>
  );
}

export function EditButton({ label, reduce, onPress }: { label: string; reduce: boolean; onPress: (source: TapRef) => void }) {
  return (
    <Tap label={label} reduce={reduce} onPress={onPress} contentStyle={styles.check}>
      <View pointerEvents="none" style={styles.pencil}>
        <View style={styles.pencilTip} />
        <View style={styles.pencilBody} />
        <View style={styles.pencilEraser} />
      </View>
    </Tap>
  );
}

export function Completion({ children, done, reduce, style, testID }: PropsWithChildren<{
  done: boolean; reduce: boolean; style: StyleProp<ViewStyle>; testID: string;
}>) {
  const last = useRef(done);
  const scale = useSharedValue(1);
  useEffect(() => {
    if (reduce || !done) scale.value = 1;
    else if (!last.current) scale.value = withSequence(
      withTiming(1.014, { duration: 100 }),
      withSpring(1, { stiffness: 270, damping: 16 }),
    );
    last.current = done;
  }, [done, reduce, scale]);
  const motion = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return <Animated.View testID={testID} style={[style, !reduce && motion]}>{children}</Animated.View>;
}

export function Progress({ fraction, urgent, reduce }: { fraction: number; urgent: boolean; reduce: boolean }) {
  const fill = useSharedValue(fraction);
  const glow = useSharedValue(0);
  useEffect(() => {
    fill.value = reduce ? fraction : withTiming(fraction, { duration: 250, easing: Easing.linear });
  }, [fill, fraction, reduce]);
  useEffect(() => {
    if (urgent && !reduce) glow.value = withRepeat(withTiming(0.65, { duration: 920 }), -1, true);
    else glow.value = 0;
    return () => cancelAnimation(glow);
  }, [glow, reduce, urgent]);
  const width = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));
  const pulse = useAnimatedStyle(() => ({ opacity: glow.value }));
  return (
    <View style={styles.progress}>
      {urgent && <Animated.View style={[styles.progressPulse, reduce ? { opacity: 0.4 } : pulse]} />}
      <Animated.View style={[styles.progressFill, reduce ? { width: `${fraction * 100}%` } : width]} />
    </View>
  );
}

function Bone({ width, height }: { width: ViewStyle['width']; height: number }) {
  return <View style={[styles.bone, { width, height }]} />;
}

// The exported HTML shows the skeleton before React Native Web can measure the window.
const skeletonMedia = `
  @media (width < ${inlineWeekArrowsWidth}px) {
    [data-testid="skeleton-strip-arrow"] { display: none; }
  }
  @media (min-width: ${inlineWeekArrowsWidth}px) {
    [data-testid="skeleton-heading-arrow"] { display: none; }
  }
  @media (min-width: ${wideScreen}px) {
    [data-testid="day-scroll"] > div { padding-top: 36px; }
    [data-testid="skeleton-body"] { flex-direction: row; gap: 32px; align-items: flex-start; }
    [data-testid="skeleton-sidebar"] { width: 290px; flex-shrink: 0; }
    [data-testid="skeleton-time"] { width: 64px; }
    [data-testid="skeleton-rule"] { left: 77.5px; }
    [data-testid="skeleton-title"] { width: 164px; height: 37px; }
  }
`;

export function Skeleton({ wide, reduce, width }: { wide: boolean; reduce: boolean; width: number }) {
  function arrow(inStrip: boolean) {
    if (Platform.OS !== 'web' && (width >= inlineWeekArrowsWidth) !== inStrip) return null;
    return <View testID={inStrip ? 'skeleton-strip-arrow' : 'skeleton-heading-arrow'}
      style={[styles.bone, { width: 44, height: 50 }]} />;
  }
  const shift = useSharedValue(-0.9);
  useEffect(() => {
    shift.value = -0.9;
    if (!reduce) shift.value = withRepeat(withTiming(1.25, { duration: 1280, easing: Easing.linear }), -1);
    return () => cancelAnimation(shift);
  }, [reduce, shift]);
  const shimmer = useAnimatedStyle(() => ({ transform: [{ translateX: shift.value * width }, { skewX: '-15deg' }] }));
  return (
    <Animated.View pointerEvents="none" exiting={reduce ? undefined : FadeOut.duration(240)}
      testID="day-skeleton" accessibilityLabel="読み込み中" accessibilityState={{ busy: true }} style={styles.frame}>
      {Platform.OS === 'web' && createElement('style', null, skeletonMedia)}
      <View style={styles.head}>
        <View testID="skeleton-title" style={[styles.bone, styles.skeletonTitle, wide && styles.skeletonTitleWide]} />
        <Glass style={styles.dateStrip}>
          {arrow(true)}
          <View style={[styles.days, { alignItems: 'center', justifyContent: 'space-around', minHeight: 68 }]}>
            {Array.from({ length: 7 }, (_, index) => <Bone key={index} width="8%" height={40} />)}
          </View>
          {arrow(true)}
        </Glass>
        <View style={[styles.compactDateLine, { minHeight: 46 }]}>
          <View style={styles.dateHeadingColumn}>
            <View style={[styles.bone, { width: 173, maxWidth: '100%', height: 27 }]} />
          </View>
          <View style={styles.dateActions}>
            {arrow(false)}
            <Bone width={50} height={34} />
            {arrow(false)}
          </View>
        </View>
      </View>
      <View testID="skeleton-body" style={[styles.body, wide && styles.bodyWide]}>
        <View testID="skeleton-sidebar" style={[styles.sidebar, wide && styles.sidebarWide]}>
          <View style={{ height: 28, justifyContent: 'center' }}><Bone width={48} height={19} /></View>
          <View style={styles.cardStack}>
            {[0, 1].map(index => (
              <Glass style={[styles.personCard, styles.boneCard, index === 0 && { minHeight: 90 }]} key={index}>
                <Bone width="31%" height={13} />
                <Bone width="66%" height={12} />
                {index === 0 && <Bone width="53%" height={12} />}
              </Glass>
            ))}
          </View>
        </View>
        <View style={styles.timeline}>
          <View style={styles.spread} testID="skeleton-timeline-heading">
            <Bone width={62} height={19} />
            <Bone width={88} height={44} />
          </View>
          <View style={styles.tracks}>
            <View testID="skeleton-rule" style={[styles.rule, styles.skeletonRule, wide && styles.skeletonRuleWide]} />
            {Array.from({ length: 14 }, (_, index) => (
              <View key={index} style={styles.row}>
                <View testID="skeleton-time" style={[styles.timeColumn, styles.skeletonTime, wide && styles.skeletonTimeWide]}>
                  <Bone width={35} height={11} />
                </View>
                <View style={styles.nodeColumn}><View style={[styles.node, { backgroundColor: palette.line }]} /></View>
                <Glass small style={[styles.rowCard, { justifyContent: 'center', gap: 7 }, index === 1 && { minHeight: 62 }]}>
                  <Bone width={index % 2 === 0 ? '46%' : '59%'} height={13} />
                  {index === 1 && <Bone width="29%" height={10} />}
                </Glass>
              </View>
            ))}
          </View>
        </View>
      </View>
      {!reduce && (
        <View testID="skeleton-shimmer" pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
          <Animated.View style={[styles.shimmer, shimmer]} />
        </View>
      )}
    </Animated.View>
  );
}
