import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { beginCalendarRead, emptyCalendarCache, finishCalendarRead, missingWeekDays, type CalendarReadSource } from './calendarCache';
import { listCalendars, readEvents, type CalendarList } from './calendarSource';
import type { CalendarEvent, DayData } from './model';
import { installNotificationHandler, syncTimerNotification } from './notifications';
import { MigrationError } from './sqliteMigrations';
import { loadData, saveData } from './storage';
import { reconcileTimer } from './timer';
import { getTimerName } from './timeline';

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
  const calendarListSequence = useRef(0);
  const cache = useRef(emptyCalendarCache(1));
  const [schedule, setSchedule] = useState(cache.current.schedule);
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
    const sequence = ++calendarListSequence.current;
    try {
      const result = await listCalendars(request);
      if (sequence !== calendarListSequence.current) return null;
      setCalendars(result);
      return result;
    } catch {
      if (sequence === calendarListSequence.current) setCalendarError('カレンダーを読み込めませんでした');
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshCalendars();
    return () => { calendarListSequence.current += 1; };
  }, [refreshCalendars, resume]);

  const calendarStatus = calendars?.status;
  useLayoutEffect(() => {
    setSchedule(cache.current.schedule);
    return () => { cache.current = emptyCalendarCache(cache.current.generation + 1); };
  }, [assignmentList, calendarStatus, resume, today]);

  const loadSchedule = useCallback((source: CalendarReadSource, dates: string[]) => {
    if (!dates.length || !assignmentList || !calendarStatus) return;
    const started = beginCalendarRead(cache.current, source, dates);
    cache.current = started.cache;
    let showError = true;
    function finish(events: CalendarEvent[] | null) {
      const next = finishCalendarRead(cache.current, started.request, events);
      if (next === cache.current) return;
      cache.current = next;
      setSchedule(next.schedule);
      if (events === null && showError) setCalendarError('予定を読み込めませんでした');
    }
    const readingEvents = calendarStatus === 'allowed' || calendarStatus === 'sample'
      ? readEvents(dates, assignmentList, today) : Promise.resolve([]);
    void readingEvents.then(finish, () => finish(null));
    return () => { showError = false; };
  }, [assignmentList, calendarStatus, today]);

  useEffect(() => {
    return loadSchedule('week', missingWeekDays(cache.current, days));
  }, [days, loadSchedule, resume]);

  useEffect(() => loadSchedule('selected', [selected]), [loadSchedule, resume, selected]);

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

  const timerName = getTimerName(saved);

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
