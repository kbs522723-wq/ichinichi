import { makeMealDraft, mealCopyCandidates, prepareMeal, recipePrepMinutes, saveMeal, setMealSlot } from '../dayMutations';
import { offsetDay } from '../dates';
import { mealKey, type DayData, type Meal, type MealSlot } from '../model';
import { starterData } from '../sample';
import { buildTimeline, exact } from '../timeline';

const day = '2026-12-04';
const tomorrow = offsetDay(day, 1);
const dinnerKey = mealKey(day, '夕食');
const emptyData = (): DayData => ({ ...starterData(day), meals: {} });

function mealRow(data: DayData, date = day, slot: MealSlot = '夕食') {
  const row = buildTimeline(date, data, []).rows.find(item => item.id === `meal/${slot}`);
  if (row?.kind !== 'meal') throw new Error(`${date}の${slot}がありません`);
  return row;
}

function prepared(draft: ReturnType<typeof makeMealDraft>) {
  const result = prepareMeal(draft);
  if ('error' in result) throw new Error(result.error);
  return result;
}

test('使わない枠は空の日だけ消え、登録済みの時刻は既定を変えても残る', () => {
  const data = emptyData();
  const breakfast = mealRow(data, day, '朝食').meal;
  const saved = saveMeal(data, prepared({ ...makeMealDraft(breakfast, breakfast), dishes: 'おかゆ' }));
  const setting = { enabled: true, time: { mode: 'approx', minute: 510 } } as const;
  const changed = setMealSlot(saved, '朝食', setting);
  expect(mealRow(changed, tomorrow, '朝食').time).toEqual(setting.time);
  expect(mealRow(changed, day, '朝食').time).toEqual(exact(450));
  const disabled = setMealSlot(changed, '朝食', { ...setting, enabled: false });
  expect(buildTimeline(tomorrow, disabled, []).rows.map(row => row.id)).not.toContain('meal/朝食');
  expect(mealRow(disabled, day, '朝食').meal.dishes).toEqual(['おかゆ']);
  expect(data.settings.mealSlots.朝食).toEqual({ enabled: true, time: exact(450) });
});

test('時間帯だけの枠から登録した献立は、調理時間を入れても調理スタートを作らない', () => {
  const setting = { enabled: true, time: { mode: 'band', band: '夜' } } as const;
  const data = setMealSlot(emptyData(), '夕食', setting);
  const empty = mealRow(data).meal;
  const meal = prepared({ ...makeMealDraft(empty, empty), dishes: 'ごはん', prep: '20', ingredients: '米', steps: '炊く' });
  const saved = saveMeal(data, meal);
  expect(mealRow(saved)).toMatchObject({ time: setting.time, showRecipe: true });
  expect(buildTimeline(day, saved, []).rows.map(row => row.id)).not.toContain('prep/夕食');
});

test('調理時間なしでは食事だけにレシピの入口が付き、入力後は調理スタートだけに付く', () => {
  const data = emptyData();
  const empty = mealRow(data).meal;
  const draft = { ...makeMealDraft(empty, empty), dishes: 'ごはん', ingredients: '米', steps: '炊く' };
  const saved = saveMeal(data, prepared(draft));
  expect(recipePrepMinutes(saved.meals[dinnerKey])).toBeUndefined();
  expect(saved.meals[dinnerKey].recipe?.minutes).toBeUndefined();
  expect(mealRow(saved).showRecipe).toBe(true);
  expect(buildTimeline(day, saved, []).rows.map(row => row.id)).not.toContain('prep/夕食');
  const updated = saveMeal(saved, prepared({ ...draft, prep: '20' }));
  expect(recipePrepMinutes(updated.meals[dinnerKey])).toBe(20);
  expect(mealRow(updated).showRecipe).toBe(false);
  expect(buildTimeline(day, updated, []).rows.find(row => row.id === 'prep/夕食')).toMatchObject({ showRecipe: true, time: exact(1090) });
});

test('旧レシピの正の時間を保持し、食事の調理時間があれば優先する。旧値の0は再保存しない', () => {
  const meal = starterData(day).meals[dinnerKey];
  const legacy = { ...meal, prepMinutes: undefined };
  expect(recipePrepMinutes(prepared(makeMealDraft(legacy, legacy)).meal)).toBe(25);
  expect(recipePrepMinutes({ ...legacy, prepMinutes: 12 })).toBe(12);
  const zero = { ...legacy, recipe: { ...meal.recipe!, minutes: 0 } };
  expect(recipePrepMinutes(zero)).toBeUndefined();
  expect(prepared(makeMealDraft(zero, zero)).meal.recipe?.minutes).toBeUndefined();
});

test.each([
  { ingredients: '　' }, { steps: '\n' }, { ingredients: '', steps: '', recipeNote: '注意' },
  { ingredients: '', steps: '', source: '自分の記録' },
])('レシピが書きかけなら保存用の献立を返さず入力を保つ %j', partial => {
  const meal = starterData(day).meals[dinnerKey];
  const draft = { ...makeMealDraft(meal, meal), ...partial };
  const before = { ...draft };
  expect(prepareMeal(draft)).toEqual({ error: '材料と作り方を1行以上入れてください' });
  expect(draft).toEqual(before);
});

test('レシピの4欄をすべて空にすると登録済みのレシピを外せる。料理名は必須', () => {
  const data = starterData(day);
  const meal = data.meals[dinnerKey];
  const draft = { ...makeMealDraft(meal, meal), ingredients: ' ', steps: '\n', recipeNote: '', source: '' };
  expect(saveMeal(data, prepared(draft)).meals[dinnerKey].recipe).toBeUndefined();
  expect(prepareMeal({ ...draft, dishes: '\n ' })).toEqual({ error: '料理名を1品以上入れてください' });
});

