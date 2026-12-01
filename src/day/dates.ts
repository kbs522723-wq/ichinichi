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

export const minuteOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes();
export const formatTime = (minute: number) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

export function dateLabel(key: string): string {
  const date = localDate(key);
  return `${date.getMonth() + 1}月${date.getDate()}日（${weekdays[date.getDay()]}）`;
}
