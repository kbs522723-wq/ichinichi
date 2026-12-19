import { missingCalendarAssignments, type ListedCalendar } from './calendarAssignments';
import type { CalendarList, ReadCalendarEvent } from './calendarSource';
import { offsetDay } from './dates';
import { type DayChange, type DayData, type DayItem, type Meal, type MealSlot, type Person, type RoutineVersion, hasChange, mealKey, recordKey } from './model';
import { sampleItems } from './sample';
import { stopTimer } from './timer';
import { buildTimeline, dayItemRowId, newBagRecord, routineRecord, type DayTimelineRow } from './timeline';

type PersonFields = Pick<Person, 'name' | 'color' | 'self'>;
type RoutineFields = Omit<RoutineVersion, 'routineId' | 'startsOn'>;
export type DayItemFields = Omit<DayItem, 'id' | 'day' | 'order' | 'completedAt'>;
export type CompletableRow = Extract<DayTimelineRow, { kind: 'routine' | 'prep' | 'dayItem' }>;

export function completeOnboarding(data: DayData): DayData {
  if (data.settings.onboardingComplete) return data;
  return { ...data, settings: { ...data.settings, onboardingComplete: true } };
}

function nextId(prefix: string, rows: { id: string }[]): string {
  const ids = new Set(rows.map(row => row.id));
  let number = rows.length + 1;
  while (ids.has(`${prefix}-${number}`)) number++;
  return `${prefix}-${number}`;
}

export function addPerson(data: DayData, fields: PersonFields): DayData {
  const self = fields.self || !data.people.some(person => person.self);
  const people = self ? data.people.map(person => ({ ...person, self: false })) : data.people;
  return { ...data, people: [...people, { ...fields, id: nextId('person', people), self }] };
}

export function editPerson(data: DayData, id: string, fields: PersonFields): DayData {
  if (!data.people.some(person => person.id === id)) return data;
  return {
    ...data,
    people: data.people.map(person => {
      if (person.id === id) return { ...person, ...fields, self: fields.self || person.self };
      return fields.self && person.self ? { ...person, self: false } : person;
    }),
  };
}

export function removePerson(data: DayData, id: string): DayData {
  const person = data.people.find(item => item.id === id);
  if (!person || person.self || data.assignments.some(item => item.personId === id)) return data;
  return { ...data, people: data.people.filter(item => item.id !== id) };
}

export function assignCalendar(data: DayData, calendar: ListedCalendar, personId: string): DayData {
  if (!data.people.some(person => person.id === personId)) return data;
  const existing = data.assignments.find(item => item.calendarId === calendar.id);
  if (existing?.personId === personId && existing.name === calendar.name) return data;
  const assignment = { calendarId: calendar.id, name: calendar.name, personId };
  return { ...data, assignments: existing
    ? data.assignments.map(item => item === existing ? assignment : item)
    : [...data.assignments, assignment] };
}

export function unassignCalendar(data: DayData, calendarId: string): DayData {
  const assignments = data.assignments.filter(item => item.calendarId !== calendarId);
  return assignments.length === data.assignments.length ? data : { ...data, assignments };
}

export function reassignCalendar(data: DayData, oldId: string, newId: string, list: CalendarList): DayData {
  const missing = missingCalendarAssignments(data.assignments, list).find(item => item.assignment.calendarId === oldId);
  const candidate = missing?.candidate;
  if (!missing || candidate?.id !== newId || !data.people.some(person => person.id === missing.assignment.personId)) return data;
  return { ...data, assignments: data.assignments.map(item => item === missing.assignment
    ? { ...item, calendarId: candidate.id, name: candidate.name } : item) };
}

function nextOrder(rows: { order: number }[]): number {
  return rows.reduce((max, row) => Math.max(max, row.order), -1) + 1;
}

const dayItemSession = Math.random().toString(36).slice(2);
let dayItemSequence = 0;

