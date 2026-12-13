import { offsetDay } from './dates';
import type { CalendarEvent } from './model';
import { eventsOnDay } from './timeline';

export type CalendarReadSource = 'week' | 'selected';
type DayReads = {
  sequence: number;
  week?: number;
  selected?: number;
  resultSource?: CalendarReadSource;
};
type CalendarRead = {
  generation: number;
  source: CalendarReadSource;
  days: { day: string; sequence: number }[];
};
export type CalendarCache = {
  generation: number;
  requestedWeek: boolean;
  reads: Partial<Record<string, DayReads>>;
  schedule: Record<string, CalendarEvent[]>;
};

export function emptyCalendarCache(generation: number): CalendarCache {
  return { generation, requestedWeek: false, reads: {}, schedule: {} };
}

export function missingWeekDays(cache: CalendarCache, visible: string[]): string[] {
  if (!visible.length) return [];
  const range = cache.requestedWeek ? visible : Array.from(
    { length: visible.length + 28 }, (_, index) => offsetDay(visible[0], index - 14),
  );
  return range.filter(day => {
    const entry = cache.reads[day];
    return entry?.resultSource === undefined && entry?.week === undefined;
  });
}

export function beginCalendarRead(cache: CalendarCache, source: CalendarReadSource, days: string[]) {
  const reads = { ...cache.reads };
  const request: CalendarRead = { generation: cache.generation, source, days: [] };
  for (const day of days) {
    const entry = reads[day];
    const sequence = (entry?.sequence ?? 0) + 1;
    reads[day] = { ...entry, sequence, [source]: sequence };
    request.days.push({ day, sequence });
  }
  return { cache: { ...cache, reads, requestedWeek: cache.requestedWeek || source === 'week' }, request };
}

// null は読み込み失敗。成功した空配列は、その日の結果として保存する。
export function finishCalendarRead(cache: CalendarCache, request: CalendarRead, events: CalendarEvent[] | null): CalendarCache {
  if (request.generation !== cache.generation) return cache;
  const current = request.days.filter(({ day, sequence }) => cache.reads[day]?.[request.source] === sequence);
  if (!current.length) return cache;

  const reads = { ...cache.reads };
  let schedule = cache.schedule;
  for (const { day } of current) {
    const entry = { ...reads[day]!, [request.source]: undefined };
    if (events !== null && (request.source === 'selected' || entry.resultSource !== 'selected')) {
      if (schedule === cache.schedule) schedule = { ...schedule };
      schedule[day] = eventsOnDay(day, events);
      entry.resultSource = request.source;
    }
    reads[day] = entry;
  }
  return { ...cache, reads, schedule };
}
