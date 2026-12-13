import { missingCalendarAssignments, type ListedCalendar } from './calendarAssignments';
import type { CalendarList, ReadCalendarEvent } from './calendarSource';
import { offsetDay } from './dates';
import { type DayChange, type DayData, type DayItem, type Person, type RoutineVersion, hasChange, mealKey, recordKey } from './model';
import { sampleItems } from './sample';
import { buildTimeline, dayItemRowId, newBagRecord, routineRecord, type DayTimelineRow } from './timeline';

type PersonFields = Pick<Person, 'name' | 'color' | 'self'>;
type RoutineFields = Omit<RoutineVersion, 'routineId' | 'startsOn'>;
export type DayItemFields = Omit<DayItem, 'id' | 'day' | 'order' | 'completedAt'>;
export type CompletableRow = Extract<DayTimelineRow, { kind: 'routine' | 'prep' | 'dayItem' }>;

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

function stopRowTimer(timer: DayData['timer'], day: string, rowId: string): DayData['timer'] {
  return timer?.day === day && timer.rowId === rowId ? null : timer;
}

export function changeRoutineForDay(data: DayData, day: string, row: Extract<DayTimelineRow, { kind: 'routine' }>,
  change: DayChange, skipped?: boolean): DayData {
  if (!hasChange(change) && skipped === undefined) return data;
  const current = routineRecord(data, day, row);
  const record = { ...current, change: { ...current.change, ...change }, skipped: skipped ?? current.skipped };
  const timer = skipped ? stopRowTimer(data.timer, day, row.id) : data.timer;
  return { ...data, timer, records: { ...data.records, [recordKey(day, row.routineId)]: record } };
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
  return { ...data, bags: { ...data.bags, [day]: newBagRecord(day, chosen) } };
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

export function toggleCompletion(data: DayData, day: string, row: CompletableRow, at: number): DayData {
  if (row.kind === 'dayItem') {
    const item = data.dayItems[row.itemId];
    if (!item || item.day !== day) return data;
    const completedAt = item.completedAt === undefined ? at : undefined;
    const timer = completedAt === undefined ? data.timer : stopRowTimer(data.timer, day, row.id);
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
  const timer = completedAt === undefined ? data.timer : stopRowTimer(data.timer, day, row.id);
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
  return timer?.rowId === `routine/${id}` ? null : timer;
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
