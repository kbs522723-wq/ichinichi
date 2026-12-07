import { useMemo, useRef, useState } from 'react';
import { Linking, PanResponder, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Background } from './atmosphere';
import { dateLabel, dayKey, formatTime, localDate, minuteOfDay, offsetDay, weekdays } from './dates';
import { Glass } from './glass';
import { type Assignment, type CalendarEvent, type DayChange, type DayData, type Meal, type Minutes, type TimelineRow, type Timer, hasChange, mealKey, recordKey } from './model';
import { Button, CheckMark, Completion, DaySelection, Enter, Skeleton, Tap, useLessMotion } from './motion';
import { askForTimerNotifications } from './notifications';
import { readEvents } from './calendarSource';
import { EditMeal, EditRoutine, RecipeContent, Sheet } from './sheets';
import { palette, styles, wideScreen } from './styles';
import { TimerControl } from './TimerControl';
import { bagCount, buildTimeline, dayHasItems, eventsOnDay, newBagRecord, routineRecord } from './timeline';
import { pauseOrResume, startTimer } from './timer';
import { useDayData } from './useDayData';

type RoutineRow = Extract<TimelineRow, { kind: 'routine' }>;
type BagRow = Extract<TimelineRow, { kind: 'bag' }>;
type OpenSheet = { kind: 'routine'; row: RoutineRow } | { kind: 'bag'; row: BagRow } |
  { kind: 'recipe' | 'meal'; meal: Meal } | { kind: 'calendar' } |
  { kind: 'timer'; start: () => void };

function emptyTimeline() {
  return { rows: [] as TimelineRow[], skipped: [] as TimelineRow[], cards: [] as CalendarEvent[], candidates: [] as CalendarEvent[] };
}

