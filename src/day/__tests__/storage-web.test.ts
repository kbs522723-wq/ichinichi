/** @jest-environment node */
import { defaultSettings } from '../model';
import { starterData } from '../sample';
import { loadData, saveData } from '../storage.web';

test('old Web data picks up defaults and keeps using ichinichi/v1', async () => {
  const today = '2026-12-07';
  const key = 'ichinichi/v1';
  const { dayItems, settings, ...legacy } = starterData(today);
  legacy.people[0].name = '利用者の編集';
  const original = JSON.stringify(legacy);
  const values = new Map([[key, original]]);
  const property = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (id: string) => values.get(id) ?? null, setItem: (id: string, value: string) => values.set(id, value) },
  });
  try {
    const data = await loadData(today);
    expect(data).toStrictEqual({ ...legacy, dayItems: {}, settings: defaultSettings() });
    expect(values.get(key)).toBe(original);
    const next = {
      ...data,
      settings: { ...settings, bagLeadMinutes: 0 },
      dayItems: { ...dayItems, task: {
        id: 'task', day: today, title: '読書', kind: 'chore' as const, order: 0, time: { mode: 'exact' as const, minute: 0 },
      } },
    };
    await saveData(today, data, next);
    expect([...values.keys()]).toEqual([key]);
    expect(await loadData(today)).toStrictEqual(next);
  } finally {
    if (property) Object.defineProperty(globalThis, 'localStorage', property);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
