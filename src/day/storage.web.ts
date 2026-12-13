import { defaultSettings, type DayData } from './model';
import { clearedData, demoData } from './sample';

const key = 'ichinichi/v1';

export async function loadData(today: string): Promise<DayData> {
  const saved = localStorage.getItem(key);
  if (saved !== null) {
    const data = JSON.parse(saved) as DayData;
    return { ...data, dayItems: data.dayItems ?? {}, settings: data.settings ?? defaultSettings() };
  }
  const data = demoData(today);
  localStorage.setItem(key, JSON.stringify(data));
  return data;
}

export async function saveData(_today: string, _previous: DayData, next: DayData) {
  localStorage.setItem(key, JSON.stringify(next));
}

export async function clearData(_today: string): Promise<DayData> {
  const next = clearedData();
  localStorage.setItem(key, JSON.stringify(next));
  return next;
}

export async function compactAfterClear() {}
