import type { CalendarList } from './calendarSource';
import type { Assignment } from './model';

export type ListedCalendar = CalendarList['calendars'][number];

export function missingCalendarAssignments(assignments: Assignment[], list: CalendarList | null) {
  if (list?.status !== 'allowed') return [];
  const available = new Set(list.calendars.map(calendar => calendar.id));
  const assigned = new Set(assignments.map(assignment => assignment.calendarId));
  return assignments.filter(assignment => !available.has(assignment.calendarId)).map(assignment => {
    const matches = list.calendars.filter(calendar => calendar.name === assignment.name);
    const candidate = matches.length === 1 && !assigned.has(matches[0].id) ? matches[0] : undefined;
    return { assignment, candidate };
  });
}