export function newDayItemId(): string {
  return `item-${Date.now().toString(36)}-${dayItemSession}-${++dayItemSequence}`;
}

export function addDayItem(data: DayData, day: string, id: string, fields: DayItemFields): DayData {
  if (Object.hasOwn(data.dayItems, id)) return data;
  const order = nextOrder(Object.values(data.dayItems).filter(item => item.day === day));
  return { ...data, dayItems: { ...data.dayItems, [id]: { ...fields, id, day, order } } };
}

// 時系列と同様、時間帯だけの項目はその時間帯の末尾に置く。
function itemMinute({ time }: DayItem): number {
  return time.mode === 'band' ? { 朝: 719.5, 昼: 1019.5, 夜: 1439.5 }[time.band] : time.minute;
}

function compareItemTime(a: DayItem, b: DayItem): number {
  return itemMinute(a) - itemMinute(b) || a.order - b.order;
}

export function dayItemCopyCandidates(dayItems: DayData['dayItems'], destinationDay: string): DayItem[] {
  const latest = new Map<string, DayItem>();
  for (const item of Object.values(dayItems)) {
    const title = item.title.trim();
    if (item.day === destinationDay || !title) continue;
    const key = `${item.kind}/${title}`;
    const previous = latest.get(key);
    if (!previous || item.day > previous.day || (item.day === previous.day && compareItemTime(item, previous) > 0)) {
      latest.set(key, item);
    }
  }
  return [...latest.values()].sort((a, b) => b.day.localeCompare(a.day) || compareItemTime(a, b)).slice(0, 30);
}

export function makeDayItemDraft({ title, kind, time, duration, timer, note }: DayItem): DayItemFields {
  return { title, kind, time: { ...time }, duration, timer, note };
}

function stopRowTimer(timer: DayData['timer'], day: string, rowId: string, at = Date.now()): DayData['timer'] {
  return timer?.day === day && timer.rowId === rowId ? stopTimer(timer, 'reset', at) : timer;
}

export function changeRoutineForDay(data: DayData, day: string, row: Extract<DayTimelineRow, { kind: 'routine' }>,
  change: DayChange, skipped?: boolean): DayData {
  if (!hasChange(change) && skipped === undefined) return data;
  const current = routineRecord(data, day, row);
  const record = { ...current, change: { ...current.change, ...change }, skipped: skipped ?? current.skipped };
  const timer = skipped ? stopRowTimer(data.timer, day, row.id) : data.timer;
  return { ...data, timer, records: { ...data.records, [recordKey(day, row.routineId)]: record } };
}

export function nextBagItemId(data: DayData): string {
  return nextId('bag', data.bagItems);
}

export function addBagItem(data: DayData, id: string, name: string): DayData {
  const title = name.trim();
  if (!title || data.bagItems.some(item => item.id === id)) return data;
  const item = { id, title, order: nextOrder(data.bagItems), sample: false };
  return { ...data, bagItems: [...data.bagItems, item] };
}

export function removeBagItem(data: DayData, id: string): DayData {
  const bagItems = data.bagItems.filter(item => item.id !== id);
  return bagItems.length === data.bagItems.length ? data : { ...data, bagItems };
}

export function moveBagItem(data: DayData, id: string, direction: -1 | 1): DayData {
  const items = [...data.bagItems].sort((a, b) => a.order - b.order);
  const from = items.findIndex(item => item.id === id);
  const to = from + direction;
  if (from < 0 || !items[to]) return data;
  [items[from], items[to]] = [items[to], items[from]];
  return { ...data, bagItems: items.map((item, order) => ({ ...item, order })) };
}

export const bagLeadMinuteOptions = [0, 5, 10, 15, 20, 30, 45, 60] as const;

export function setBagLeadMinutes(data: DayData, minutes: typeof bagLeadMinuteOptions[number]): DayData {
  if (data.settings.bagLeadMinutes === minutes) return data;
  return { ...data, settings: { ...data.settings, bagLeadMinutes: minutes } };
}

