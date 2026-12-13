import { useLayoutEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { Minutes, Timer } from './model';
import { Glass } from './glass';
import { Button, Progress, Tap } from './motion';
import { styles } from './styles';
import { timerMs, timerText } from './timer';

const lengths: Minutes[] = [10, 15, 20, 30];

export function TimerControl({ defaultMinutes, timer, now, reduce, onStart, onPause, onResume, onReset, onChangeMode, onSelectLength }: {
  defaultMinutes: Minutes; timer: Timer | null; now: number; reduce: boolean;
  onStart: (minutes: Minutes, mode: Timer['mode']) => void; onPause: () => void; onResume: () => void; onReset: () => void;
  onChangeMode: (mode: Timer['mode']) => void; onSelectLength: (minutes: Minutes) => void;
}) {
  const savedMinutes = timer?.minutes;
  const savedMode = timer?.mode;
  const [localMinutes, setLocalMinutes] = useState(savedMinutes ?? defaultMinutes);
  const [localMode, setLocalMode] = useState<Timer['mode']>(savedMode ?? 'countdown');
  const activeTimer = timer?.status === 'idle' ? null : timer;
  const active = !!activeTimer;
  const minutes = savedMinutes ?? localMinutes;
  const mode = activeTimer?.mode ?? localMode;
  useLayoutEffect(() => {
    if (savedMinutes !== undefined) setLocalMinutes(savedMinutes);
  }, [savedMinutes]);
  // 待機の間に長さだけ保存しても、画面で選んだ種類は保つ。
  useLayoutEffect(() => {
    if (savedMode) setLocalMode(savedMode);
  }, [savedMode, active]);
  const stopwatch = mode === 'stopwatch';
  const busy = timer?.status === 'running' || timer?.status === 'paused';
  const ms = activeTimer ? timerMs(activeTimer, Math.max(now, activeTimer.updatedAt), minutes)
    : stopwatch ? 0 : minutes * 60_000;
  const controls = { reduce };

  function switchMode(next: Timer['mode']) {
    if (mode === next) return;
    setLocalMode(next);
    if (activeTimer) onChangeMode(next);
  }

  function selectLength(next: Minutes) {
    if (timer) onSelectLength(next);
    else setLocalMinutes(next);
  }

  return (
    <View style={styles.detail}>
      <Glass small style={styles.segments}>
        <Tap reduce={reduce} label="カウントダウン" selected={!stopwatch} onPress={() => switchMode('countdown')} gloss
          style={styles.segment} contentStyle={[styles.segmentButton, !stopwatch && styles.segmentActive]}>
          <Text style={styles.buttonText} numberOfLines={1} adjustsFontSizeToFit>カウントダウン</Text>
        </Tap>
        <Tap reduce={reduce} label="ストップウォッチ" selected={stopwatch} onPress={() => switchMode('stopwatch')} gloss
          style={styles.segment} contentStyle={[styles.segmentButton, stopwatch && styles.segmentActive]}>
          <Text style={styles.buttonText} numberOfLines={1} adjustsFontSizeToFit>ストップウォッチ</Text>
        </Tap>
      </Glass>
      {!stopwatch && (
        <View style={styles.wrap}>
          {lengths.map(option => (
            <Button key={option} {...controls} label={`${option}分`} selected={minutes === option} disabled={busy}
              onPress={() => selectLength(option)} />
          ))}
        </View>
      )}
      <View style={[styles.spread, { flexWrap: 'wrap' }]}>
        <Text testID="timer-readout" style={styles.timerReadout}>{timerText(ms, stopwatch)}</Text>
        {timer?.status === 'finished' && <Text style={styles.tag}>終了</Text>}
        <View style={styles.wrap}>
          {!busy && <Button {...controls} primary label="スタート" onPress={() => onStart(minutes, mode)} />}
          {!stopwatch && busy && (
            <Button {...controls} primary label={timer.status === 'paused' ? '再開' : '一時停止'}
              onPress={timer.status === 'paused' ? onResume : onPause} />
          )}
          {activeTimer && <Button {...controls} label="やり直し" onPress={onReset} />}
        </View>
      </View>
      {!stopwatch && (
        <Progress fraction={Math.min(1, ms / (minutes * 60_000))}
          urgent={timer?.status === 'running' && ms > 0 && ms <= 60_000} reduce={reduce} />
      )}
    </View>
  );
}
