import type { CalendarList } from './calendarSource';
import type { Assignment, CalendarEvent } from './model';
import { sampleEvents } from './sample';

export async function listCalendars(_request = false): Promise<CalendarList> {
  return { status: 'sample', calendars: [] };
}

export async function readEvents(days: string[], _assignments: Assignment[], today: string): Promise<CalendarEvent[]> {
  return days.flatMap(day => sampleEvents(day, today));
}