test('候補は宛先以外の料理名のある献立を日付の降順に並べ、同じ料理の並びの最新を最大30件返す', () => {
  const meal = mealRow(emptyData()).meal;
  const entries = Array.from({ length: 34 }, (_, i) => ({ ...meal, day: offsetDay(day, -i), dishes: [`料理${i}`] }));
  entries[2].dishes = ['汁物', 'ごはん'];
  entries[4].dishes = [...entries[2].dishes];
  entries[5].dishes = ['ごはん', '汁物'];
  entries[6].dishes = [' '];
  const meals = Object.fromEntries([...entries].reverse().map(item => [mealKey(item.day, item.slot), item]));
  const expected = entries.filter((_, i) => i !== 0 && i !== 4 && i !== 6).slice(0, 30);
  expect(mealCopyCandidates(meals, day)).toEqual(expected);
  expect(expected).toHaveLength(30);
});

test('写した下書きは宛先の時刻とメモを保つ。保存後も料理とレシピは日ごとに独立する', () => {
  const data = starterData(day);
  const source = { ...data.meals[dinnerKey], note: '元の日のメモ', prepCompletedAt: 10 };
  source.recipe = { ingredients: [['米', '1合']], steps: ['炊く'], minutes: 25, note: '弱火', source: '自分の記録' };
  const destination = { ...data.meals[mealKey(tomorrow, '夕食')], note: '翌日のメモ', prepCompletedAt: 20 };
  data.meals[dinnerKey] = source;
  data.meals[mealKey(tomorrow, '夕食')] = destination;
  const draft = makeMealDraft(destination, source);
  const copy = prepared(draft);
  expect(copy.meal).toMatchObject({ day: tomorrow, slot: '夕食', time: destination.time, note: destination.note,
    dishes: source.dishes, prepMinutes: source.prepMinutes, recipe: source.recipe });
  expect(copy.meal.prepCompletedAt).toBeUndefined();
  expect(data.meals[mealKey(tomorrow, '夕食')]).toBe(destination);
  const saved = saveMeal(data, copy);
  const target = saved.meals[mealKey(tomorrow, '夕食')];
  expect(target.prepCompletedAt).toBeUndefined();
  expect(source.prepCompletedAt).toBe(10);
  expect(target.recipe!.steps).not.toBe(source.recipe!.steps);
  const originalDish = source.dishes[0];
  const originalAmount = source.recipe!.ingredients[0][1];
  target.dishes[0] = '別の料理';
  target.recipe!.ingredients[0][1] = '別の分量';
  expect(source.dishes[0]).toBe(originalDish);
  expect(source.recipe!.ingredients[0][1]).toBe(originalAmount);
  source.dishes[0] = '元の日だけ変更';
  source.recipe!.ingredients[0][1] = '元の日の分量';
  expect(target.dishes[0]).toBe('別の料理');
  expect(target.recipe!.ingredients[0][1]).toBe('別の分量');
});

test('料理を変えずにメモだけ編集すると、宛先の調理完了時刻を保つ', () => {
  const data = starterData(day);
  const meal = { ...data.meals[dinnerKey], prepCompletedAt: 42 };
  data.meals[dinnerKey] = meal;
  const edited = prepared({ ...makeMealDraft(meal, meal), note: '夕食のメモ' });
  expect(saveMeal(data, edited).meals[dinnerKey].prepCompletedAt).toBe(42);
});

test('写す操作をせずに料理名の誤字を直すと、調理完了時刻を保つ', () => {
  const data = starterData(day);
  const meal = { ...data.meals[dinnerKey], dishes: ['焼きさは'], prepCompletedAt: 42 };
  data.meals[dinnerKey] = meal;
  const edit = prepared({ ...makeMealDraft(meal, meal), dishes: '焼きさば' });
  expect(saveMeal(data, edit).meals[dinnerKey]).toMatchObject({ dishes: ['焼きさば'], prepCompletedAt: 42 });
});

test.each([
  { name: '別の料理名を写すと完了を外す', sourceDish: '炊き込みごはん', finalDish: '炊き込みごはん', expected: undefined },
  { name: '同じ料理名を写すと宛先の完了を保つ', sourceDish: '焼きさば', finalDish: '焼きさば', expected: 42 },
  { name: '写した後に元の料理名に戻して保存すると完了を保つ', sourceDish: '炊き込みごはん', finalDish: '焼きさば', expected: 42 },
])('$name', ({ sourceDish, finalDish, expected }) => {
  const data = starterData(day);
  const destination = { ...data.meals[dinnerKey], dishes: ['焼きさば'], prepCompletedAt: 42 };
  data.meals[dinnerKey] = destination;
  const source = { ...destination, day: tomorrow, dishes: [sourceDish], prepCompletedAt: 15 };
  const draft = makeMealDraft(destination, source);
  const edit = prepared({ ...draft, dishes: finalDish });
  expect(saveMeal(data, edit).meals[dinnerKey].prepCompletedAt).toBe(expected);
});

test('候補は新しい日を先にし、同じ日は登録順にかかわらず夕食・昼食・朝食の順にする', () => {
  const data = starterData(day);
  const earlierDinner = { ...data.meals[dinnerKey], day: offsetDay(day, -1), dishes: ['おでん'] };
  const entries = [data.meals[mealKey(day, '昼食')], earlierDinner, data.meals[mealKey(day, '朝食')], data.meals[dinnerKey]];
  const meals = Object.fromEntries(entries.map(meal => [mealKey(meal.day, meal.slot), meal]));
  expect(mealCopyCandidates(meals, tomorrow).map(meal => [meal.day, meal.slot])).toEqual([
    [day, '夕食'], [day, '昼食'], [day, '朝食'], [earlierDinner.day, '夕食'],
  ]);
});