export function setBagSkipped(data: DayData, day: string, row: Extract<DayTimelineRow, { kind: 'bag' }>, skipped: boolean): DayData {
  const record = data.bags[day] ?? row.record;
  return { ...data, bags: { ...data.bags, [day]: { ...record, skipped } } };
}

export function changeBagEvent(data: DayData, day: string, eventId: string, events: ReadCalendarEvent[]): DayData {
  const matching = events.flatMap(event => {
    if (event.id !== eventId) return [];
    if (event.calendarId === undefined) return [event]; // Webの見本は予定自体が家族の番号を持つ。
    const owner = data.assignments.find(item => item.calendarId === event.calendarId);
    return owner ? [{ ...event, personId: owner.personId }] : [];
  });
  const [chosen] = buildTimeline(day, data, matching).candidates;
  if (!chosen) return data;
  return { ...data, bags: { ...data.bags, [day]: newBagRecord(day, chosen, data.settings.bagLeadMinutes) } };
}

export function editDayItem(data: DayData, day: string, id: string, fields: DayItemFields): DayData {
  const item = data.dayItems[id];
  if (!item || item.day !== day) return data;
  const timer = fields.timer === undefined ? stopRowTimer(data.timer, day, dayItemRowId(id)) : data.timer;
  return { ...data, timer, dayItems: { ...data.dayItems, [id]: {
    ...fields, id, day, order: item.order, completedAt: item.completedAt,
  } } };
}

export function removeDayItem(data: DayData, day: string, id: string): DayData {
  const item = data.dayItems[id];
  if (!item || item.day !== day) return data;
  const dayItems = { ...data.dayItems };
  delete dayItems[id];
  return { ...data, dayItems, timer: stopRowTimer(data.timer, day, dayItemRowId(id)) };
}

export function setMealSlot(data: DayData, slot: MealSlot, setting: DayData['settings']['mealSlots'][MealSlot]): DayData {
  const mealSlots = { ...data.settings.mealSlots, [slot]: { enabled: setting.enabled, time: { ...setting.time } } };
  return { ...data, settings: { ...data.settings, mealSlots } };
}

function lines(text: string): string[] {
  return text.split('\n').map(line => line.trim()).filter(Boolean);
}

const copySlotOrder: Record<MealSlot, number> = { 夕食: 0, 昼食: 1, 朝食: 2 };

export function mealCopyCandidates(meals: DayData['meals'], destinationDay: string): Meal[] {
  const ordered = Object.values(meals).filter(meal => meal.day !== destinationDay)
    .sort((a, b) => b.day.localeCompare(a.day) || copySlotOrder[a.slot] - copySlotOrder[b.slot]);
  const result: Meal[] = [];
  const seen = new Set<string>();
  for (const meal of ordered) {
    const dishes = meal.dishes.map(dish => dish.trim()).filter(Boolean);
    const key = JSON.stringify(dishes);
    if (!dishes.length || seen.has(key)) continue;
    seen.add(key);
    result.push(meal);
    if (result.length === 30) break;
  }
  return result;
}

export function makeMealDraft(destination: Pick<Meal, 'day' | 'slot' | 'time' | 'note'>, source: Meal) {
  const recipe = source.recipe;
  return {
    copied: source.day !== destination.day,
    day: destination.day, slot: destination.slot, time: { ...destination.time }, note: destination.note ?? '',
    dishes: source.dishes.join('\n'), prep: source.prepMinutes?.toString() ?? '',
    ingredients: recipe?.ingredients.map(([name, amount]) => amount ? `${name}：${amount}` : name).join('\n') ?? '',
    steps: recipe?.steps.join('\n') ?? '', recipeNote: recipe?.note ?? '', source: recipe?.source ?? '',
    recipeMinutes: recipe?.minutes !== undefined && recipe.minutes > 0 ? recipe.minutes : undefined,
  };
}

