import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, PanResponder, Platform, ScrollView, Text, View, useWindowDimensions, type HostInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Background } from './atmosphere';
import { missingCalendarAssignments } from './calendarAssignments';
import {
  addDayItem, changeBagEvent, changeRoutineForDay, completeOnboarding, editDayItem, insertSamples, newDayItemId, removeDayItem,
  saveMeal, setBagSkipped, timelineEntryOptions, toggleCompletion, type CompletableRow,
} from './dayMutations';
import { dateLabel, dateStripPage, dateStripRange, dayKey, formatTime, isInDateStrip, localDate, minuteOfDay, weekdays } from './dates';
import { Glass } from './glass';
import { type CalendarEvent, type DayChange, type DayData, type DayItem, type Meal, type Minutes, type TimelineRow, type Timer, hasChange, mealKey, recordKey } from './model';
import { accessibilityNames, Button, CheckMark, Completion, DaySelection, EditButton, Enter, Skeleton, Tap, useLessMotion, type TapRef } from './motion';
import { askForTimerNotifications } from './notifications';
import { OnboardingSheet } from './OnboardingSheet';
import { readEvents } from './calendarSource';
import { CalendarAccess, SettingsSheet } from './SettingsSheet';
import { EditDayItem, EditMeal, EditRoutine, RecipeContent, Sheet } from './sheets';
import { inlineWeekArrowsWidth, palette, styles, wideScreen } from './styles';
import { TimerControl } from './TimerControl';
import { bagCount, buildTimeline, dayHasItems, routineRecord, type DayTimelineRow } from './timeline';
import { changeTimerMode, needsTimerSwitchConfirmation, pauseTimer, resumeTimer, selectTimerLength, startTimer, stopTimer } from './timer';
import { useDayData } from './useDayData';

type RoutineRow = Extract<TimelineRow, { kind: 'routine' }>;
type BagRow = Extract<TimelineRow, { kind: 'bag' }>;
type TimerRow = Extract<CompletableRow, { kind: 'routine' | 'dayItem' }>;
type OpenSheet = { kind: 'routine'; day: string; row: RoutineRow } | { kind: 'bag'; day: string; row: BagRow } |
  { kind: 'recipe' | 'meal'; meal: Meal } | { kind: 'settings'; initialSection?: 'routines' | 'calendars' } |
  { kind: 'dayItem'; day: string; item?: DayItem } |
  { kind: 'timer'; start: () => void };

function emptyTimeline() {
  return { rows: [] as DayTimelineRow[], skipped: [] as DayTimelineRow[], cards: [] as CalendarEvent[], candidates: [] as CalendarEvent[] };
}

