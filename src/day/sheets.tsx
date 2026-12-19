import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import type { HostInstance, ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { ConfirmDelete } from './ConfirmDelete';
import { dayItemCopyCandidates, makeDayItemDraft, makeMealDraft, mealCopyCandidates, prepareMeal, recipePrepMinutes, type DayItemFields, type PreparedMeal } from './dayMutations';
import { dateLabel, formatTime } from './dates';
import { Glass, GlassScrim } from './glass';
import { mealKey, type Band, type DayChange, type DayData, type DayItem, type Meal, type Minutes, type Time, type TimelineRow } from './model';
import { Button, Tap } from './motion';
import { palette, styles } from './styles';
import { TimePicker } from './TimePicker';

const sheetSpring = { stiffness: 290, damping: 28, mass: 1, overshootClamping: true };

// 入力欄に入ったとき、その欄と直後の行（保存のボタンなど）が見えるまでシートの中を送る。
// 実機の iPhone 16 Pro ではキーボードが高く、持ち上げたシートの下端で保存が切れて押せなかった（2026-12-06、Mobile Next）。
// 送り先は欄の見出しの上端にそろえる。途中で止めると、上の欄の見出しが半分切れて見える。
type Reveal = { reveal: () => void; anchor: (node: HostInstance | null) => (() => void) | undefined };
const RevealContext = createContext<Reveal>({ reveal: () => {}, anchor: () => undefined });
const revealBelow = 96;
const anchorGap = 7;
// キーボードが出ている間は下に余白を足し、見出しの境目まで送れるようにする。
// 足さないと中身が送れる量（2026-12-06 のシミュレータでは31）で止まり、境目に届かない。
const keyboardRoom = 200;

export type SheetVisibility = { visible: boolean; onDismiss: () => void };

export function Sheet({ title, close, reduce, visible, onDismiss, locked = false, children }: PropsWithChildren<SheetVisibility & {
  title: string; close: () => void; reduce: boolean; locked?: boolean;
}>) {
  const { height } = useWindowDimensions();
  const sheetHeight = useSharedValue(0);
  const offset = useSharedValue(reduce ? 0 : height);
  const grabOffset = useRef(0);
  const leaving = useRef(false);
  const lock = useRef(locked);
  useLayoutEffect(() => {
    lock.current = locked;
    if (locked) {
      leaving.current = false;
      cancelAnimation(offset);
      offset.value = 0;
    }
  }, [locked, offset]);
  const currentClose = useRef(close);
  useEffect(() => { currentClose.current = close; }, [close]);
  const finish = useCallback(() => {
    if (!lock.current && leaving.current) currentClose.current();
  }, []);

  useEffect(() => {
    if (leaving.current) {
      if (reduce) finish();
      return;
    }
    offset.value = reduce ? 0 : withSpring(0, sheetSpring);
    return () => cancelAnimation(offset);
  }, [finish, offset, reduce]);

  const dismiss = useCallback((velocity = 0) => {
    if (lock.current || leaving.current) return;
    leaving.current = true;
    if (reduce) close();
    else {
      const distance = sheetHeight.value || height;
      offset.value = withSpring(distance, { ...sheetSpring, velocity }, finished => {
        if (finished) scheduleOnRN(finish);
      });
    }
  }, [close, finish, height, offset, reduce, sheetHeight]);

  const drag = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !lock.current && !leaving.current,
    onPanResponderGrant: () => {
      if (lock.current) return;
      cancelAnimation(offset);
      grabOffset.current = offset.value;
    },
    onPanResponderMove: (_, gesture) => {
      if (!lock.current && !reduce) offset.value = Math.max(0, grabOffset.current + gesture.dy);
    },
    onPanResponderRelease: (_, { dy, vy }) => {
      if (lock.current) return;
      const speed = Number.isFinite(vy) ? vy : 0;
      if (dy > 84 || (dy > 22 && speed > 0.65)) dismiss(Math.max(-1800, Math.min(speed * 1000, 1800)));
      else if (!reduce) offset.value = withSpring(0, sheetSpring);
    },
    onPanResponderTerminate: () => { if (!lock.current && !reduce) offset.value = withSpring(0, sheetSpring); },
  }), [dismiss, offset, reduce]);

  const panelMotion = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }));
  const scrimMotion = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - offset.value / (sheetHeight.value || height)),
  }));

  const scroll = useRef<ScrollViewInstance>(null);
  const scrollY = useRef(0);
  const [keyboardShown, setKeyboardShown] = useState(false);
  const anchors = useRef(new Set<HostInstance>());
  // 外れた欄は消す（消し忘れると、測っても返事が来ず送りが止まる）。
  const anchor = useCallback((node: HostInstance | null) => {
    if (!node) return;
    anchors.current.add(node);
    return () => { anchors.current.delete(node); };
  }, []);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
    scrollY.current = 0;
  }, [title]);
  const reveal = useCallback(() => {
    if (Platform.OS !== 'ios') return;
    // シートの高さが落ち着いてから測る（キーボードの持ち上げと下端の余白の切り替えのあと）。
    // iOS は入力欄に入ると自分でも途中まで送る。その後に一度、少し置いてもう一度そろえ直す。
    for (const delay of [120, 450]) setTimeout(() => {
      const input = TextInput.State.currentlyFocusedInput();
      const view = scroll.current;
      if (!input || !view) return;
      view.measureInWindow((_x, viewTop, _w, viewHeight) => {
        input.measureInWindow((_ix, inputTop, _iw, inputHeight) => {
          const overflow = inputTop + inputHeight + revealBelow - (viewTop + viewHeight);
          // 足りていても、iOS が入力欄に合わせて途中まで送っていることがあるので、境目へそろえ直す。
          const target = Math.max(0, scrollY.current + Math.max(0, overflow));
          const inputTopInContent = scrollY.current + inputTop - viewTop;
          const tops: Promise<number>[] = [...anchors.current].map(node => new Promise(resolve => {
            node.measureInWindow((_ax, anchorTop) => resolve(scrollY.current + anchorTop - viewTop));
          }));
          void Promise.all(tops).then(values => {
            // 必要な量以上で一番近い見出しの上端。入力中の欄が上に隠れるほど送るなら、必要な量だけ送る。
            const snapped = [0, ...values.map(top => top - anchorGap)]
              .filter(top => top >= target - 1 && top <= inputTopInContent - anchorGap)
              .sort((a, b) => a - b)[0];
            const next = snapped ?? target;
            // アニメーションにすると、途中で入力が始まったときに iOS の送りに上書きされる（2026-12-06、シミュレータで y=152 のはずが 87 で止まった）。
            if (Math.abs(next - scrollY.current) > 1) view.scrollTo({ y: next, animated: false });
          });
        });
      });
    }, delay);
  }, []);
  const revealValue = useMemo(() => ({ reveal, anchor }), [reveal, anchor]);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const show = Keyboard.addListener('keyboardDidShow', () => { setKeyboardShown(true); reveal(); });
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardShown(false));
    return () => { show.remove(); hide.remove(); };
  }, [reveal]);
  return (
    <Modal visible={visible} onDismiss={onDismiss} transparent animationType="none" onRequestClose={() => dismiss()} statusBarTranslucent>
      {/* キーボードが出たらシートを持ち上げる。無いと編集シートの下半分（メモ・保存）が隠れる（2026-12-06 の iOS の画面テストで発見）。 */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetOverlay}>
        <GlassScrim style={reduce ? undefined : scrimMotion} />
        <Pressable accessibilityElementsHidden importantForAccessibility="no" accessible={false} tabIndex={-1}
          style={StyleSheet.absoluteFill} disabled={locked} onPress={() => dismiss()} />
        <Animated.View testID="sheet-panel" style={[styles.sheetShell, !reduce && panelMotion]}
          accessibilityRole="none" accessibilityViewIsModal onLayout={event => { sheetHeight.value = event.nativeEvent.layout.height; }}>
          <Glass sheet style={styles.sheet}>
            {/* キーボードが出ている間は下端の安全域が要らない。その分を入力に回す。 */}
            <SafeAreaView edges={keyboardShown ? [] : ['bottom']} style={{ flexShrink: 1 }}>
              <View {...drag.panHandlers} testID="sheet-grab" style={styles.sheetGrab}>
                <View pointerEvents="none" style={styles.sheetHandle} />
              </View>
              <View style={styles.spread}>
                <Text accessibilityRole="header" style={[styles.heading, { flexShrink: 1 }]}>{title}</Text>
                <Button label="閉じる" reduce={reduce} disabled={locked} onPress={() => dismiss()} />
              </View>
              <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={[styles.sheetContent, keyboardShown && { paddingBottom: keyboardRoom }]}
                scrollEventThrottle={16} onScroll={event => { scrollY.current = event.nativeEvent.contentOffset.y; }}>
                <RevealContext.Provider value={revealValue}>{children}</RevealContext.Provider>
              </ScrollView>
            </SafeAreaView>
          </Glass>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Field({ label, value, onChange, multiline, numeric, testID }: {
  label: string; value: string; onChange: (text: string) => void; multiline?: boolean; numeric?: boolean; testID?: string;
}) {
  const { reveal, anchor } = useContext(RevealContext);
  return (
    <View ref={anchor} style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput testID={testID} accessibilityLabel={label} value={value} onChangeText={onChange} onFocus={reveal} style={[styles.input, multiline && { minHeight: 76 }]}
        multiline={multiline} inputMode={numeric ? 'numeric' : 'text'} />
    </View>
  );
}

const bands: Band[] = ['朝', '昼', '夜'];
function parseTime(value: string, mode: Time['mode'], band: Band): Time | undefined {
  if (mode === 'band') return { mode, band };
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
  if (!match || Number(match[1]) > 23) return undefined;
  return { mode, minute: Number(match[1]) * 60 + Number(match[2]) };
}

export function useTimeFields(initial: Time) {
  const [mode, setMode] = useState(initial.mode);
  const [value, setValue] = useState(initial.mode === 'band' ? '07:00' : formatTime(initial.minute));
  const [band, setBand] = useState<Band>(initial.mode === 'band' ? initial.band : '朝');
  return { mode, setMode, value, setValue, band, setBand, parsed: parseTime(value, mode, band) };
}

export function TimeFields({ fields, reduce, relative }: {
  fields: ReturnType<typeof useTimeFields>; reduce: boolean;
  relative?: { selected: boolean; setSelected: (selected: boolean) => void; value: string; onChange: (value: string) => void };
}) {
  const { anchor } = useContext(RevealContext);
  const time = fields.parsed;
  const minute = time && time.mode !== 'band' ? time.minute : 420;
  return (
    <View ref={anchor} style={styles.field}>
      <Text style={styles.fieldLabel}>時刻の指定</Text>
      <View style={styles.wrap}>
        {([['exact', '時刻'], ['approx', '目安'], ['band', '時間帯']] as const).map(([mode, label]) => (
          <Button key={mode} label={label} selected={!relative?.selected && fields.mode === mode} reduce={reduce} onPress={() => {
            relative?.setSelected(false);
            fields.setMode(mode);
          }} />
        ))}
        {relative && <Button label="予定の前" selected={relative.selected} reduce={reduce} onPress={() => relative.setSelected(true)} />}
      </View>
      {relative?.selected ? <Field label="予定の何分前" value={relative.value} onChange={relative.onChange} numeric />
        : fields.mode === 'band' ? (
        <View style={styles.wrap}>
          {bands.map(band => <Button key={band} label={band} selected={fields.band === band}
            reduce={reduce} onPress={() => fields.setBand(band)} />)}
        </View>
      ) : (
        <TimePicker minute={minute} onChange={next => fields.setValue(formatTime(next))}>
          <Field label="時刻（HH:MM）" value={fields.value} onChange={fields.setValue} />
        </TimePicker>
      )}
    </View>
  );
}

export function EditRoutine({ row, reduce, save, skip }: {
  row: Extract<TimelineRow, { kind: 'routine' }>; reduce: boolean;
  save: (change: DayChange) => Promise<boolean>; skip: () => Promise<boolean>;
}) {
  const [title, setTitle] = useState(row.title);
  const [note, setNote] = useState(row.note ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fields = useTimeFields(row.time);
  async function submit(action: () => Promise<boolean>) {
    setBusy(true);
    if (!(await action())) {
      setError('変更を保存できませんでした');
      setBusy(false);
    }
  }
  const valid = !!title.trim() && !!fields.parsed;
  return (
    <>
      <Field label="題名" testID="routine-title" value={title} onChange={setTitle} />
      <TimeFields fields={fields} reduce={reduce} />
      <Field label="メモ" testID="routine-note" value={note} onChange={setNote} multiline />
      {error !== '' && <Text accessibilityRole="alert" style={styles.alert}>{error}</Text>}
      <View style={styles.wrap}>
        <Button label="保存" primary reduce={reduce} disabled={!valid || busy} onPress={() => {
          if (!fields.parsed) return;
          const change: DayChange = {};
          if (title.trim() !== row.title) change.title = title.trim();
          if (note !== (row.note ?? '')) change.note = note;
          if (JSON.stringify(fields.parsed) !== JSON.stringify(row.time)) change.time = fields.parsed;
          void submit(() => save(change));
        }} />
        <Button label="この日だけ休む" reduce={reduce} disabled={busy} onPress={() => void submit(skip)} />
      </View>
    </>
  );
}

const timerLengths: Minutes[] = [10, 15, 20, 30];

export function EditDayItem({ item, day, dayItems, reduce, save, remove }: {
  item?: DayItem; day: string; dayItems: DayData['dayItems']; reduce: boolean;
  save: (fields: DayItemFields) => Promise<boolean>; remove: (id: string) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(item?.title ?? '');
  const [kind, setKind] = useState<DayItem['kind']>(item?.kind ?? 'routine');
  const [duration, setDuration] = useState(item?.duration?.toString() ?? '');
  const [timer, setTimer] = useState(item?.timer);
  const [note, setNote] = useState(item?.note ?? '');
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const fields = useTimeFields(item?.time ?? { mode: 'exact', minute: 420 });
  const [confirming, setConfirming] = useState(false);
  const minutes = duration.trim() ? Number(duration) : undefined;
  const validDuration = minutes === undefined || (/^\d+$/.test(duration.trim()) && Number.isSafeInteger(minutes) && minutes > 0);

  async function submit(action: () => Promise<boolean>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(false);
    if (!(await action())) {
      submitting.current = false;
      setBusy(false);
      setError(true);
    }
  }

  function copy(candidate: DayItem) {
    const draft = makeDayItemDraft(candidate);
    setTitle(draft.title);
    setKind(draft.kind);
    fields.setMode(draft.time.mode);
    fields.setBand(draft.time.mode === 'band' ? draft.time.band : '朝');
    fields.setValue(draft.time.mode === 'band' ? '07:00' : formatTime(draft.time.minute));
    setDuration(draft.duration?.toString() ?? '');
    setTimer(draft.timer);
    setNote(draft.note ?? '');
    setError(false);
    setChoosing(false);
  }

  if (choosing) {
    const candidates = dayItemCopyCandidates(dayItems, day);
    return (
      <>
        <Button label="項目の入力に戻る" reduce={reduce} onPress={() => setChoosing(false)} />
        {!candidates.length && <Text style={styles.sub}>写せる項目がありません</Text>}
        {candidates.map(candidate => {
          const { time, title } = candidate;
          const clock = time.mode === 'band' ? time.band : formatTime(time.minute) + (time.mode === 'approx' ? 'ごろ' : '');
          const when = `${dateLabel(candidate.day)}　${clock}`;
          const kindLabel = candidate.kind === 'routine' ? '日課' : '家事';
          return (
            <Tap key={candidate.id} label={`${when}　${kindLabel}　${title}を写す`} reduce={reduce} onPress={() => copy(candidate)}>
              <Glass small style={styles.personCard}>
                <Text style={styles.sub}>{when}　{kindLabel}</Text>
                <Text style={styles.rowTitle}>{title}</Text>
              </Glass>
            </Tap>
          );
        })}
      </>
    );
  }
  return (
    <>
      {!item && <Button label="ほかの日の項目から写す" reduce={reduce} disabled={busy} onPress={() => setChoosing(true)} />}
      <Field label="題名" value={title} onChange={setTitle} />
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>種類</Text>
        <View style={styles.wrap}>
          <Button label="日課" selected={kind === 'routine'} reduce={reduce} onPress={() => setKind('routine')} />
          <Button label="家事" selected={kind === 'chore'} reduce={reduce} onPress={() => setKind('chore')} />
        </View>
      </View>
      <TimeFields fields={fields} reduce={reduce} />
      <Field label="所要時間の目安（分）" value={duration} onChange={setDuration} numeric />
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>タイマー</Text>
        <View style={styles.wrap}>
          <Button label="なし" selected={timer === undefined} reduce={reduce} onPress={() => setTimer(undefined)} />
          {timerLengths.map(value => (
            <Button key={value} label={`${value}分`} selected={timer === value} reduce={reduce} onPress={() => setTimer(value)} />
          ))}
        </View>
      </View>
      <Field label="メモ" value={note} onChange={setNote} multiline />
      {error && <Text accessibilityRole="alert" style={styles.alert}>変更を保存できませんでした</Text>}
      <View style={styles.wrap}>
        <Button label="保存" primary reduce={reduce} disabled={busy || confirming || !title.trim() || !fields.parsed || !validDuration} onPress={() => {
          const time = fields.parsed;
          if (!title.trim() || !time || !validDuration) return;
          void submit(() => save({ title: title.trim(), kind, time, duration: minutes, timer, note: note || undefined }));
        }} />
        {item && <ConfirmDelete question={`${item.title}を消しますか？`} deleteName={`${item.title}を消す`}
          reduce={reduce} disabled={busy} onChange={setConfirming} onDelete={() => void submit(() => remove(item.id))} />}
      </View>
    </>
  );
}

export function RecipeContent({ meal }: { meal: Meal }) {
  const recipe = meal.recipe;
  if (!recipe) return null;
  const minutes = recipePrepMinutes(meal);
  return (
    <>
      <Text style={styles.sub}>{dateLabel(meal.day)}　{meal.slot}</Text>
      <Text accessibilityRole="header" style={styles.heading}>{meal.dishes.join('＋')}</Text>
      {minutes !== undefined && <Text style={styles.bodyText}>{`調理時間 約${minutes}分`}</Text>}
      <Text accessibilityRole="header" style={styles.heading}>材料</Text>
      <View style={{ gap: 8 }}>
        {recipe.ingredients.map(([name, amount], index) => (
          <View key={index} style={[styles.spread, { borderBottomWidth: 1, borderBottomColor: palette.line, paddingBottom: 7 }]}>
            <Text style={[styles.bodyText, { flexShrink: 1 }]}>{name}</Text><Text style={styles.bodyText}>{amount}</Text>
          </View>
        ))}
      </View>
      <Text accessibilityRole="header" style={styles.heading}>作り方</Text>
      {recipe.steps.map((step, index) => (
        <View key={index} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
          <Text style={styles.tag}>{index + 1}</Text><Text style={[styles.bodyText, { flex: 1 }]}>{step}</Text>
        </View>
      ))}
      {recipe.note && <Text style={styles.bodyText}>{recipe.note}</Text>}
      {recipe.source && <Text style={styles.sub}>{recipe.source}</Text>}
    </>
  );
}

export function EditMeal({ meal, meals, reduce, save, remove }: {
  meal: Meal; meals: DayData['meals']; reduce: boolean; save: (edit: PreparedMeal) => Promise<boolean>;
  remove: () => Promise<boolean>;
}) {
  const fields = useTimeFields(meal.time);
  const [draft, setDraft] = useState(() => makeMealDraft(meal, meal));
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const submitting = useRef(false);
  function change(field: 'dishes' | 'prep' | 'note' | 'ingredients' | 'steps' | 'recipeNote' | 'source') {
    return (text: string) => {
      setDraft(previous => ({ ...previous, [field]: text }));
      setError('');
    };
  }
  async function submit(action: () => Promise<boolean>) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    if (!await action()) {
      submitting.current = false;
      setError('変更を保存できませんでした');
      setBusy(false);
    }
  }
  function saveDraft() {
    if (!fields.parsed || confirming) return;
    const result = prepareMeal({ ...draft, time: fields.parsed });
    if ('error' in result) { setError(result.error); return; }
    void submit(() => save(result));
  }
  if (choosing) {
    const candidates = mealCopyCandidates(meals, meal.day);
    return (
      <>
        <Button label="献立の入力に戻る" reduce={reduce} onPress={() => setChoosing(false)} />
        {!candidates.length && <Text style={styles.sub}>写せる献立がありません</Text>}
        {candidates.map(candidate => {
          const when = `${dateLabel(candidate.day)}　${candidate.slot}`;
          const dishes = candidate.dishes.join('＋');
          return (
            <Tap key={mealKey(candidate.day, candidate.slot)} label={`${when}　${dishes}`} reduce={reduce} onPress={() => {
              setDraft(previous => makeMealDraft(previous, candidate));
              setError('');
              setChoosing(false);
            }}>
              <Glass small style={styles.personCard}>
                <Text style={styles.sub}>{when}</Text>
                <Text style={styles.rowTitle}>{dishes}</Text>
              </Glass>
            </Tap>
          );
        })}
      </>
    );
  }
  return (
    <>
      <Button label="ほかの日の献立から写す" reduce={reduce} disabled={busy || confirming} onPress={() => setChoosing(true)} />
      <Field label="料理名（1行に1品）" value={draft.dishes} onChange={change('dishes')} multiline />
      <TimeFields fields={fields} reduce={reduce} />
      <Field label="調理時間（分）" value={draft.prep} onChange={change('prep')} numeric />
      <Field label="メモ" value={draft.note} onChange={change('note')} multiline />
      <Field label="材料（品名：分量）" value={draft.ingredients} onChange={change('ingredients')} multiline />
      <Field label="作り方（1行に1手順）" value={draft.steps} onChange={change('steps')} multiline />
      <Field label="注意書き" value={draft.recipeNote} onChange={change('recipeNote')} multiline />
      <Field label="出典" value={draft.source} onChange={change('source')} />
      {!!error && <Text accessibilityRole="alert" style={styles.alert}>{error}</Text>}
      <View style={styles.wrap}>
        <Button label="保存" primary reduce={reduce} disabled={!fields.parsed || busy || confirming} onPress={saveDraft} />
        {meals[mealKey(meal.day, meal.slot)] && <ConfirmDelete question={`${meal.slot}の献立を消しますか？`}
          deleteName={`${meal.slot}の献立を消す`} reduce={reduce} disabled={busy}
          onChange={setConfirming} onDelete={() => void submit(remove)} />}
      </View>
    </>
  );
}
