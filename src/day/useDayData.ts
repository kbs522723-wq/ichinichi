import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { beginCalendarRead, emptyCalendarCache, finishCalendarRead, missingWeekDays, type CalendarReadSource } from './calendarCache';
import { listCalendars, readEvents, type CalendarList } from './calendarSource';
import type { CalendarEvent, DayData } from './model';
import { cancelAllReservations, dismissDelivered, installNotificationHandler, timerNotifications } from './notifications';
import { MigrationError } from './sqliteMigrations';
import { clearData, compactAfterClear, loadData, saveData } from './storage';
import { staleTimerMs } from './timer';
import { createDayQueue, type TimerSyncIO } from './timerSync';
import { getTimerName } from './timeline';

type Update = (data: DayData) => DayData;
type LoadError = 'newer-version' | 'migration-failed' | 'read-failed';
export type ClearResult = 'cleared' | 'failed' | 'reading';

async function clearReservations(sync: (io: TimerSyncIO) => Promise<void>, io: TimerSyncIO): Promise<boolean> {
  try {
    await cancelAllReservations();
    return true;
  } catch {
    // 照合で失敗した予約も、直後に一覧を取り直して再試行する。
    await sync({ ...io, onError: () => {} });
  }

  const notifications = io.notifications;
  let failed = false;
  try {
    const remaining = await notifications.identifiers();
    if (!remaining.length) return true;
    for (const id of remaining) {
      try {
        await notifications.cancel(id);
      } catch {
        failed = true;
      }
    }
    return (await notifications.identifiers()).length === 0 && !failed;
  } catch {
    return false;
  }
}

export function useDayData(today: string, selected: string, days: string[]) {
  const seedDay = useRef(today);
  useLayoutEffect(() => { seedDay.current = today; }, [today]);
  const [saved, setSaved] = useState<DayData | null>(null);
  const [pending, setPending] = useState<Update[]>([]);
  const committed = useRef<DayData | null>(null);
  const reading = useRef(true);
  const clearing = useRef(false);
  const [queue] = useState(createDayQueue);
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

  const timerIO = useMemo<TimerSyncIO>(() => ({
    now: Date.now,
    read: () => committed.current,
    async write(previous, next) {
      await saveData(seedDay.current, previous, next);
      committed.current = next;
      setSaved(next);
    },
    notifications: timerNotifications,
    onError: operation => setOperationError({
      save: '変更を保存できませんでした', schedule: '通知を予約できませんでした', cancel: '通知を取り消せませんでした',
    }[operation]),
  }), []);

  useEffect(() => {
    installNotificationHandler();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setNow(Date.now());
        setResume(value => value + 1);
        if (!reading.current) void queue.reconcile(timerIO);
      }
    });
    return () => sub.remove();
  }, [queue, timerIO]);

  useEffect(() => {
    let current = true;
    let timeout: ReturnType<typeof setTimeout>;
    reading.current = true;
    setOperationError('');
    setLoadError(null);
    setReady(false);
    void queue.enqueue(async () => {
      if (!current) return;
      try {
        const data = await loadData(seedDay.current);
        if (!current) return;
        committed.current = data;
        setSaved(data);
        void queue.reconcile(timerIO);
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
  }, [boot, queue, timerIO]);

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
    if (reading.current || clearing.current || !committed.current) return Promise.resolve(false);
    if (optimistic) setPending(values => [...values, change]);
    return queue.update(timerIO, change, optimistic
      ? () => setPending(values => values.filter(value => value !== change)) : undefined);
  }, [queue, timerIO]);

  const clearAll = useCallback(async (): Promise<ClearResult> => {
    if (reading.current) return 'reading';
    if (clearing.current || !committed.current) return 'failed';
    clearing.current = true;
    try {
      return await queue.enqueue(async sync => {
        let next: DayData;
        try {
          next = await clearData(seedDay.current);
        } catch {
          return 'failed';
        }
        committed.current = next;
        setSaved(next);
        setPending([]);
        setOperationError('');
        setCalendarError('');

        const cancelled = await clearReservations(sync, timerIO);
        let dismissed = true;
        try {
          await dismissDelivered();
        } catch {
          dismissed = false;
        }
        if (!cancelled || !dismissed) setOperationError('通知を取り消せませんでした');
        await compactAfterClear();
        return 'cleared';
      });
    } finally {
      clearing.current = false;
    }
  }, [queue, timerIO]);

  const timer = saved?.timer;
  useEffect(() => {
    if (!timer || timer.status === 'finished' || timer.status === 'idle') return;
    setNow(Date.now());
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, [timer]);

  const due = timer?.status === 'running' && timer.mode === 'countdown'
    ? now >= timer.endsAt
    : (timer?.status === 'paused' || timer?.status === 'running') && now - timer.updatedAt > staleTimerMs;
  useEffect(() => {
    if (due) void queue.reconcile(timerIO);
  }, [due, queue, timer, timerIO]);

  const timerName = getTimerName(saved);
  const data = useMemo(() => saved ? pending.reduce((current, change) => change(current), saved) : null, [pending, saved]);

  const setError = useCallback((message: string) => {
    setOperationError(message);
    if (!message) setCalendarError('');
  }, []);

  return {
    data, ready, schedule, calendars, refreshCalendars, now, timerName, update, clearAll,
    error: error || calendarError, loadError, setError,
    retry: () => setBoot(value => value + 1),
  };
}