export default function DayScreen() {
  const [today] = useState(() => dayKey(new Date()));
  const [selection, setSelection] = useState<{ day: string; direction: -1 | 0 | 1 }>({ day: today, direction: 0 });
  const { day: selected, direction } = selection;
  const [week, setWeek] = useState(0);
  const [presentation, setPresentation] = useState<{ sheet: OpenSheet; visible: boolean } | null>(null);
  const openSheet = presentation?.sheet ?? null;
  const opener = useRef<TapRef | null>(null);
  const settingsButton = useRef<HostInstance>(null);
  const startingTimer = useRef(false);
  const { width } = useWindowDimensions();
  const wide = width >= wideScreen;
  const inlineArrows = width >= inlineWeekArrowsWidth;
  // WebのTextは自動縮小しない。左右の余白、矢印2個、今日、隙間3個を除いた幅に長い日付を収める。
  const headingWidth = width - 2 * 16 - 2 * 44 - 50 - 3 * 4;
  const headingFontSize = Math.min(styles.dateHeading.fontSize, Math.max(16, Math.floor(headingWidth / 7.5)));
  const reduce = useLessMotion();
  const range = useMemo(() => dateStripRange(today), [today]);
  const { slots, days, canGoBack, canGoForward } = useMemo(() => dateStripPage(today, week, range), [today, week, range]);
  const selectedIndex = slots.indexOf(selected);
  const moveWeek = useCallback((step: -1 | 1) => {
    setWeek(previous => {
      const page = dateStripPage(today, previous, range);
      return (step < 0 ? page.canGoBack : page.canGoForward) ? previous + step : previous;
    });
  }, [today, range]);
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, state) => Math.abs(state.dx) > 18 && Math.abs(state.dx) > Math.abs(state.dy) * 1.5,
    onPanResponderRelease: (_, state) => {
      if (Math.abs(state.dx) > 40) moveWeek(state.dx < 0 ? 1 : -1);
    },
  }), [moveWeek]);
  const state = useDayData(today, selected, days);
  const { data, schedule, calendars, error, loadError, setError, update, timerName, now } = state;
  const sheet = data ? openSheet : null;
  const selectedEvents = schedule[selected];
  const waiting = !data || !state.ready || (!selectedEvents && !error);
  const timeline = useMemo(() => data
    ? buildTimeline(selected, data, selectedEvents ?? []) : emptyTimeline(), [data, selected, selectedEvents]);
  const entries = data && timelineEntryOptions(data);
  const rowNames = useMemo(() => accessibilityNames(timeline.rows.map(row =>
    row.kind === 'prep' ? `${row.meal.slot}の${row.title}` : row.title)), [timeline.rows]);
  const skippedNames = useMemo(() => accessibilityNames(timeline.skipped.map(row => row.title)), [timeline.skipped]);
  const assignments = data?.assignments;
  const missing = useMemo(() => assignments ? missingCalendarAssignments(assignments, calendars) : [], [assignments, calendars]);
  function open(next: OpenSheet, source: TapRef) {
    opener.current = source;
    setPresentation({ sheet: next, visible: true });
  }
  const openAssignments = (source: TapRef) => open({ kind: 'settings', initialSection: 'calendars' }, source);
  const close = () => setPresentation(current => {
    if (!current || current.sheet !== sheet) return current;
    // iOS sends onDismiss after the modal has left the screen.
    return Platform.OS === 'ios' ? { ...current, visible: false } : null;
  });
  const modalProps = {
    visible: presentation?.visible ?? false,
    onDismiss: () => setPresentation(current => current?.sheet === sheet && !current.visible ? null : current),
  };
  useEffect(() => {
    const source = opener.current;
    if (openSheet || waiting || !source) return;
    const frame = requestAnimationFrame(() => {
      if (source !== opener.current) return;
      const target = source.current ?? settingsButton.current;
      opener.current = null;
      if (!target) return;
      if (Platform.OS === 'web') target.focus();
      else AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [openSheet, waiting]);

  async function saveForSheet(change: (previous: DayData) => DayData) {
    const ok = await update(change);
    if (ok) close();
    return ok;
  }

  function selectDay(day: string) {
    if (!isInDateStrip(day, range)) return;
    close();
    setError('');
    setSelection(previous => day === previous.day ? previous : { day, direction: day < previous.day ? -1 : 1 });
  }

  function toggle(row: CompletableRow) {
    void update(previous => toggleCompletion(previous, selected, row, Date.now()), true);
  }

  async function changeRoutine(day: string, row: RoutineRow, change: DayChange, skipped?: boolean) {
    if (!hasChange(change) && skipped === undefined) { close(); return true; }
    return saveForSheet(previous => changeRoutineForDay(previous, day, row, change, skipped));
  }

  function toggleItem(row: BagRow, id: string) {
    const now = Date.now();
    void update(previous => {
      const current = previous.bags[selected] ?? row.record;
      const items = current.items ?? row.items;
      if (!items.some(item => item.id === id)) return previous;
      const checked = current.checked.includes(id) ? current.checked.filter(item => item !== id) : [...current.checked, id];
      const completedAt = bagCount(items, checked) === items.length ? now : undefined;
      return { ...previous, bags: { ...previous.bags, [selected]: { ...current, items, checked, completedAt } } };
    }, true);
  }

  function skipBag(day: string, row: BagRow, skipped: boolean) {
    return saveForSheet(previous => setBagSkipped(previous, day, row, skipped));
  }

  function askToStart(row: TimerRow, minutes: Minutes, mode: Timer['mode'], source: TapRef) {
    const launch = async () => {
      if (startingTimer.current) return;
      startingTimer.current = true;
      try {
        try {
          if (mode === 'countdown') await askForTimerNotifications();
        } catch {
          setError('通知の許可を確認できませんでした');
        }
        void update(previous => {
          const current = previous.timer;
          if (current?.day === selected && current.rowId === row.id && (current.status === 'running' || current.status === 'paused')) return previous;
          const timer = startTimer(selected, row.id, minutes, mode, Date.now());
          if (row.kind === 'dayItem') {
            const item = previous.dayItems[row.itemId];
            if (item?.day !== selected || !item.timer || item.completedAt !== undefined) return previous;
            return { ...previous, timer };
          }
          const record = routineRecord(previous, selected, row);
          if (record.completedAt !== undefined || record.skipped) return previous;
          return { ...previous, timer, records: { ...previous.records, [recordKey(selected, row.routineId)]: record } };
        }, true);
      } finally {
        startingTimer.current = false;
      }
    };
    if (needsTimerSwitchConfirmation(data?.timer ?? null, { day: selected, rowId: row.id })) {
      open({ kind: 'timer', start: launch }, source);
    } else void launch();
  }

  function updateTimer(target: Pick<Timer, 'day' | 'rowId'>, change: (timer: Timer, at: number) => Timer | null) {
    void update(previous => {
      if (previous.timer?.day !== target.day || previous.timer.rowId !== target.rowId) return previous;
      const timer = change(previous.timer, Date.now());
      return timer === previous.timer ? previous : { ...previous, timer };
    }, true);
  }

  const finishedTimer = data?.timer?.status === 'finished' ? data.timer : null;
  const loadMessage = loadError && {
    'newer-version': 'このアプリより新しい版で保存されたデータです。データは消していません。アプリを最新にしてから開いてください。',
    'migration-failed': '保存したデータを新しい形に直せませんでした。データは消していません。',
    'read-failed': '保存したデータを読み込めませんでした',
  }[loadError];
  const timeWidth = wide ? 64 : 45;
  function weekArrow(step: -1 | 1) {
    return (
      <Tap label={step < 0 ? '前の7日' : '次の7日'} reduce={reduce}
        disabled={step < 0 ? !canGoBack : !canGoForward} onPress={() => moveWeek(step)}
        contentStyle={[styles.button, styles.dateArrow]}>
        <Text style={styles.dateHeading}>{step < 0 ? '‹' : '›'}</Text>
      </Tap>
    );
  }
  return (
    <SafeAreaView style={styles.root}>
      <Background reduce={reduce} />
      <ScrollView testID="day-scroll" keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scroll, wide && { paddingTop: 36 }]}>
        <View style={styles.frame}>
          {waiting ? loadMessage ? (
            <View style={styles.head}>
              <Text accessibilityRole="header" style={styles.title}>1日の流れ</Text>
              <Text accessibilityRole="alert" style={styles.alert}>{loadMessage}</Text>
              {loadError !== 'newer-version' && <Button reduce={reduce} label="再読み込み" onPress={() => {
                close();
                state.retry();
              }} />}
            </View>
          ) : <Skeleton wide={wide} reduce={reduce} width={Math.min(width, 1060)} /> : (
            <Animated.View testID="day-screen" style={styles.frame} entering={reduce ? undefined : FadeIn.duration(240)}>
              <View style={styles.head}>
                <View style={styles.headerLine}>
                  <Text accessibilityRole="header" style={[styles.title, wide && styles.titleWide]}>1日の流れ</Text>
                  <Button label="設定" buttonRef={settingsButton} reduce={reduce} onPress={source => open({ kind: 'settings' }, source)} />
                </View>
                <View {...swipe.panHandlers} style={width < 352 && { marginHorizontal: -16 }}>
                  <Glass style={styles.dateStrip}>
                    {inlineArrows && weekArrow(-1)}
                    <View style={styles.days} testID="date-strip">
                      {selectedIndex >= 0 && <DaySelection index={selectedIndex} reduce={reduce} />}
                      {slots.map((day, index) => {
                        if (!day) return <View key={`outside-${index}`} style={styles.dayCell} />;
                        const date = localDate(day);
                        const weekday = date.getDay();
                        const dot = dayHasItems(day, data, schedule[day] ?? []);
                        return (
                          <Tap key={day} testID={`date-${day}`} label={dateLabel(day)} reduce={reduce} gloss
                            selected={selected === day} onPress={() => selectDay(day)} style={styles.dayCell}
                            contentStyle={[styles.dayButton, day === today && selected !== day && styles.dayToday]}>
                            <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.weekday, weekday === 0 && { color: palette.sunday },
                              weekday === 6 && { color: palette.saturday }]}>{day === today ? '今日' : weekdays[weekday]}</Text>
                            <Text style={styles.dayNumber}>{date.getDate()}</Text>
                            <View style={[styles.dateDot, !dot && { opacity: 0 }]} />
                          </Tap>
                        );
                      })}
                    </View>
                    {inlineArrows && weekArrow(1)}
                  </Glass>
                </View>
                <View style={inlineArrows ? styles.headerLine : styles.compactDateLine}>
                  <View style={!inlineArrows && styles.dateHeadingColumn}>
                    <Enter key={selected} reduce={reduce}>
                      <Text testID="selected-day" accessibilityRole="header" numberOfLines={inlineArrows ? undefined : 1}
                        adjustsFontSizeToFit={!inlineArrows}
                        style={[styles.dateHeading, !inlineArrows && styles.compactDateHeading,
                          !inlineArrows && Platform.OS === 'web' && { fontSize: headingFontSize }]}>
                        {dateLabel(selected)}
                      </Text>
                    </Enter>
                  </View>
                  <View style={styles.dateActions}>
                    {!inlineArrows && weekArrow(-1)}
                    <Button label="今日" reduce={reduce} disabled={selected === today} disabledStyle={styles.todayDisabled}
                      onPress={() => { setWeek(0); selectDay(today); }} />
                    {!inlineArrows && weekArrow(1)}
                  </View>
                </View>
              </View>
              {error !== '' && (
                <View style={styles.spread}>
                  <Text accessibilityRole="alert" style={styles.alert}>{error}</Text>
                  <Button label="閉じる" accessibilityLabel="エラーの知らせを閉じる" reduce={reduce} onPress={() => setError('')} />
                </View>
              )}
              {finishedTimer && (
                <Glass small style={[styles.spread, { paddingHorizontal: 14 }]}>
                  <Text accessibilityRole="alert" numberOfLines={1} adjustsFontSizeToFit style={[styles.bodyText, { flex: 1 }]}>{timerName}のタイマーが終了しました</Text>
                  <Button label="閉じる" accessibilityLabel={`${timerName}の終了通知を閉じる`} reduce={reduce} onPress={() =>
                    updateTimer(finishedTimer, (timer, at) => stopTimer(timer, 'dismiss', at))} />
                </Glass>
              )}
              <View key={selected} testID="day-content" style={[styles.body, wide && styles.bodyWide]}>
                <View style={[styles.sidebar, wide && styles.sidebarWide]}>
                  <Text accessibilityRole="header" style={styles.heading}>予定</Text>
                  <View style={styles.cardStack}>
                    {data.people.map((person, index) => {
                      const events = timeline.cards.filter(event => event.personId === person.id);
                      if (!events.length) return null;
                      return (
                        <Enter key={person.id} reduce={reduce} delay={index * 55}>
                          <Glass testID="person-card" style={styles.personCard}>
                            <View style={styles.personTop}>
                              <View style={[styles.personDot, { backgroundColor: person.color }]} />
                              <Text style={styles.personName}>{person.name}</Text>
                              <Text style={styles.tag}>{events.length}件</Text>
                            </View>
                            {events.map((event, index) => (
                              <View key={`${event.id}/${index}`} style={styles.personEvent}>
                                <Text style={styles.timeSub}>{event.allDay ? '終日' : formatTime(minuteOfDay(new Date(event.start)))}</Text>
                                <Text style={styles.eventTitle}>{event.title}</Text>
                              </View>
                            ))}
                          </Glass>
                        </Enter>
                      );
                    })}
                    {calendars?.status !== 'allowed' && calendars?.status !== 'sample' ? (
                      <CalendarAccess key={calendars?.status} status={calendars?.status} refresh={state.refreshCalendars} reduce={reduce} />
                    ) : calendars.status === 'allowed' && !data.assignments.length ? (
                      <View style={styles.field}>
                        <Text style={styles.sub}>カレンダーが未割り当てです</Text>
                        <Button label="カレンダーを割り当てる" reduce={reduce} onPress={openAssignments} />
                      </View>
                    ) : missing.length ? (
                      <View style={styles.field}>
                        <Text style={styles.sub}>割り当てたカレンダーが見つかりません</Text>
                        <Button label="設定で確かめる" reduce={reduce} onPress={openAssignments} />
                      </View>
                    ) : !timeline.cards.length && <Text style={styles.sub}>予定なし</Text>}
                  </View>
                </View>
                <View style={styles.timeline}>
                  <View style={styles.spread}>
                    <Text accessibilityRole="header" style={styles.heading}>時系列</Text>
                    <Button label="項目を足す" reduce={reduce} primary onPress={source => open({ kind: 'dayItem', day: selected }, source)} />
                  </View>
                  <View style={styles.tracks} testID="timeline">
                    <View pointerEvents="none" style={[styles.rule, { left: timeWidth + 13.5 }]} />
                    {timeline.rows.map((row, index) => {
                      const name = rowNames[index];
                      const bagNames = row.kind === 'bag' ? accessibilityNames(row.items.map(item => item.title)) : [];
                      const done = 'completedAt' in row && row.completedAt !== undefined;
                      const itemRow = row.kind === 'routine' || row.kind === 'dayItem' ? row : undefined;
                      const basis = 'basis' in row ? row.basis : undefined;
                      const time = row.time;
                      const target = { day: selected, rowId: row.id };
                      const currentTimer = data.timer?.rowId === target.rowId && data.timer.day === target.day ? data.timer : null;
                      const person = row.kind === 'event' ? data.people.find(item => item.id === row.event.personId) : undefined;
                      function editRow(source: TapRef) {
                        if (row.kind === 'meal') open({ kind: 'meal', meal: row.meal }, source);
                        if (row.kind === 'routine') open({ kind: 'routine', day: selected, row }, source);
                        if (row.kind === 'dayItem') {
                          const item = data?.dayItems[row.itemId];
                          if (item) open({ kind: 'dayItem', day: selected, item }, source);
                        }
                      }
                      const info = (
                        <>
                          <Text testID="row-title" style={[styles.rowTitle, done && styles.done]}>{row.title}</Text>
                          {row.kind === 'meal' && row.meal.dishes.length > 0 && (
                            <Text style={styles.bodyText}>{row.meal.dishes.join('＋')}</Text>
                          )}
                          {row.kind === 'event' && person && <Text style={styles.sub}>{person.name}</Text>}
                          {row.note ? <Text style={styles.sub}>{row.note}</Text> : null}
                          {basis !== undefined && <Text style={styles.sub}>{formatTime(basis)}の予定の前に</Text>}
                          {row.kind === 'bag' && row.missing && <Text style={styles.sub}>予定が見つかりません</Text>}
                          {row.kind === 'bag' && <Text style={styles.tag}>外出の前に</Text>}
                          {!!itemRow?.duration && <Text style={styles.sub}>約{itemRow.duration}分</Text>}
                          {itemRow?.timer && <Text style={styles.tag}>タイマーつき</Text>}
                          {row.kind === 'routine' && hasChange(row.change) && <Text style={styles.tag}>日だけ変更</Text>}
                        </>
                      );
                      return (
                        <Enter key={row.id} reduce={reduce} direction={direction} delay={Math.min(index, 8) * 28}>
                          <Completion testID={`row-${row.id}`} style={styles.row} done={done} reduce={reduce}>
                            <View style={[styles.timeColumn, { width: timeWidth }]}>
                              <Text style={styles.time}>{time.mode === 'band' ? time.band : formatTime(time.minute)}</Text>
                              {time.mode === 'approx' && <Text style={styles.timeSub}>ごろ</Text>}
                              {row.kind === 'event' && <Text style={styles.timeSub}>{`–${formatTime(minuteOfDay(new Date(row.event.end)))}`}</Text>}
                            </View>
                            <View style={styles.nodeColumn}><View style={[styles.node, person && { backgroundColor: person.color }]} /></View>
                            <Glass small style={styles.rowCard}>
                              <View style={styles.rowMain}>
                                {row.kind === 'meal' || itemRow?.chore ? (
                                  <Tap style={styles.rowInfo} contentStyle={styles.rowInfoContent}
                                    reduce={reduce} label={`${name}を編集`} onPress={editRow}>{info}</Tap>
                                ) : <View style={[styles.rowInfo, styles.rowInfoContent]}>{info}</View>}
                                <View style={styles.actions}>
                                  {itemRow && !itemRow.chore && (
                                    <EditButton reduce={reduce} label={`${name}を編集`} onPress={editRow} />
                                  )}
                                  {row.kind === 'bag' && (
                                    <EditButton reduce={reduce} label={`${name}を編集`} onPress={source => open({ kind: 'bag', day: selected, row }, source)} />
                                  )}
                                  {(row.kind === 'routine' || row.kind === 'dayItem' || row.kind === 'prep') && (
                                    <Tap reduce={reduce} label={`${name}の完了`}
                                      checked={done} onPress={() => toggle(row)}
                                      contentStyle={styles.check}>
                                      <CheckMark checked={done} reduce={reduce} />
                                    </Tap>
                                  )}
                                </View>
                              </View>
                              {itemRow?.timer && !done && (
                                <TimerControl key={itemRow.timer} rowTitle={name} defaultMinutes={itemRow.timer} timer={currentTimer} now={now} reduce={reduce}
                                  onStart={(minutes, mode, source) => askToStart(itemRow, minutes, mode, source)}
                                  onChangeMode={mode => updateTimer(target, (timer, at) => changeTimerMode(timer, target, mode, at))}
                                  onSelectLength={minutes => updateTimer(target, (timer, at) => selectTimerLength(timer, target, minutes, at))}
                                  onPause={() => updateTimer(target, pauseTimer)} onResume={() => updateTimer(target, resumeTimer)}
                                  onReset={() => updateTimer(target, (timer, at) => stopTimer(timer, 'reset', at))} />
                              )}
                              {row.kind === 'bag' && (
                                <View style={styles.detail}>
                                  <View style={styles.spread}>
                                    <Text style={styles.sub}>絶対に持っていくもの</Text>
                                    <Text testID="bag-count" style={styles.tag}>{bagCount(row.items, row.record.checked)}/{row.items.length}</Text>
                                  </View>
                                  {row.items.map((item, itemIndex) => {
                                    const checked = row.record.checked.includes(item.id);
                                    return (
                                      <Tap key={item.id} reduce={reduce} label={item.title} accessibilityLabel={bagNames[itemIndex]} checked={checked}
                                        onPress={() => toggleItem(row, item.id)} contentStyle={styles.bagItem}>
                                        <CheckMark checked={checked} reduce={reduce} square />
                                        <Text style={[styles.bodyText, checked && styles.done]}>{item.title}</Text>
                                      </Tap>
                                    );
                                  })}
                                </View>
                              )}
                              {(row.kind === 'meal' || row.kind === 'prep') && row.showRecipe && (
                                <View style={[styles.detail, { alignItems: 'flex-start' }]}>
                                  <Button label="レシピを見る" accessibilityLabel={`${row.meal.slot}のレシピを見る`} reduce={reduce}
                                    onPress={source => open({ kind: 'recipe', meal: row.meal }, source)} />
                                </View>
                              )}
                            </Glass>
                          </Completion>
                        </Enter>
                      );
                    })}
                  </View>
                  {timeline.skipped.length > 0 && (
                    <>
                      <Text accessibilityRole="header" style={styles.heading}>休みにした項目</Text>
                      {timeline.skipped.map((row, index) => (
                        <Glass key={row.id} small style={[styles.spread, { paddingHorizontal: 12 }]}>
                          <Text style={[styles.bodyText, { flex: 1 }]}>{row.title}</Text>
                          <Button label="戻す" accessibilityLabel={`${skippedNames[index]}を戻す`} reduce={reduce} onPress={() => {
                            if (row.kind === 'routine') void changeRoutine(selected, row, {}, false);
                            if (row.kind === 'bag') void skipBag(selected, row, false);
                          }} />
                        </Glass>
                      ))}
                    </>
                  )}
                  {(entries?.showRoutineRegistration || entries?.showSamples) && (
                    <View style={styles.wrap} testID="timeline-setup-actions">
                      {entries.showRoutineRegistration && (
                        <Button label="繰り返しの項目を登録する" reduce={reduce}
                          onPress={source => open({ kind: 'settings', initialSection: 'routines' }, source)} />
                      )}
                      {entries.showSamples && <Button label="見本を入れる" reduce={reduce} onPress={() => {
                        void update(previous => insertSamples(previous, today));
                      }} />}
                    </View>
                  )}
                </View>
              </View>
            </Animated.View>
          )}
        </View>
      </ScrollView>
      {data && !data.settings.onboardingComplete && (
        <OnboardingSheet status={calendars?.status} refresh={state.refreshCalendars} reduce={reduce}
          finish={() => update(completeOnboarding)} />
      )}
      {sheet?.kind === 'routine' && (
        <Sheet {...modalProps} title="この日だけ編集" close={close} reduce={reduce}>
          <EditRoutine key={`${sheet.day}/${sheet.row.id}`} row={sheet.row} reduce={reduce} save={change => changeRoutine(sheet.day, sheet.row, change)}
            skip={() => changeRoutine(sheet.day, sheet.row, {}, true)} />
        </Sheet>
      )}
      {sheet?.kind === 'dayItem' && data && (
        <Sheet {...modalProps} title={sheet.item ? '項目の編集' : '項目を足す'} close={close} reduce={reduce}>
          <EditDayItem key={`${sheet.day}/${sheet.item?.id ?? 'new'}`} item={sheet.item} day={sheet.day} dayItems={data.dayItems} reduce={reduce}
            save={fields => {
              const { day, item } = sheet;
              if (item) return saveForSheet(previous => editDayItem(previous, day, item.id, fields));
              const id = newDayItemId();
              return saveForSheet(previous => addDayItem(previous, day, id, fields));
            }}
            remove={id => saveForSheet(previous => removeDayItem(previous, sheet.day, id))} />
        </Sheet>
      )}
      {sheet?.kind === 'recipe' && (
        <Sheet {...modalProps} title="レシピ" close={close} reduce={reduce}><RecipeContent meal={sheet.meal} /></Sheet>
      )}
      {sheet?.kind === 'meal' && data && (
        <Sheet {...modalProps} title={sheet.meal.slot} close={close} reduce={reduce}>
          <EditMeal key={mealKey(sheet.meal.day, sheet.meal.slot)} meal={sheet.meal} meals={data.meals}
            reduce={reduce} save={edit => saveForSheet(previous => saveMeal(previous, edit))} />
        </Sheet>
      )}
      {sheet?.kind === 'bag' && data && (
        <Sheet {...modalProps} title="持ち物の確認" close={close} reduce={reduce}>
          <BagEditor key={sheet.day} day={sheet.day} today={today} assignments={data.assignments}
            eventId={sheet.row.record.event.id} candidates={timeline.candidates} update={update} reduce={reduce}
            closeAfterSave={close} skip={() => void skipBag(sheet.day, sheet.row, true)} />
        </Sheet>
      )}
      {sheet?.kind === 'settings' && data && (
        <SettingsSheet {...modalProps} data={data} calendars={calendars} refreshCalendars={state.refreshCalendars}
          update={update} clearAll={state.clearAll} close={close} reduce={reduce} initialSection={sheet.initialSection} />
      )}
      {sheet?.kind === 'timer' && (
        <Sheet {...modalProps} title="動作中のタイマーを切り替えますか？" close={close} reduce={reduce}>
          <Button reduce={reduce} label="切り替えてスタート" primary onPress={() => { close(); sheet.start(); }} />
        </Sheet>
      )}
    </SafeAreaView>
  );
}

