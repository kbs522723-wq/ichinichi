import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { listCalendars, readEvents, type CalendarList } from './calendarSource';
import { offsetDay } from './dates';
import type { CalendarEvent, DayData } from './model';
import { installNotificationHandler, syncTimerNotification } from './notifications';
import { MigrationError } from './sqliteMigrations';
import { loadData, saveData } from './storage';
import { reconcileTimer } from './timer';

type Update = (data: DayData) => DayData;
type LoadError = 'newer-version' | 'migration-failed' | 'read-failed';

export function useDayData(today: string, selected: string, days: string[]) {
  const [saved, setSaved] = useState<DayData | null>(null);
  const [pending, setPending] = useState<Update[]>([]);
  const committed = useRef<DayData | null>(null);
  const reading = useRef(true);
  const queue = useRef(Promise.resolve());
  const [error, setOperationError] = useState('');
  const [calendarError, setCalendarError] = useState('');
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [boot, setBoot] = useState(0);
  const [resume, setResume] = useState(0);
  const [calendars, setCalendars] = useState<CalendarList | null>(null);
  const [schedule, setSchedule] = useState<Record<string, CalendarEvent[]>>({});
  const [now, setNow] = useState(Date.now);
  const [ready, setReady] = useState(false);
  const assignmentList = saved?.assignments;

  useEffect(() => {
    installNotificationHandler();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setNow(Date.now());
        setResume(value => value + 1);
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let current = true;
    let timeout: ReturnType<typeof setTimeout>;
    reading.current = true;
    setOperationError('');
    setLoadError(null);
    setReady(false);
    queue.current = queue.current.then(async () => {
      if (!current) return;
      try {
        const data = await loadData(today);
        if (!current) return;
        committed.current = data;
        setSaved(data);
        timeout = setTimeout(() => setReady(true), 650);
      } catch (error) {
        committed.current = null;
        if (!current) return;
        setSaved(null);
        setLoadError(error instanceof MigrationError
          ? error.code === 'newer-version' ? 'newer-version' : 'migration-failed'
          : 'read-failed');
      } finally {
        if (current) reading.current = false;
      }
    });
    return () => {
      current = false;
      clearTimeout(timeout);
    };
  }, [boot, today]);

  const refreshCalendars = useCallback(async (request = false) => {
    try {
      const result = await listCalendars(request);
      setCalendars(result);
      return result;
    } catch {
      setCalendarError('カレンダーを読み込めませんでした');
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshCalendars();
  }, [refreshCalendars, resume]);

  const calendarStatus = calendars?.status;
  useEffect(() => {
    setSchedule({});
  }, [assignmentList, calendarStatus, resume, today]);

  useEffect(() => {
    if (!assignmentList || !calendarStatus) return;
    let current = true;
    const range = Array.from({ length: 35 }, (_, index) => offsetDay(days[0], index - 14));
    void readEvents(range, assignmentList, today).then(events => {
      if (!current) return;
      // 選んだ日を個別に読み直した結果は、帯の読み足しで上書きしない。
      setSchedule(previous => ({ ...Object.fromEntries(range.map(day => [day, events])), ...previous }));
    }).catch(() => {
      if (current) setCalendarError('予定を読み込めませんでした');
    });
    return () => { current = false; };
  }, [assignmentList, calendarStatus, days, resume, today]);

  useEffect(() => {
    if (!assignmentList || !calendarStatus) return;
    let current = true;
    void readEvents([selected], assignmentList, today).then(events => {
      if (current) setSchedule(previous => ({ ...previous, [selected]: events }));
    }).catch(() => {
      if (current) setCalendarError('予定を読み込めませんでした');
    });
    return () => { current = false; };
  }, [assignmentList, calendarStatus, resume, selected, today]);

  const update = useCallback((change: Update, optimistic = false): Promise<boolean> => {
    if (reading.current || !committed.current) return Promise.resolve(false);
    if (optimistic) setPending(values => [...values, change]);
    const operation = queue.current.then(async () => {
      try {
        const previous = committed.current;
        if (!previous) return false;
        const next = change(previous);
        if (next !== previous) {
          await saveData(today, previous, next);
          committed.current = next;
          setSaved(next);
        }
        return true;
      } catch {
        setOperationError('変更を保存できませんでした');
        return false;
      } finally {
        if (optimistic) setPending(values => values.filter(value => value !== change));
      }
    });
    queue.current = operation.then(() => {});
    return operation;
  }, [today]);

  const timer = saved?.timer;
  useEffect(() => {
    if (!timer || timer.status === 'finished') return;
    setNow(Date.now());
    const clock = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(clock);
  }, [timer]);

  useEffect(() => {
    if (!timer || reconcileTimer(timer, now) === timer) return;
    void update(previous => previous.timer === timer
      ? { ...previous, timer: reconcileTimer(timer, Date.now()) } : previous);
  }, [now, timer, update]);

  const timerTitle = timer && saved?.versions
    .filter(version => 'routine/' + version.routineId === timer.rowId && version.startsOn <= timer.day)
    .reduce<{ title: string; startsOn: string } | undefined>((latest, version) =>
      !latest || latest.startsOn < version.startsOn ? version : latest, undefined);
  const timerName = timer && saved?.records[`${timer.day}/${timer.rowId.slice('routine/'.length)}`]?.change.title
    || timerTitle?.title || 'タイマー';

  const notificationQueue = useRef(Promise.resolve());
  const hasSaved = !!saved;
  useEffect(() => {
    if (!hasSaved) return;
    let current = true;
    notificationQueue.current = notificationQueue.current.then(async () => {
      if (!current) return;
      try {
        await syncTimerNotification(timer ?? null, timerName);
      } catch {
        if (current) setOperationError('通知を予約できませんでした');
      }
    });
    return () => { current = false; };
  }, [hasSaved, resume, timer, timerName]);

  const data = useMemo(() => saved ? pending.reduce((current, change) => change(current), saved) : null, [pending, saved]);

  const setError = useCallback((message: string) => {
    setOperationError(message);
    if (!message) setCalendarError('');
  }, []);

  return {
    data, ready, schedule, calendars, refreshCalendars, now, timerName, update,
    error: error || calendarError, loadError, setError,
    retry: () => setBoot(value => value + 1),
  };
}
