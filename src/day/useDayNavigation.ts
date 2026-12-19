import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { dateStripPage, dateStripRange, dayKey, isInDateStrip, localDate } from './dates';

type Navigation = { today: string; selected: string; direction: -1 | 0 | 1; week: number };

export function useDayNavigation() {
  const [navigation, setNavigation] = useState<Navigation>(() => {
    const today = dayKey(new Date());
    return { today, selected: today, direction: 0, week: 0 };
  });
  const { today, week } = navigation;
  const range = useMemo(() => dateStripRange(today), [today]);
  const page = useMemo(() => dateStripPage(today, week, range), [today, week, range]);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(timeout);
      const now = new Date();
      const nextDay = dayKey(now);
      setNavigation(previous => {
        if (nextDay === previous.today) return previous;
        if (previous.selected === previous.today || !isInDateStrip(previous.selected, dateStripRange(nextDay))) {
          return { today: nextDay, selected: nextDay, direction: 0, week: 0 };
        }
        const elapsed = localDate(previous.selected).getTime() - localDate(nextDay).getTime();
        const days = Math.round(elapsed / 86_400_000);
        return { ...previous, today: nextDay, week: Math.floor(days / 7) };
      });
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      timeout = setTimeout(refresh, midnight.getTime() - now.getTime());
    }
    refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
      else clearTimeout(timeout);
    });
    return () => { subscription.remove(); clearTimeout(timeout); };
  }, []);

  const moveWeek = useCallback((step: -1 | 1) => {
    setNavigation(previous => {
      const current = dateStripPage(previous.today, previous.week, dateStripRange(previous.today));
      if (!(step < 0 ? current.canGoBack : current.canGoForward)) return previous;
      return { ...previous, week: previous.week + step };
    });
  }, []);

  function select(day: string, resetWeek: boolean) {
    setNavigation(previous => ({
      ...previous, selected: day, week: resetWeek ? 0 : previous.week,
      direction: day === previous.selected ? previous.direction : day < previous.selected ? -1 : 1,
    }));
  }

  return { ...navigation, ...page, select, moveWeek, range };
}
