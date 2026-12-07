export const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
export const pad = (value: number) => String(value).padStart(2, '0');

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function localDate(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function offsetDay(key: string, offset: number): string {
  const date = localDate(key);
  date.setDate(date.getDate() + offset);
  return dayKey(date);
}

export function dateStripRange(today: string) {
  const date = localDate(today);
  const month = date.getMonth();
  function inYear(year: number) {
    const last = new Date(year, month + 1, 0).getDate();
    return dayKey(new Date(year, month, Math.min(date.getDate(), last)));
  }
  return { first: inYear(date.getFullYear() - 1), last: inYear(date.getFullYear() + 1) };
}

export function isInDateStrip(day: string, range: ReturnType<typeof dateStripRange>): boolean {
  return day >= range.first && day <= range.last;
}

export function dateStripPage(today: string, week: number, range: ReturnType<typeof dateStripRange>) {
  const slots = Array.from({ length: 7 }, (_, index) => {
    const day = offsetDay(today, week * 7 + index);
    return isInDateStrip(day, range) ? day : null;
  });
  return {
    slots,
    days: slots.filter(day => day !== null),
    canGoBack: offsetDay(today, week * 7) > range.first,
    canGoForward: offsetDay(today, week * 7 + 6) < range.last,
  };
}

export const minuteOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes();
export const formatTime = (minute: number) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

export function dateLabel(key: string): string {
  const date = localDate(key);
  return `${date.getMonth() + 1}月${date.getDate()}日（${weekdays[date.getDay()]}）`;
}
