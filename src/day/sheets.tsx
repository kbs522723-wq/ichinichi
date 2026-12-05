import { useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { dateLabel, formatTime } from './dates';
import { Glass, GlassScrim } from './glass';
import type { Band, DayChange, Meal, Time, TimelineRow } from './model';
import { Button } from './motion';
import { palette, styles } from './styles';

const sheetSpring = { stiffness: 290, damping: 28, mass: 1, overshootClamping: true };

export function Sheet({ title, close, reduce, children }: PropsWithChildren<{
  title: string; close: () => void; reduce: boolean;
}>) {
  const { height } = useWindowDimensions();
  const sheetHeight = useSharedValue(0);
  const offset = useSharedValue(reduce ? 0 : height);
  const grabOffset = useRef(0);
  const leaving = useRef(false);
  const currentClose = useRef(close);
  useEffect(() => { currentClose.current = close; }, [close]);
  const finish = useCallback(() => currentClose.current(), []);

  useEffect(() => {
    if (leaving.current) {
      if (reduce) finish();
      return;
    }
    offset.value = reduce ? 0 : withSpring(0, sheetSpring);
    return () => cancelAnimation(offset);
  }, [finish, offset, reduce]);

  const dismiss = useCallback((velocity = 0) => {
    if (leaving.current) return;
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
    onStartShouldSetPanResponder: () => !leaving.current,
    onPanResponderGrant: () => {
      cancelAnimation(offset);
      grabOffset.current = offset.value;
    },
    onPanResponderMove: (_, gesture) => {
      if (!reduce) offset.value = Math.max(0, grabOffset.current + gesture.dy);
    },
    onPanResponderRelease: (_, { dy, vy }) => {
      const speed = Number.isFinite(vy) ? vy : 0;
      if (dy > 84 || (dy > 22 && speed > 0.65)) dismiss(Math.max(-1800, Math.min(speed * 1000, 1800)));
      else if (!reduce) offset.value = withSpring(0, sheetSpring);
    },
    onPanResponderTerminate: () => { if (!reduce) offset.value = withSpring(0, sheetSpring); },
  }), [dismiss, offset, reduce]);

  const panelMotion = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }));
  const scrimMotion = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - offset.value / (sheetHeight.value || height)),
  }));
  return (
    <Modal visible transparent animationType="none" onRequestClose={() => dismiss()} statusBarTranslucent>
      {/* キーボードが出たらシートを持ち上げる。無いと編集シートの下半分（メモ・保存）が隠れる（2026-12-06 の iOS の画面テストで発見）。 */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetOverlay}>
        <GlassScrim style={reduce ? undefined : scrimMotion} />
        <Pressable accessibilityElementsHidden importantForAccessibility="no" accessible={false} tabIndex={-1}
          style={StyleSheet.absoluteFill} onPress={() => dismiss()} />
        <Animated.View testID="sheet-panel" style={[styles.sheetShell, !reduce && panelMotion]}
          accessibilityRole="none" accessibilityViewIsModal onLayout={event => { sheetHeight.value = event.nativeEvent.layout.height; }}>
          <Glass sheet style={styles.sheet}>
            <SafeAreaView edges={['bottom']} style={{ flexShrink: 1 }}>
              <View {...drag.panHandlers} testID="sheet-grab" style={styles.sheetGrab}>
                <View pointerEvents="none" style={styles.sheetHandle} />
              </View>
              <View style={styles.spread}>
                <Text accessibilityRole="header" style={[styles.heading, { flexShrink: 1 }]}>{title}</Text>
                <Button label="閉じる" reduce={reduce} onPress={() => dismiss()} />
              </View>
              <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={styles.sheetContent}>
                {children}
              </ScrollView>
            </SafeAreaView>
          </Glass>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Field({ label, value, onChange, multiline, numeric, testID }: {
  label: string; value: string; onChange: (text: string) => void; multiline?: boolean; numeric?: boolean; testID?: string;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput testID={testID} accessibilityLabel={label} value={value} onChangeText={onChange} style={[styles.input, multiline && { minHeight: 76 }]}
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

function useTimeFields(initial: Time) {
  const [mode, setMode] = useState(initial.mode);
  const [value, setValue] = useState(initial.mode === 'band' ? '07:00' : formatTime(initial.minute));
  const [band, setBand] = useState<Band>(initial.mode === 'band' ? initial.band : '朝');
  return { mode, setMode, value, setValue, band, setBand, parsed: parseTime(value, mode, band) };
}

function TimeFields({ fields, reduce }: { fields: ReturnType<typeof useTimeFields>; reduce: boolean }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>時刻の指定</Text>
      <View style={styles.wrap}>
        {([['exact', '時刻'], ['approx', '目安'], ['band', '時間帯']] as const).map(([mode, label]) => (
          <Button key={mode} label={label} selected={fields.mode === mode} reduce={reduce} onPress={() => fields.setMode(mode)} />
        ))}
      </View>
      {fields.mode === 'band' ? (
        <View style={styles.wrap}>
          {bands.map(band => <Button key={band} label={band} selected={fields.band === band}
            reduce={reduce} onPress={() => fields.setBand(band)} />)}
        </View>
      ) : <Field label="時刻（HH:MM）" value={fields.value} onChange={fields.setValue} />}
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

export function RecipeContent({ meal }: { meal: Meal }) {
  const recipe = meal.recipe;
  if (!recipe) return null;
  return (
    <>
      <Text style={styles.sub}>{dateLabel(meal.day)}　{meal.slot}</Text>
      <Text accessibilityRole="header" style={styles.heading}>{meal.dishes.join('＋')}</Text>
      <Text style={styles.bodyText}>{`調理時間 約${recipe.minutes}分`}</Text>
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

function lines(text: string) {
  return text.split('\n').map(line => line.trim()).filter(Boolean);
}

export function EditMeal({ meal, reduce, save }: { meal: Meal; reduce: boolean; save: (meal: Meal) => Promise<boolean> }) {
  const fields = useTimeFields(meal.time);
  const [dishes, setDishes] = useState(meal.dishes.join('\n'));
  const [prep, setPrep] = useState(meal.prepMinutes?.toString() ?? '');
  const [note, setNote] = useState(meal.note ?? '');
  const [ingredients, setIngredients] = useState(meal.recipe?.ingredients.map(item => item.join('：')).join('\n') ?? '');
  const [steps, setSteps] = useState(meal.recipe?.steps.join('\n') ?? '');
  const [recipeNote, setRecipeNote] = useState(meal.recipe?.note ?? '');
  const [source, setSource] = useState(meal.recipe?.source ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const prepMinutes = prep.trim() ? Number(prep) : undefined;
  const validPrep = prepMinutes === undefined || (Number.isInteger(prepMinutes) && prepMinutes > 0 && prepMinutes < 1440);
  const validRecipe = !!lines(dishes).length && !!lines(ingredients).length && !!lines(steps).length;
  function submit() {
    if (!fields.parsed || !validPrep) return;
    setBusy(true);
    const recipe = validRecipe ? {
      ingredients: lines(ingredients).map((line): [string, string] => {
        const [name, ...amount] = line.split('：');
        return [name, amount.join('：')];
      }),
      steps: lines(steps), minutes: prepMinutes ?? meal.recipe?.minutes ?? 0, note: recipeNote, source,
    } : undefined;
    void save({ ...meal, time: fields.parsed, dishes: lines(dishes), prepMinutes, note, recipe }).then(ok => {
      if (!ok) { setError(true); setBusy(false); }
    });
  }
  return (
    <>
      <Field label="料理名（1行に1品）" value={dishes} onChange={setDishes} multiline />
      <TimeFields fields={fields} reduce={reduce} />
      <Field label="調理時間（分）" value={prep} onChange={setPrep} numeric />
      <Field label="メモ" value={note} onChange={setNote} multiline />
      <Field label="材料（品名：分量）" value={ingredients} onChange={setIngredients} multiline />
      <Field label="作り方（1行に1手順）" value={steps} onChange={setSteps} multiline />
      <Field label="注意書き" value={recipeNote} onChange={setRecipeNote} multiline />
      <Field label="出典" value={source} onChange={setSource} />
      {error && <Text style={styles.alert}>変更を保存できませんでした</Text>}
      <Button label="保存" primary reduce={reduce} disabled={!fields.parsed || !validPrep || busy} onPress={submit} />
    </>
  );
}