function BagEditor({ day, today, assignments, eventId, candidates, update, reduce, closeAfterSave, skip }: {
  day: string; today: string; assignments: DayData['assignments']; eventId: string; candidates: CalendarEvent[];
  update: (change: (previous: DayData) => DayData) => Promise<boolean>; reduce: boolean; closeAfterSave: () => void; skip: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function choose(id: string) {
    setBusy(true);
    setError('');
    try {
      const events = await readEvents([day], assignments, today);
      let found = false;
      const saved = await update(previous => {
        const next = changeBagEvent(previous, day, id, events);
        found = next !== previous;
        return next;
      });
      if (!saved) setError('変更を保存できませんでした');
      else if (!found) setError('予定が見つかりません');
      else closeAfterSave();
    } catch {
      setError('予定を読み込めませんでした');
    } finally {
      setBusy(false);
    }
  }
  const labels = candidates.map(event => `${formatTime(minuteOfDay(new Date(event.start)))} ${event.title}`);
  const names = accessibilityNames(labels);
  return (
    <>
      <Text style={styles.fieldLabel}>外出の予定</Text>
      <View style={styles.wrap}>
        {candidates.map((event, index) => (
          <Button key={event.id} label={labels[index]} accessibilityLabel={names[index]}
            selected={event.id === eventId} disabled={busy || event.id === eventId} reduce={reduce} onPress={() => void choose(event.id)} />
        ))}
      </View>
      {!!error && <Text accessibilityRole="alert" style={styles.alert}>{error}</Text>}
      <Button reduce={reduce} label="この日は表示しない" disabled={busy} onPress={skip} />
    </>
  );
}
