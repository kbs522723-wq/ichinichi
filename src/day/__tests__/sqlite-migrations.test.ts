/** @jest-environment node */
import { DatabaseSync } from 'node:sqlite';
import { completeOnboarding } from '../dayMutations';
import { defaultSettings, type DayData, type Timer } from '../model';
import { demoData, sampleItems, starterData } from '../sample';
import { migrateDatabase, MigrationError } from '../sqliteMigrations';
import type { SqlExecutor, SqliteStore } from '../sqliteStore';
import { createDayStorage } from '../storage';
import { buildTimeline } from '../timeline';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

const today = '2026-12-07';
const tomorrow = '2026-12-08';
const v1Tables = [
  'people', 'calendar_assignments', 'routines', 'routine_versions', 'day_records', 'meals',
  'bag_items', 'bag_records', 'timer',
] as const;
const v2Tables = [...v1Tables, 'day_items', 'settings'];
type V1Table = typeof v1Tables[number];
type V1Data = Omit<DayData, 'dayItems' | 'settings'>;

const connections: DatabaseSync[] = [];
function openDatabase() {
  const db = new DatabaseSync(':memory:');
  connections.push(db);
  return db;
}

afterEach(() => {
  for (const db of connections.splice(0)) {
    if (db.isOpen) db.close();
  }
});

