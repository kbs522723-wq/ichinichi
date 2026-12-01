import { dayKey, localDate, minuteOfDay, offsetDay } from './dates';
import { type BagRecord, type CalendarEvent, type DayData, type DayRecord, type Meal, type MealSlot, type Time, type TimelineRow, hasChange, mealKey, recordKey } from './model';

export const exact = (minute: number): Time => ({ mode: 'exact', minute: Math.max(0, minute) });
const eventMinute = (event: CalendarEvent) => minuteOfDay(new Date(event.start));
const bagLeadMinutes = 10;
const mealSlots: MealSlot[] = ['朝食', '昼食', '夕食'];

export function eventsOnDay(day: string, events: CalendarEvent[]) {
  const start = localDate(day).getTime();
  const end = localDate(offsetDay(day, 1)).getTime();
  return events.filter(event => event.start < end && (event.end > start || event.start >= start))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
}

const rank = { event: 0, bag: 1, prep: 2, meal: 3, routine: 4 };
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
  const rows: TimelineRow[] = timed.map((event, order) => ({
    id: `event/${event.id}`, kind: 'event', title: event.title, event, time: exact(eventMinute(event)), order,
  }));

  for (const routine of data.routines) {
    const version = data.versions.reduce<(typeof data.versions)[number] | undefined>((latest, candidate) =>
      candidate.routineId === routine.id && candidate.startsOn <= day && (!latest || latest.startsOn < candidate.startsOn)
        ? candidate : latest, undefined);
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
      id: `routine/${routine.id}`, kind: 'routine', routineId: routine.id, title: record?.change.title ?? version.title,
      time, basis: record?.change.time ? undefined : basis, order: routine.order, note: record?.change.note,
      chore: version.kind === 'chore', timer: version.timer, duration: version.duration, change: record?.change,
      completedAt: record?.completedAt, skipped: record?.skipped,
    });
  }

  const bag = data.bags[day] ?? (first && newBagRecord(day, first));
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
    const meal: Meal = data.meals[mealKey(day, slot)] ?? {
      day, slot, dishes: [], time: exact([450, 720, 1110][order]),
    };
    const prep = meal.prepMinutes != null && meal.time.mode !== 'band'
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
  const isSkipped = (row: TimelineRow) => 'skipped' in row && row.skipped;
  return { cards, candidates, rows: rows.filter(row => !isSkipped(row)), skipped: rows.filter(isSkipped) };
}

export function dayHasItems(day: string, data: DayData, events: CalendarEvent[]): boolean {
  return eventsOnDay(day, events).length > 0 ||
    mealSlots.some(slot => !!data.meals[mealKey(day, slot)]) ||
    data.routines.some(routine => hasChange(data.records[recordKey(day, routine.id)]?.change));
}

export function routineRecord(data: DayData, day: string, row: Extract<TimelineRow, { kind: 'routine' }>): DayRecord {
  return data.records[recordKey(day, row.routineId)] ?? {
    day, routineId: row.routineId, fixedTime: row.time, fixedBasis: row.basis, change: {},
  };
}

export function newBagRecord(day: string, event: CalendarEvent): BagRecord {
  const minute = eventMinute(event);
  return { day, event: { id: event.id, title: event.title, minute }, fixedTime: exact(minute - bagLeadMinutes), checked: [] };
}

export function bagCount(items: readonly { id: string }[], checked: readonly string[]): number {
  return items.filter(item => checked.includes(item.id)).length;
}
