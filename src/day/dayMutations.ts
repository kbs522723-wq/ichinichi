import { offsetDay } from './dates';
import type { DayData, Person, RoutineVersion } from './model';
import { sampleItems } from './sample';

type PersonFields = Pick<Person, 'name' | 'color' | 'self'>;
type RoutineFields = Omit<RoutineVersion, 'routineId' | 'startsOn'>;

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

function nextOrder(rows: { order: number }[]): number {
  return rows.reduce((max, row) => Math.max(max, row.order), -1) + 1;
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
