import { missingCalendarAssignments } from '../calendarAssignments';
import { listCalendars, readEvents, type CalendarList } from '../calendarSource';
import { assignCalendar, reassignCalendar, unassignCalendar } from '../dayMutations';
import { starterData } from '../sample';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-calendar', () => ({
  EntityTypes: { EVENT: 'event' },
  getCalendarPermissions: jest.fn(), requestCalendarPermissions: jest.fn(),
  getCalendars: jest.fn(), listEvents: jest.fn(),
}));

const api = jest.requireMock('expo-calendar') as Record<string, jest.Mock>;
const day = '2026-12-07';
const initial = starterData(day);
const old = { id: 'old', name: '学校' };
const replacement = { id: 'new', name: '学校' };
const other = { id: 'other', name: '外出' };
const list: CalendarList = { status: 'allowed', calendars: [replacement, other] };
const assigned = assignCalendar(assignCalendar(initial, old, 'mugi'), other, 'self');

test('許可の照会と要求を区別し、未決定・拒否・許可を返す', async () => {
  api.getCalendarPermissions.mockResolvedValueOnce({ granted: false, status: 'undetermined' });
  expect(await listCalendars()).toEqual({ status: 'undetermined', calendars: [] });
  expect(api.requestCalendarPermissions).not.toHaveBeenCalled();
  api.requestCalendarPermissions.mockResolvedValueOnce({ granted: false, status: 'denied' });
  expect(await listCalendars(true)).toEqual({ status: 'denied', calendars: [] });
  expect(api.getCalendars).not.toHaveBeenCalled();
  api.getCalendarPermissions.mockResolvedValueOnce({ granted: true, status: 'granted' });
  api.getCalendars.mockResolvedValueOnce([{ id: other.id, title: other.name }]);
  expect(await listCalendars()).toEqual({ status: 'allowed', calendars: [other] });
});

test('端末にあり割り当てたカレンダーだけを読み、予定にその識別子を残す', async () => {
  api.getCalendarPermissions.mockResolvedValueOnce({ granted: true });
  api.getCalendars.mockResolvedValueOnce(list.calendars);
  api.listEvents.mockResolvedValueOnce([{ calendarId: other.id, id: 'event', title: '外出', allDay: false,
    startDate: day + 'T09:00:00', endDate: day + 'T10:00:00' }]);
  const events = await readEvents([day], assigned.assignments, day);
  expect(api.listEvents).toHaveBeenCalledWith([other.id], expect.any(Date), expect.any(Date));
  expect(events).toMatchObject([{ id: 'other/event', calendarId: other.id, personId: 'self' }]);
});

test('指定したカレンダーだけの家族を変更・解除し、いない家族への割り当ては保存しない', () => {
  expect(assigned.assignments).toEqual([
    { calendarId: old.id, name: old.name, personId: 'mugi' },
    { calendarId: other.id, name: other.name, personId: 'self' },
  ]);
  const changed = assignCalendar(assigned, old, 'self');
  expect(changed.assignments[0]).toEqual({ ...assigned.assignments[0], personId: 'self' });
  expect(unassignCalendar(changed, old.id).assignments).toEqual([assigned.assignments[1]]);
  expect(assignCalendar(assigned, replacement, 'absent')).toBe(assigned);
  expect(assignCalendar(assigned, old, 'absent')).toBe(assigned);
  expect(unassignCalendar(assigned, 'absent')).toBe(assigned);
});

test('許可後にだけ不明の識別子を検出し、同名が1件で未割り当てなら明示操作で家族を保って付け替える', () => {
  for (const status of ['undetermined', 'denied', 'sample'] as const) {
    expect(missingCalendarAssignments(assigned.assignments, { status, calendars: [] })).toEqual([]);
  }
  expect(missingCalendarAssignments(assigned.assignments, null)).toEqual([]);
  expect(missingCalendarAssignments(assigned.assignments, list)).toEqual([{ assignment: assigned.assignments[0], candidate: replacement }]);
  const result = reassignCalendar(assigned, old.id, replacement.id, list);
  expect(result.assignments).toEqual([{ calendarId: replacement.id, name: replacement.name, personId: 'mugi' }, assigned.assignments[1]]);
  expect(assigned.assignments[0].calendarId).toBe(old.id);
  expect(missingCalendarAssignments(result.assignments, list)).toEqual([]);
  expect(reassignCalendar(result, old.id, replacement.id, list)).toBe(result);
});

test.each([
  { reason: '同名が0件', calendars: [other], data: assigned },
  { reason: '同名が2件', calendars: [...list.calendars, { ...replacement, id: 'duplicate' }], data: assigned },
  { reason: '別の家族に割り当て済み', calendars: list.calendars, data: assignCalendar(assigned, replacement, 'self') },
  { reason: '同じ家族に割り当て済み', calendars: list.calendars, data: assignCalendar(assigned, replacement, 'mugi') },
])('$reason のときは割り当て直せず、元の割り当ては外せる', ({ calendars, data }) => {
  const available: CalendarList = { status: 'allowed', calendars };
  expect(missingCalendarAssignments(data.assignments, available)).toEqual([{ assignment: assigned.assignments[0], candidate: undefined }]);
  expect(reassignCalendar(data, old.id, replacement.id, available)).toBe(data);
  expect(unassignCalendar(data, old.id).assignments).toEqual(data.assignments.filter(item => item.calendarId !== old.id));
});