export type PreparedMeal = { meal: Meal; copied: boolean };

export function prepareMeal(draft: ReturnType<typeof makeMealDraft>): PreparedMeal | { error: string } {
  const dishes = lines(draft.dishes);
  if (!dishes.length) return { error: '料理名を1品以上入れてください' };
  const prepMinutes = draft.prep.trim() ? Number(draft.prep) : undefined;
  if (prepMinutes !== undefined && (!Number.isInteger(prepMinutes) || prepMinutes <= 0 || prepMinutes >= 1440)) {
    return { error: '調理時間は1〜1439分で入れてください' };
  }
  const meal: Meal = { day: draft.day, slot: draft.slot, time: { ...draft.time }, note: draft.note, dishes, prepMinutes };
  if (![draft.ingredients, draft.steps, draft.recipeNote, draft.source].some(text => text.trim())) return { meal, copied: draft.copied };
  const ingredients = lines(draft.ingredients).map((line): [string, string] => {
    const separator = line.search(/[:：]/);
    return separator < 0 ? [line, ''] : [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
  });
  const steps = lines(draft.steps);
  if (!ingredients.length || ingredients.some(([name]) => !name) || !steps.length) {
    return { error: '材料と作り方を1行以上入れてください' };
  }
  meal.recipe = { ingredients, steps, minutes: draft.recipeMinutes, note: draft.recipeNote, source: draft.source };
  return { meal, copied: draft.copied };
}

export function recipePrepMinutes(meal: Meal): number | undefined {
  if (meal.prepMinutes !== undefined && meal.prepMinutes > 0) return meal.prepMinutes;
  const minutes = meal.recipe?.minutes;
  return minutes !== undefined && minutes > 0 ? minutes : undefined;
}

export function saveMeal(data: DayData, { meal, copied }: PreparedMeal): DayData {
  const key = mealKey(meal.day, meal.slot);
  const previous = data.meals[key];
  const replacedDishes = copied && previous && (previous.dishes.length !== meal.dishes.length
    || previous.dishes.some((dish, index) => dish !== meal.dishes[index]));
  const prepCompletedAt = replacedDishes ? undefined : previous?.prepCompletedAt;
  return { ...data, meals: { ...data.meals, [key]: { ...meal, prepCompletedAt } } };
}

export function removeMeal(data: DayData, day: string, slot: MealSlot): DayData {
  const key = mealKey(day, slot);
  if (!data.meals[key]) return data;
  const meals = { ...data.meals };
  delete meals[key];
  return { ...data, meals };
}

export function toggleCompletion(data: DayData, day: string, row: CompletableRow, at: number): DayData {
  if (row.kind === 'dayItem') {
    const item = data.dayItems[row.itemId];
    if (!item || item.day !== day) return data;
    const completedAt = item.completedAt === undefined ? at : undefined;
    const timer = completedAt === undefined ? data.timer : stopRowTimer(data.timer, day, row.id, at);
    return { ...data, timer, dayItems: { ...data.dayItems, [item.id]: { ...item, completedAt } } };
  }
  if (row.kind === 'prep') {
    const key = mealKey(day, row.meal.slot);
    const meal = data.meals[key];
    if (!meal) return data;
    const prepCompletedAt = meal.prepCompletedAt === undefined ? at : undefined;
    return { ...data, meals: { ...data.meals, [key]: { ...meal, prepCompletedAt } } };
  }
  const key = recordKey(day, row.routineId);
  const record = routineRecord(data, day, row);
  const completedAt = record.completedAt === undefined ? at : undefined;
  const timer = completedAt === undefined ? data.timer : stopRowTimer(data.timer, day, row.id, at);
  return { ...data, timer, records: { ...data.records, [key]: { ...record, completedAt } } };
}

export function latestRoutineVersion(data: DayData, id: string): RoutineVersion | undefined {
  return data.versions.reduce<RoutineVersion | undefined>((latest, candidate) =>
    candidate.routineId === id && (!latest || latest.startsOn < candidate.startsOn)
      ? candidate : latest, undefined);
}

export function addRoutine(data: DayData, today: string, fields: RoutineFields): DayData {
  const id = nextId('routine', data.routines);
  return {
    ...data,
    routines: [...data.routines, { id, order: nextOrder(data.routines), sample: false }],
    versions: [...data.versions, { ...fields, routineId: id, startsOn: today }],
  };
}

function timerAfterRoutineChange(timer: DayData['timer'], id: string): DayData['timer'] {
  return timer ? stopRowTimer(timer, timer.day, `routine/${id}`) : timer;
}

export function editRoutine(data: DayData, today: string, id: string, fields: RoutineFields): DayData {
  const routine = data.routines.find(item => item.id === id);
  if (!routine || routine.endsOn !== undefined) return data;
  const startsOn = offsetDay(today, 1);
  const version = { ...fields, routineId: id, startsOn };
  const index = data.versions.findIndex(item => item.routineId === id && item.startsOn === startsOn);
  const versions = [...data.versions];
  if (index < 0) versions.push(version);
  else versions[index] = version;
  return { ...data, versions, timer: timerAfterRoutineChange(data.timer, id) };
}

export function removeRoutine(data: DayData, today: string, id: string): DayData {
  const routine = data.routines.find(item => item.id === id);
  if (!routine || routine.endsOn !== undefined) return data;
  const endsOn = offsetDay(today, -1);
  return {
    ...data,
    routines: data.routines.map(item => item.id === id ? { ...item, endsOn } : item),
    timer: timerAfterRoutineChange(data.timer, id),
  };
}

export function moveRoutine(data: DayData, id: string, direction: -1 | 1): DayData {
  const routines = [...data.routines].sort((a, b) => a.order - b.order);
  const active = routines.filter(item => item.endsOn === undefined);
  const index = active.findIndex(item => item.id === id);
  const adjacent = active[index + direction];
  if (index < 0 || !adjacent) return data;
  const from = routines.indexOf(active[index]);
  const to = routines.indexOf(adjacent);
  [routines[from], routines[to]] = [routines[to], routines[from]];
  return { ...data, routines: routines.map((item, order) => ({ ...item, order })) };
}

export function hasSampleItems(data: DayData): boolean {
  return data.routines.some(item => item.sample && item.endsOn === undefined) ||
    data.bagItems.some(item => item.sample);
}

export function timelineEntryOptions(data: DayData) {
  const showRoutineRegistration = !data.routines.some(item => item.endsOn === undefined);
  return { showRoutineRegistration, showSamples: showRoutineRegistration && !hasSampleItems(data) };
}

export function insertSamples(data: DayData, today: string): DayData {
  if (hasSampleItems(data)) return data;
  // 終了した繰り返しも残るので、入れ直すたびに次の組の番号が進む。
  const samples = sampleItems(today, `sample-set-${data.routines.length + 1}-`);
  const routineOrder = nextOrder(data.routines);
  const bagOrder = nextOrder(data.bagItems);
  return {
    ...data,
    routines: [...data.routines, ...samples.routines.map(item => ({ ...item, order: routineOrder + item.order }))],
    versions: [...data.versions, ...samples.versions],
    bagItems: [...data.bagItems, ...samples.bagItems.map(item => ({ ...item, order: bagOrder + item.order }))],
  };
}

export function removeSamples(data: DayData, today: string): DayData {
  if (!hasSampleItems(data)) return data;
  const next = data.routines.reduce((previous, item) =>
    item.sample ? removeRoutine(previous, today, item.id) : previous, data);
  return { ...next, bagItems: data.bagItems.filter(item => !item.sample) };
}
