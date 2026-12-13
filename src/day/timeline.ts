import { dayKey, localDate, minuteOfDay, offsetDay } from './dates';
import { type BagRecord, type CalendarEvent, type DayData, type DayItem, type DayRecord, type Meal, type MealSlot, type Time, type TimelineRow, hasChange, mealKey, recordKey } from './model';

export const exact = (minute: number): Time => ({ mode: 'exact', minute: Math.max(0, minute) });
const dayItemRowPrefix = 'day-item/';
const routineRowPrefix = 'routine/';
export const dayItemRowId = (id: string) => dayItemRowPrefix + id;
type DayItemRow = Omit<DayItem, 'day' | 'kind'> & {
  kind: 'dayItem'; itemId: string; chore: boolean;
};
export type DayTimelineRow = TimelineRow | DayItemRow;

function routineVersionOnDay(versions: DayData['versions'], id: string, day: string) {
  return versions.reduce<(typeof versions)[number] | undefined>((latest, candidate) =>
    candidate.routineId === id && candidate.startsOn <= day && (!latest || latest.startsOn < candidate.startsOn)
      ? candidate : latest, undefined);
}

export function getTimerName(data: DayData | null): string {
  const fallback = 'タイマー';
  if (!data?.timer || data.timer.status === 'idle') return fallback;
  const { day, rowId } = data.timer;
  if (rowId.startsWith(dayItemRowPrefix)) {
    const item = data.dayItems[rowId.slice(dayItemRowPrefix.length)];
    return item?.day === day ? item.title || fallback : fallback;
  }
  if (!rowId.startsWith(routineRowPrefix)) return fallback;
  const id = rowId.slice(routineRowPrefix.length);
  const title = data.records[recordKey(day, id)]?.change.title;
  return title || routineVersionOnDay(data.versions, id, day)?.title || fallback;
}

const eventMinute = (event: CalendarEvent) => minuteOfDay(new Date(event.start));
const mealSlots: MealSlot[] = ['朝食', '昼食', '夕食'];

export function eventsOnDay(day: string, events: CalendarEvent[]) {
  const start = localDate(day).getTime();
  const end = localDate(offsetDay(day, 1)).getTime();
  return events.filter(event => event.start < end && (event.end > start || event.start >= start))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
}

const rank = { event: 0, bag: 1, prep: 2, meal: 3, routine: 4, dayItem: 5 };
function sortMinute(time: Time): number {
  if (time.mode !== 'band') return time.minute;
  return { 朝: 719.5, 昼: 1019.5, 夜: 1439.5 }[time.band];
}

export function buildTimeline(day: string, data: DayData, events: CalendarEvent[]) {
  const cards = eventsOnDay(day, events);
  const timed = cards.filter(event => !event.allDay && dayKey(new Date(event.start)) === day);
  const self = data.people.find(person => person.self)?.id;
  const candidates = timed.filter(event => event.personId === self);
  const first = candidates[0];
  const firstMinute = first && eventMinute(first);
  const rows: DayTimelineRow[] = timed.map((event, order) => ({
    id: `event/${event.id}`, kind: 'event', title: event.title, event, time: exact(eventMinute(event)), order,
  }));

  for (const routine of data.routines) {
    const version = routineVersionOnDay(data.versions, routine.id, day);
    if (!version) continue;
    const record = data.records[recordKey(day, routine.id)];
    if (!record && ((routine.endsOn && routine.endsOn < day) ||
      (version.weekdays && !version.weekdays.includes(localDate(day).getDay())))) continue;
    const relative = version.time.mode === 'relative';
    const defaultTime = version.time.mode === 'relative'
      ? firstMinute === undefined ? undefined : exact(firstMinute - version.time.before)
      : version.time;
    const time = record?.change.time ?? record?.fixedTime ?? defaultTime;
    if (!time) continue;
    const basis = record ? record.fixedBasis : relative ? firstMinute : undefined;
    rows.push({
      id: routineRowPrefix + routine.id, kind: 'routine', routineId: routine.id, title: record?.change.title ?? version.title,
      time, basis: record?.change.time ? undefined : basis, order: routine.order, note: record?.change.note,
      chore: version.kind === 'chore', timer: version.timer, duration: version.duration, change: record?.change,
      completedAt: record?.completedAt, skipped: record?.skipped,
    });
  }

  for (const item of Object.values(data.dayItems)) {
    if (item.day !== day) continue;
    const { id, title, time, order, note, duration, timer, completedAt } = item;
    rows.push({
      id: dayItemRowId(id), kind: 'dayItem', itemId: id, chore: item.kind === 'chore',
      title, time, order, note, duration, timer, completedAt,
    });
  }

  const bag = data.bags[day] ?? (first && newBagRecord(day, first, data.settings.bagLeadMinutes));
  const items = [...(bag?.items ?? data.bagItems)].sort((a, b) => a.order - b.order);
  if (bag && (items.length || bag.skipped)) {
    const basis = candidates.find(event => event.id === bag.event.id);
    rows.push({
      id: 'bag', kind: 'bag', title: '持ち物の確認', time: bag.fixedTime, order: 0,
      record: bag, items, basis: basis && eventMinute(basis), missing: !basis, skipped: bag.skipped,
      completedAt: bag.completedAt,
    });
  }

  mealSlots.forEach((slot, order) => {
    const saved = data.meals[mealKey(day, slot)];
    const defaults = data.settings.mealSlots[slot];
    if (!saved && !defaults.enabled) return;
    const meal: Meal = saved ?? {
      day, slot, dishes: [], time: { ...defaults.time },
    };
    const prep = meal.prepMinutes != null && meal.prepMinutes > 0 && meal.time.mode !== 'band'
      ? exact(meal.time.minute - meal.prepMinutes) : undefined;
    if (prep) rows.push({
      id: `prep/${slot}`, kind: 'prep', title: '調理スタート', time: prep, order,
      meal, showRecipe: !!meal.recipe, completedAt: meal.prepCompletedAt,
    });
    rows.push({
      id: `meal/${slot}`, kind: 'meal', title: slot, time: meal.time, order,
      note: meal.note, meal, showRecipe: !prep && !!meal.recipe,
    });
  });

  rows.sort((a, b) => sortMinute(a.time) - sortMinute(b.time) || rank[a.kind] - rank[b.kind] || a.order - b.order);
  const isSkipped = (row: DayTimelineRow) => 'skipped' in row && row.skipped;
  return { cards, candidates, rows: rows.filter(row => !isSkipped(row)), skipped: rows.filter(isSkipped) };
}

export function dayHasItems(day: string, data: DayData, events: CalendarEvent[]): boolean {
  return eventsOnDay(day, events).length > 0 ||
    mealSlots.some(slot => !!data.meals[mealKey(day, slot)]) ||
    Object.values(data.dayItems).some(item => item.day === day) ||
    data.routines.some(routine => hasChange(data.records[recordKey(day, routine.id)]?.change));
}

export function routineRecord(data: DayData, day: string, row: Extract<TimelineRow, { kind: 'routine' }>): DayRecord {
  return data.records[recordKey(day, row.routineId)] ?? {
    day, routineId: row.routineId, fixedTime: row.time, fixedBasis: row.basis, change: {},
  };
}

export function newBagRecord(day: string, event: CalendarEvent, bagLeadMinutes: number): BagRecord {
  const minute = eventMinute(event);
  return { day, event: { id: event.id, title: event.title, minute }, fixedTime: exact(minute - bagLeadMinutes), checked: [] };
}

export function bagCount(items: readonly { id: string }[], checked: readonly string[]): number {
  return items.filter(item => checked.includes(item.id)).length;
}
