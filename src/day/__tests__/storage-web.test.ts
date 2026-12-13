/** @jest-environment node */
import { defaultSettings } from '../model';
import { demoData } from '../sample';
import { clearData, loadData, saveData } from '../storage.web';

test('old Web data picks up defaults and keeps using ichinichi/v1', async () => {
  const today = '2026-12-07';
  const key = 'ichinichi/v1';
  const { dayItems, settings, ...legacy } = demoData(today);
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

test('Web は同じキーを1回で上書きし、再読み込みでも見本と案内が戻らない', async () => {
  const key = 'ichinichi/v1';
  const values = new Map([[key, JSON.stringify(demoData('2026-12-07'))], ['other', 'keep']]);
  const setItem = jest.fn((id: string, value: string) => values.set(id, value));
  const property = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: (id: string) => values.get(id) ?? null, setItem },
  });
  try {
    const next = await clearData('2026-12-07');
    expect(setItem.mock.calls).toEqual([[key, JSON.stringify(next)]]);
    expect(values.get('other')).toBe('keep');
    expect(await loadData('2026-12-08')).toStrictEqual({
      people: [{ id: 'self', name: '自分', self: true, color: '#285b45' }], assignments: [], routines: [],
      versions: [], bagItems: [], meals: {}, records: {}, bags: {}, timer: null, dayItems: {},
      settings: { ...defaultSettings(), onboardingComplete: true },
    });
    expect(setItem).toHaveBeenCalledTimes(1);
  } finally {
    if (property) Object.defineProperty(globalThis, 'localStorage', property);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