export default function DayScreen() {
  const [today] = useState(() => dayKey(new Date()));
  const [selection, setSelection] = useState<{ day: string; direction: -1 | 0 | 1 }>({ day: today, direction: 0 });
  const { day: selected, direction } = selection;
  const [week, setWeek] = useState(0);
  const [openSheet, setSheet] = useState<OpenSheet | null>(null);
  const [sheetError, setSheetError] = useState('');
  const [calendarBusy, setCalendarBusy] = useState(false);
  const startingTimer = useRef(false);
  const { width } = useWindowDimensions();
  const wide = width >= wideScreen;
  const reduce = useLessMotion();
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => offsetDay(today, week * 7 + index)), [today, week]);
  const selectedIndex = days.indexOf(selected);
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, state) => Math.abs(state.dx) > 18 && Math.abs(state.dx) > Math.abs(state.dy) * 1.5,
    onPanResponderRelease: (_, state) => {
      if (Math.abs(state.dx) > 40) setWeek(previous => Math.max(-52, Math.min(52, previous + (state.dx < 0 ? 1 : -1))));
    },
  }), []);
  const state = useDayData(today, selected, days);
  const { data, schedule, calendars, error, loadError, setError, update, timerName, now } = state;
  const sheet = data ? openSheet : null;
  const selectedEvents = schedule[selected];
  const timeline = useMemo(() => data
    ? buildTimeline(selected, data, selectedEvents ?? []) : emptyTimeline(), [data, selected, selectedEvents]);
  const [calendarModalNotice, setCalendarModalNotice] = useState(false);
  const close = () => setSheet(null);
  function show(next: OpenSheet) {
    setSheetError('');
    setSheet(next);
  }

  function selectDay(day: string) {
    setSheet(null);
    setError('');
    setSelection(previous => day === previous.day ? previous : { day, direction: day < previous.day ? -1 : 1 });
  }

  function toggle(row: RoutineRow | Extract<TimelineRow, { kind: 'prep' }>) {
    const completedAt = row.completedAt === undefined ? Date.now() : undefined;
    void update(previous => {
      if (row.kind === 'prep') {
        const key = mealKey(selected, row.meal.slot);
        return { ...previous, meals: { ...previous.meals, [key]: { ...previous.meals[key], prepCompletedAt: completedAt } } };
      }
      const key = recordKey(selected, row.routineId);
      const current = routineRecord(previous, selected, row);
      const timer = completedAt !== undefined && previous.timer?.day === selected && previous.timer.rowId === row.id
        ? null : previous.timer;
      return { ...previous, timer, records: { ...previous.records, [key]: { ...current, completedAt } } };
    }, true);
  }

  async function changeRoutine(row: RoutineRow, change: DayChange, skipped?: boolean) {
    if (!hasChange(change) && skipped === undefined) { close(); return true; }
    const ok = await update(previous => {
      const key = recordKey(selected, row.routineId);
      const current = routineRecord(previous, selected, row);
      const timer = skipped && previous.timer?.day === selected && previous.timer.rowId === row.id ? null : previous.timer;
      return {
        ...previous, timer,
        records: { ...previous.records, [key]: {
          ...current, change: { ...current.change, ...change }, skipped: skipped ?? current.skipped,
        } },
      };
    });
    if (ok) close();
    return ok;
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

  async function skipBag(row: BagRow, skipped: boolean) {
    const ok = await update(previous => ({
      ...previous, bags: { ...previous.bags, [selected]: { ...(previous.bags[selected] ?? row.record), skipped } },
    }));
    if (ok) close();
  }

  async function changeBagEvent(event: CalendarEvent) {
    if (!data) return;
    setSheetError('');
    setCalendarBusy(true);
    try {
      const events = await readEvents([selected], data.assignments, today);
      const chosen = buildTimeline(selected, data, events).candidates.find(item => item.id === event.id);
      if (!chosen) { setSheetError('予定が見つかりません'); return; }
      if (await update(previous => ({
        ...previous, bags: { ...previous.bags, [selected]: newBagRecord(selected, chosen) },
      }))) close();
      else setSheetError('変更を保存できませんでした');
    } catch {
      setSheetError('予定を読み込めませんでした');
    } finally {
      setCalendarBusy(false);
    }
  }

  function askToStart(row: RoutineRow, minutes: Minutes, mode: Timer['mode']) {
    const launch = async () => {
      if (startingTimer.current) return;
      startingTimer.current = true;
      try {
        try {
          await askForTimerNotifications();
        } catch {
          setError('通知の許可を確認できませんでした');
        }
        const at = Date.now();
        await update(previous => ({
          ...previous, timer: startTimer(selected, row.id, minutes, mode, at),
          records: { ...previous.records, [recordKey(selected, row.routineId)]: routineRecord(previous, selected, row) },
        }));
      } finally {
        startingTimer.current = false;
      }
    };
    const timer = data?.timer;
    if ((timer?.status === 'running' || timer?.status === 'paused') && (timer.day !== selected || timer.rowId !== row.id)) {
      show({ kind: 'timer', start: launch });
    } else void launch();
  }

  function updateTimer(row: RoutineRow, pause: boolean) {
    const at = Date.now();
    void update(previous => previous.timer?.day === selected && previous.timer.rowId === row.id
      ? { ...previous, timer: pause ? pauseOrResume(previous.timer, at) : null } : previous);
  }

  async function setPerson(calendar: { id: string; name: string }, personId?: string) {
    const assignment: Assignment[] = personId ? [{ calendarId: calendar.id, name: calendar.name, personId }] : [];
    if (!(await update(previous => ({
      ...previous, assignments: [...previous.assignments.filter(value => value.calendarId !== calendar.id), ...assignment],
    })))) setSheetError('変更を保存できませんでした');
  }

  const waiting = !data || !state.ready || (!selectedEvents && !error);
  const loadMessage = loadError && {
    'newer-version': 'このアプリより新しい版で保存されたデータです。データは消していません。アプリを最新にしてから開いてください。',
    'migration-failed': '保存したデータを新しい形に直せませんでした。データは消していません。',
    'read-failed': '保存したデータを読み込めませんでした',
  }[loadError];
  const timeWidth = wide ? 64 : 45;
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
                setSheet(null);
                state.retry();
              }} />}
            </View>
          ) : <Skeleton wide={wide} reduce={reduce} width={Math.min(width, 1060)} /> : (
            <Animated.View testID="day-screen" style={styles.frame} entering={reduce ? undefined : FadeIn.duration(240)}>
              <View style={styles.head}>
                <View style={styles.headerLine}>
                  <Text accessibilityRole="header" style={[styles.title, wide && styles.titleWide]}>1日の流れ</Text>
                  {calendars?.status !== 'sample' && (
                    <Button label="カレンダー" reduce={reduce} onPress={() => {
                      setCalendarModalNotice(false);
                      show({ kind: 'calendar' });
                    }} />
                  )}
                </View>
                <View {...swipe.panHandlers}>
                  <Glass style={styles.dateStrip}>
                    <Tap label="前の7日" reduce={reduce} disabled={week <= -52} onPress={() => setWeek(week - 1)}
                      contentStyle={[styles.button, styles.dateArrow, { minWidth: 30 }]}>
                      <Text style={styles.dateHeading}>‹</Text>
                    </Tap>
                    <View style={styles.days} testID="date-strip">
                      {selectedIndex >= 0 && <DaySelection index={selectedIndex} reduce={reduce} />}
                      {days.map(day => {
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
                    <Tap label="次の7日" reduce={reduce} disabled={week >= 52} onPress={() => setWeek(week + 1)}
                      contentStyle={[styles.button, styles.dateArrow, { minWidth: 30 }]}>
                      <Text style={styles.dateHeading}>›</Text>
                    </Tap>
                  </Glass>
                </View>
                <View style={styles.headerLine}>
                  <Enter key={selected} reduce={reduce}>
                    <Text testID="selected-day" accessibilityRole="header" style={styles.dateHeading}>{dateLabel(selected)}</Text>
                  </Enter>
                  <Button label="今日" reduce={reduce} disabled={selected === today} disabledStyle={styles.todayDisabled}
                    onPress={() => { setWeek(0); selectDay(today); }} />
                </View>
              </View>
              {error !== '' && (
                <View style={styles.spread}>
                  <Text accessibilityRole="alert" style={styles.alert}>{error}</Text>
                  <Button label="閉じる" reduce={reduce} onPress={() => setError('')} />
                </View>
              )}
              {data.timer?.status === 'finished' && (
                <Glass small style={[styles.spread, { paddingHorizontal: 14 }]}>
                  <Text accessibilityRole="alert" style={[styles.bodyText, { flex: 1 }]}>{timerName}のタイマーが終了しました</Text>
                  <Button label="閉じる" reduce={reduce} onPress={() => void update(previous => ({ ...previous, timer: null }))} />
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
                    {!timeline.cards.length && (
                      <Text style={styles.sub}>{calendars?.status === 'denied' ? 'カレンダーのアクセス許可が必要です'
                        : calendars?.status === 'allowed' && !data.assignments.length ? 'カレンダーが未割り当てです' : '予定なし'}</Text>
                    )}
                  </View>
                </View>
                <View style={styles.timeline}>
                  <Text accessibilityRole="header" style={styles.heading}>時系列</Text>
                  <View style={styles.tracks} testID="timeline">
                    <View pointerEvents="none" style={[styles.rule, { left: timeWidth + 13.5 }]} />
                    {timeline.rows.map((row, index) => {
                      const done = 'completedAt' in row && row.completedAt !== undefined;
                      const basis = 'basis' in row ? row.basis : undefined;
                      const time = row.time;
                      const currentTimer = data.timer?.rowId === row.id && data.timer.day === selected ? data.timer : null;
                      const person = row.kind === 'event' ? data.people.find(item => item.id === row.event.personId) : undefined;
                      function editRow() {
                        if (row.kind === 'meal') show({ kind: 'meal', meal: row.meal });
                        if (row.kind === 'routine') show({ kind: 'routine', row });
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
                          {row.kind === 'routine' && !!row.duration && <Text style={styles.sub}>約{row.duration}分</Text>}
                          {row.kind === 'routine' && row.timer && <Text style={styles.tag}>タイマーつき</Text>}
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
                                {row.kind === 'meal' || (row.kind === 'routine' && row.chore) ? (
                                  <Tap style={styles.rowInfo} reduce={reduce} label={`${row.title}を編集`} onPress={editRow}>{info}</Tap>
                                ) : <View style={styles.rowInfo}>{info}</View>}
                                <View style={styles.actions}>
                                  {row.kind === 'routine' && !row.chore && (
                                    <Tap reduce={reduce} label={`${row.title}を編集`} onPress={editRow} contentStyle={styles.check}>
                                      <Text style={styles.buttonText}>編集</Text>
                                    </Tap>
                                  )}
                                  {row.kind === 'bag' && (
                                    <Tap reduce={reduce} label="持ち物の確認を編集" onPress={() => show({ kind: 'bag', row })} contentStyle={styles.check}>
                                      <Text style={styles.buttonText}>編集</Text>
                                    </Tap>
                                  )}
                                  {(row.kind === 'routine' || row.kind === 'prep') && (
                                    <Tap reduce={reduce} label={`${row.title}の完了`} checked={done} onPress={() => toggle(row)}
                                      contentStyle={styles.check}>
                                      <CheckMark checked={done} reduce={reduce} />
                                    </Tap>
                                  )}
                                </View>
                              </View>
                              {row.kind === 'routine' && row.timer && !done && (
                                <TimerControl defaultMinutes={row.timer} timer={currentTimer} now={now} reduce={reduce}
                                  onStart={(minutes, mode) => askToStart(row, minutes, mode)}
                                  onPause={() => updateTimer(row, true)} onReset={() => updateTimer(row, false)} />
                              )}
                              {row.kind === 'bag' && (
                                <View style={styles.detail}>
                                  <View style={styles.spread}>
                                    <Text style={styles.sub}>絶対に持っていくもの</Text>
                                    <Text testID="bag-count" style={styles.tag}>{bagCount(row.items, row.record.checked)}/{row.items.length}</Text>
                                  </View>
                                  {row.items.map(item => {
                                    const checked = row.record.checked.includes(item.id);
                                    return (
                                      <Tap key={item.id} reduce={reduce} label={item.title} checked={checked}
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
                                  <Button label="レシピを見る" reduce={reduce} onPress={() => show({ kind: 'recipe', meal: row.meal })} />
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
                      {timeline.skipped.map(row => (
                        <Glass key={row.id} small style={[styles.spread, { paddingHorizontal: 12 }]}>
                          <Text style={[styles.bodyText, { flex: 1 }]}>{row.title}</Text>
                          <Button label="戻す" reduce={reduce} onPress={() => {
                            if (row.kind === 'routine') void changeRoutine(row, {}, false);
                            if (row.kind === 'bag') void skipBag(row, false);
                          }} />
                        </Glass>
                      ))}
                    </>
                  )}
                </View>
              </View>
            </Animated.View>
          )}
        </View>
      </ScrollView>
      {sheet?.kind === 'routine' && (
        <Sheet title="この日だけ編集" close={close} reduce={reduce}>
          <EditRoutine row={sheet.row} reduce={reduce} save={change => changeRoutine(sheet.row, change)}
            skip={() => changeRoutine(sheet.row, {}, true)} />
        </Sheet>
      )}
      {sheet?.kind === 'recipe' && (
        <Sheet title="レシピ" close={close} reduce={reduce}><RecipeContent meal={sheet.meal} /></Sheet>
      )}
      {sheet?.kind === 'meal' && (
        <Sheet title={sheet.meal.slot} close={close} reduce={reduce}>
          <EditMeal meal={sheet.meal} reduce={reduce} save={async meal => {
            const ok = await update(previous => ({ ...previous, meals: { ...previous.meals, [mealKey(meal.day, meal.slot)]: meal } }));
            if (ok) close();
            return ok;
          }} />
        </Sheet>
      )}
      {sheet?.kind === 'bag' && (
        <Sheet title="持ち物の確認" close={close} reduce={reduce}>
          <Text style={styles.fieldLabel}>外出の予定</Text>
          <View style={styles.wrap}>
            {timeline.candidates.map(event => (
              <Button key={event.id} label={`${formatTime(minuteOfDay(new Date(event.start)))} ${event.title}`}
                selected={event.id === sheet.row.record.event.id} disabled={calendarBusy || event.id === sheet.row.record.event.id}
                reduce={reduce} onPress={() => void changeBagEvent(event)} />
            ))}
          </View>
          {sheetError !== '' && <Text accessibilityRole="alert" style={styles.alert}>{sheetError}</Text>}
          <Button reduce={reduce} label="この日は表示しない" disabled={calendarBusy} onPress={() => void skipBag(sheet.row, true)} />
        </Sheet>
      )}
      {sheet?.kind === 'calendar' && data && (
        <Sheet title="カレンダーの割り当て" close={close} reduce={reduce}>
          {calendars?.status !== 'allowed' ? (
            <>
              <Button reduce={reduce} label="カレンダーを読む" onPress={() => {
                void state.refreshCalendars(true).then(value => setCalendarModalNotice(value?.status === 'denied'));
              }} />
              <Button reduce={reduce} label="iPhoneの設定を開く" onPress={() => void Linking.openSettings().catch(() => setCalendarModalNotice(true))} />
              {calendarModalNotice && <Text style={styles.sub}>カレンダーのアクセス許可が必要です</Text>}
            </>
          ) : (
            <>
              {!calendars.calendars.length && <Text style={styles.sub}>カレンダーがありません</Text>}
              {calendars.calendars.map(calendar => {
                const assigned = data.assignments.find(item => item.calendarId === calendar.id)?.personId;
                return (
                  <View key={calendar.id} style={styles.field}>
                    <Text style={styles.bodyText}>{calendar.name}</Text>
                    <View style={styles.wrap}>
                      <Button reduce={reduce} label="未割り当て" selected={!assigned} onPress={() => void setPerson(calendar)} />
                      {data.people.map(person => (
                        <Button key={person.id} reduce={reduce} label={person.name} selected={assigned === person.id}
                          onPress={() => void setPerson(calendar, person.id)} />
                      ))}
                    </View>
                  </View>
                );
              })}
              <Text style={styles.sub}>Google カレンダーは iPhone の設定で同期を有効にし、Google 側の同期対象と標準カレンダーの表示を確認してください。</Text>
            </>
          )}
          {sheetError !== '' && <Text accessibilityRole="alert" style={styles.alert}>{sheetError}</Text>}
        </Sheet>
      )}
      {sheet?.kind === 'timer' && (
        <Sheet title="動作中のタイマーを切り替えますか？" close={close} reduce={reduce}>
          <Button reduce={reduce} label="切り替えてスタート" primary onPress={() => { close(); sheet.start(); }} />
        </Sheet>
      )}
    </SafeAreaView>
  );
}
