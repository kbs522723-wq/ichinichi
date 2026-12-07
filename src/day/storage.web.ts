import { defaultSettings, type DayData } from './model';
import { starterData } from './sample';

const key = 'ichinichi/v1';

export async function loadData(today: string): Promise<DayData> {
  const saved = localStorage.getItem(key);
  if (saved !== null) {
    const data = JSON.parse(saved) as DayData;
    return { ...data, dayItems: data.dayItems ?? {}, settings: data.settings ?? defaultSettings() };
  }
  const data = starterData(today);
  localStorage.setItem(key, JSON.stringify(data));
  return data;
}

export async function saveData(_today: string, _previous: DayData, next: DayData) {
  localStorage.setItem(key, JSON.stringify(next));
}