function nodeStore(db: DatabaseSync, beforeRun?: (sql: string) => void): SqliteStore {
  const executor: SqlExecutor = {
    async exec(sql) { db.exec(sql); },
    async run(sql, ...params) {
      beforeRun?.(sql);
      db.prepare(sql).run(...params);
    },
    async get<T>(sql: string, ...params: (string | number | null)[]) {
      return db.prepare(sql).get(...params) as T | undefined;
    },
    async all<T>(sql: string, ...params: (string | number | null)[]) {
      return db.prepare(sql).all(...params) as T[];
    },
  };
  return {
    ...executor,
    async transaction(work) {
      db.exec('BEGIN');
      try {
        await work(executor);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    async close() { db.close(); },
  };
}

const activeTimer: Timer = {
  day: today, rowId: 'routine/getting-ready', minutes: 15, mode: 'countdown', status: 'running',
  updatedAt: 1_800_000_000_000, endsAt: 1_800_000_900_000, notificationId: 'ichinichi-timer-1800000000000',
};

function createV1(db: DatabaseSync, timer: Timer | null = null) {
  const sample = demoData(today);
  const midnight = { mode: 'exact', minute: 0 } as const;
  const edited: V1Data = {
    people: [...sample.people, { id: 'family', name: '家族', self: false, color: '#000000' }],
    assignments: [{ calendarId: 'calendar-1', name: '外出', personId: 'self' }],
    routines: [...sample.routines, { id: 'user-item', order: 0, endsOn: tomorrow, sample: false }],
    versions: [
      ...sample.versions,
      { routineId: 'user-item', startsOn: today, title: '深夜の支度', kind: 'routine', time: midnight, weekdays: [] },
      { routineId: 'user-item', startsOn: tomorrow, title: '週末の支度', kind: 'routine', time: midnight, weekdays: [0, 6] },
    ],
    records: {
      [`${today}/user-item`]: { day: today, routineId: 'user-item', fixedTime: midnight, fixedBasis: 0, change: {} },
      [`${tomorrow}/user-item`]: { day: tomorrow, routineId: 'user-item', fixedTime: midnight, change: { note: '' } },
    },
    meals: { ...sample.meals, [`${today}/朝食`]: { ...sample.meals[`${today}/朝食`], note: '利用者のメモ' } },
    bagItems: [...sample.bagItems, { id: 'user-bag', title: '水筒', order: 0, sample: false }],
    bags: {
      [today]: { day: today, event: { id: 'before', title: '外出', minute: 0 }, fixedTime: midnight, checked: [] },
      [tomorrow]: { day: tomorrow, event: { id: 'after', title: '外出', minute: 0 }, fixedTime: midnight, items: [], checked: [] },
    },
    timer,
  };
  const entries: Record<V1Table, [string, unknown][]> = {
    people: edited.people.map(row => [row.id, row]),
    calendar_assignments: edited.assignments.map(row => [row.calendarId, row]),
    routines: edited.routines.map(row => [row.id, row]),
    routine_versions: edited.versions.map(row => [`${row.startsOn}/${row.routineId}`, row]),
    day_records: Object.entries(edited.records),
    meals: Object.entries(edited.meals),
    bag_items: edited.bagItems.map(row => [row.id, row]),
    bag_records: Object.entries(edited.bags),
    timer: timer ? [['current', timer]] : [],
  };
  for (const table of v1Tables) {
    db.exec(`CREATE TABLE ${table} (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL)`);
    const insert = db.prepare(`INSERT INTO ${table} (id, payload) VALUES (?, ?)`);
    for (const [id, payload] of entries[table]) insert.run(id, JSON.stringify(payload));
  }
  db.exec('PRAGMA user_version = 1');
  return edited;
}

function readV1(db: DatabaseSync): V1Data {
  function read<T>(table: V1Table): [string, T][] {
    const rows = db.prepare(`SELECT id, payload FROM ${table}`).all() as { id: string; payload: string }[];
    return rows.map(row => [row.id, JSON.parse(row.payload) as T]);
  }
  function list<T>(table: V1Table): T[] {
    return read<T>(table).map(([, value]) => value);
  }
  return {
    people: list('people'), assignments: list('calendar_assignments'), routines: list('routines'),
    versions: list('routine_versions'), records: Object.fromEntries(read('day_records')),
    meals: Object.fromEntries(read('meals')), bagItems: list('bag_items'), bags: Object.fromEntries(read('bag_records')),
    timer: list<Timer>('timer')[0] ?? null,
  };
}

function tableNames(db: DatabaseSync) {
  return db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all().map(row => String(row.name));
}

function bytes(db: DatabaseSync, names: readonly string[]) {
  return Object.fromEntries(names.map(name => [name, db.prepare(
    `SELECT hex(id) AS id, hex(payload) AS payload FROM ${name} ORDER BY id`,
  ).all()]));
}

function version(db: DatabaseSync) {
  return db.prepare('PRAGMA user_version').get()?.user_version;
}

function rowWrites(db: DatabaseSync) {
  return Number(db.prepare('SELECT total_changes() AS count').get()?.count);
}

function snapshot(db: DatabaseSync) {
  return {
    version: version(db),
    schema: db.prepare('SELECT type, name, tbl_name, rootpage, sql FROM sqlite_schema ORDER BY name').all(),
    rows: bytes(db, tableNames(db)),
  };
}

const seedUnexpected = () => Promise.reject(new Error('Unexpected sample seed'));

test('新品の starterData は本人1人と見本の繰り返し・持ち物だけで始まる', () => {
  const samples = sampleItems(today);
  expect(samples.routines.length).toBeGreaterThan(0);
  expect(samples.bagItems.length).toBeGreaterThan(0);
  expect(starterData(today)).toStrictEqual({
    people: [{ id: 'self', name: '自分', self: true, color: '#285b45' }], ...samples,
    assignments: [], records: {}, meals: {}, bags: {}, timer: null, dayItems: {}, settings: defaultSettings(),
  });
});

test('版0から作った新品は11表に starterData を一度だけ保存し、onboardingComplete は false', async () => {
  const db = openDatabase();
  const connect = async () => nodeStore(db);
  const expected = starterData(today);
  expect(await createDayStorage(connect).loadData(today)).toStrictEqual(expected);
  expect(version(db)).toBe(2);
  expect(tableNames(db)).toEqual([...v2Tables].sort());
  const settings = db.prepare('SELECT id, payload FROM settings').all();
  expect(settings).toHaveLength(1);
  expect(settings[0].id).toBe('app');
  expect(JSON.parse(String(settings[0].payload))).toStrictEqual({
    mealSlots: {
      朝食: { enabled: true, time: { mode: 'exact', minute: 450 } },
      昼食: { enabled: true, time: { mode: 'exact', minute: 720 } },
      夕食: { enabled: true, time: { mode: 'exact', minute: 1110 } },
    },
    bagLeadMinutes: 10,
    onboardingComplete: false,
  });
  const before = snapshot(db);
  expect(await createDayStorage(connect).loadData(tomorrow)).toStrictEqual(expected);
  expect(snapshot(db)).toEqual(before);
});

test.each([null, activeTimer])('v1 keeps all bytes and reads the same data with timer %j', async timer => {
  const db = openDatabase();
  const edited = createV1(db, timer);
  const before = bytes(db, v1Tables);
  const legacy = readV1(db);
  const writes = rowWrites(db);
  expect(legacy).toStrictEqual(edited);

  const data = await createDayStorage(async () => nodeStore(db)).loadData(today);
  expect(version(db)).toBe(2);
  expect(tableNames(db)).toEqual([...v2Tables].sort());
  expect(bytes(db, v1Tables)).toEqual(before);
  expect(rowWrites(db) - writes).toBe(1);
  expect(data).toStrictEqual({ ...legacy, dayItems: {}, settings: defaultSettings() });
});

// 2026-12-07 の実機確認の再現：旧版で同じ項目にメモを書いてから完了を付け、新版に上げてもメモが時系列に出る。
test('a v1 note and completion on the same routine both reach the v2 timeline', async () => {
  const db = openDatabase();
  createV1(db);
  const row = buildTimeline(today, readV1Data(db), []).rows.find(item => item.id === 'routine/curtains');
  if (row?.kind !== 'routine') throw new Error('Sample routine is missing');
  const key = `${today}/curtains`;
  const record = { day: today, routineId: 'curtains', fixedTime: row.time, change: { note: '移行の確認' }, completedAt: 1_800_000_000_000 };
  db.prepare('INSERT INTO day_records (id, payload) VALUES (?, ?)').run(key, JSON.stringify(record));

  const data = await createDayStorage(async () => nodeStore(db)).loadData(today);
  expect(data.records[key]).toStrictEqual(record);
  const migrated = buildTimeline(today, data, []).rows.find(item => item.id === 'routine/curtains');
  expect(migrated).toMatchObject({ note: '移行の確認', completedAt: 1_800_000_000_000 });
});

function readV1Data(db: DatabaseSync): DayData {
  return { ...readV1(db), dayItems: {}, settings: defaultSettings() };
}

test('a failure inserting settings rolls back tables, rows and version', async () => {
  const db = openDatabase();
  createV1(db, activeTimer);
  const before = snapshot(db);
  const fault = new Error('Injected settings failure');
  const store = nodeStore(db, sql => {
    if (sql.startsWith('INSERT INTO settings ')) throw fault;
  });
  await expect(migrateDatabase(store, seedUnexpected)).rejects.toMatchObject({ code: 'migration-failed', cause: fault });
  expect(snapshot(db)).toEqual(before);
  await expect(createDayStorage(async () => nodeStore(db)).loadData(today)).resolves.toMatchObject({ timer: activeTimer });
});

test.each([
  ['PRAGMA user_version = 3', 'newer-version'],
  ['PRAGMA user_version = -1', 'invalid-version'],
  ['DROP TABLE routine_versions', 'missing-table'],
  ['PRAGMA user_version = 2', 'missing-table'],
  ['PRAGMA user_version = 0', 'unexpected-table'],
])('rejects %s without writes and reopens a working database', async (change, code) => {
  const bad = openDatabase();
  createV1(bad, activeTimer);
  bad.exec(change);
  const before = snapshot(bad);
  const writes = rowWrites(bad);
  const store = nodeStore(bad);
  await expect(migrateDatabase(store, seedUnexpected)).rejects.toBeInstanceOf(MigrationError);
  expect(snapshot(bad)).toEqual(before);
  expect(rowWrites(bad)).toBe(writes);

  const good = openDatabase();
  const connect = jest.fn(async () => nodeStore(good)).mockResolvedValueOnce(store);
  const storage = createDayStorage(connect);
  await expect(storage.loadData(today)).rejects.toMatchObject({ code });
  expect(bad.isOpen).toBe(false);
  await expect(storage.loadData(today)).resolves.toStrictEqual(starterData(today));
  expect(connect).toHaveBeenCalledTimes(2);
});

test('a load failure after opening closes the connection before the next read', async () => {
  const bad = openDatabase();
  createV1(bad);
  await migrateDatabase(nodeStore(bad), seedUnexpected);
  bad.prepare('INSERT INTO day_items (id, payload) VALUES (?, ?)').run('broken', '{');
  const good = openDatabase();
  const storage = createDayStorage(jest.fn(async () => {
    expect(bad.isOpen).toBe(false);
    return nodeStore(good);
  }).mockResolvedValueOnce(nodeStore(bad)));

  const first = storage.loadData(today);
  const second = storage.loadData(today);
  await expect(first).rejects.toBeInstanceOf(SyntaxError);
  await expect(second).resolves.toStrictEqual(starterData(today));
});

test('v2 は動作中のカウントダウンの旧識別子と終了時刻をそのまま読み込める', async () => {
  const db = openDatabase();
  const connect = async () => nodeStore(db);
  const storage = createDayStorage(connect);
  const before = await storage.loadData(today);
  await storage.saveData(today, before, { ...before, timer: activeTimer });
  const writes = rowWrites(db);
  expect(version(db)).toBe(2);
  expect((await createDayStorage(connect).loadData(tomorrow)).timer).toStrictEqual(activeTimer);
  expect(rowWrites(db)).toBe(writes);
});

test('v2 opens without rewrites after day items and settings have been saved', async () => {
  const db = openDatabase();
  const connect = async () => nodeStore(db);
  const storage = createDayStorage(connect);
  const before = await storage.loadData(today);
  const next: DayData = {
    ...before,
    dayItems: { task: {
      id: 'task', day: today, title: '読書', kind: 'chore', order: 0, time: { mode: 'band', band: '夜' },
      duration: 15, timer: 15, note: '', completedAt: 1_800_000_000_000,
    } },
    settings: { ...before.settings, bagLeadMinutes: 0, onboardingComplete: true },
  };
  await storage.saveData(today, before, next);
  const saved = snapshot(db);
  const writes = rowWrites(db);
  const reopened = createDayStorage(connect);
  expect(await reopened.loadData(tomorrow)).toStrictEqual(next);
  expect(snapshot(db)).toEqual(saved);
  expect(rowWrites(db)).toBe(writes);
  await reopened.saveData(today, next, { ...next, dayItems: {} });
  expect(await reopened.loadData(today)).toStrictEqual({ ...next, dayItems: {} });
});

test('版2の既存データを開いても見本は足されず、案内を終えると完了フラグだけが保存される', async () => {
  const db = openDatabase();
  createV1(db);
  const connect = async () => nodeStore(db);
  const storage = createDayStorage(connect);
  const previous = await storage.loadData(today);
  const existing = {
    ...previous, routines: previous.routines.filter(item => !item.sample),
    versions: previous.versions.filter(item => item.routineId === 'user-item'),
    bagItems: previous.bagItems.filter(item => !item.sample),
    settings: { ...previous.settings, bagLeadMinutes: 0 },
  };
  await storage.saveData(today, previous, existing);
  expect(version(db)).toBe(2);
  const writes = rowWrites(db);
  const reopened = createDayStorage(connect);
  const loaded = await reopened.loadData(tomorrow);
  expect(loaded).toStrictEqual(existing);
  expect(rowWrites(db)).toBe(writes);
  await reopened.saveData(tomorrow, loaded, completeOnboarding(loaded));
  expect(rowWrites(db) - writes).toBe(1);
  expect(await createDayStorage(connect).loadData(tomorrow)).toStrictEqual({
    ...existing, settings: { ...existing.settings, onboardingComplete: true },
  });
});
