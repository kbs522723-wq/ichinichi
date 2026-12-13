import * as Calendar from 'expo-calendar';
import { Platform } from 'react-native';

import { localDate, offsetDay } from './dates';
import type { Assignment, CalendarEvent } from './model';

export type CalendarList = { status: 'undetermined' | 'allowed' | 'denied' | 'sample'; calendars: { id: string; name: string }[] };
// Webの見本の予定だけは端末のカレンダーに属さない。
export type ReadCalendarEvent = CalendarEvent & { calendarId?: string };

export async function listCalendars(request = false): Promise<CalendarList> {
  if (Platform.OS !== 'ios') return { status: 'denied', calendars: [] };
  const permission = request ? await Calendar.requestCalendarPermissions() : await Calendar.getCalendarPermissions();
  if (!permission.granted) {
    return { status: permission.status === 'undetermined' ? 'undetermined' : 'denied', calendars: [] };
  }
  const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
  return { status: 'allowed', calendars: calendars.map(calendar => ({ id: calendar.id, name: calendar.title })) };
}

export async function readEvents(days: string[], assignments: Assignment[], _today: string): Promise<ReadCalendarEvent[]> {
  if (!assignments.length || !days.length || Platform.OS !== 'ios') return [];
  if (!(await Calendar.getCalendarPermissions()).granted) return [];
  const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
  const people = new Map(assignments.map(item => [item.calendarId, item.personId]));
  const ids = calendars.filter(calendar => people.has(calendar.id)).map(calendar => calendar.id);
  if (!ids.length) return [];
  const events = await Calendar.listEvents(ids, localDate(days[0]), localDate(offsetDay(days[days.length - 1], 1)));
  return events.map(event => {
    const start = new Date(event.startDate).getTime();
    return {
      id: `${event.calendarId}/${event.id}`,
      calendarId: event.calendarId,
      title: event.title || '名称未設定の予定',
      personId: people.get(event.calendarId)!,
      start, end: new Date(event.endDate).getTime(), allDay: event.allDay,
    };
  }).filter(event => Number.isFinite(event.start) && Number.isFinite(event.end));
}
