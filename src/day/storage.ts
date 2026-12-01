import { openDatabaseAsync } from 'expo-sqlite';
import { Platform } from 'react-native';
import { recordKey, type DayData } from './model';
import { starterData } from './sample';

const tables = {
  people: 'people', assignments: 'calendar_assignments', routines: 'routines', versions: 'routine_versions',
  records: 'day_records', meals: 'meals', bagItems: 'bag_items', bags: 'bag_records', timer: 'timer',
} as const;
type Table = keyof typeof tables;

function entries(data: DayData, table: Table): [string, unknown][] {
  switch (table) {
    case 'people': return data.people.map(row => [row.id, row]);
    case 'assignments': return data.assignments.map(row => [row.calendarId, row]);
    case 'routines': return data.routines.map(row => [row.id, row]);
    case 'versions': return data.versions.map(row => [recordKey(row.startsOn, row.routineId), row]);
    case 'bagItems': return data.bagItems.map(row => [row.id, row]);
    case 'timer': return data.timer ? [['current', data.timer]] : [];
    default: return Object.entries(data[table]);
  }
}

const names = Object.keys(tables) as Table[];
type Database = Awaited<ReturnType<typeof openDatabaseAsync>>;

async function writeChanges(db: Database, next: DayData, previous?: DayData) {
  for (const key of names) {
    const old = new Map(previous && entries(previous, key).map(([id, value]) => [id, JSON.stringify(value)]));
    for (const [id, value] of entries(next, key)) {
      const json = JSON.stringify(value);
      if (old.get(id) !== json) {
        await db.runAsync(`INSERT OR REPLACE INTO ${tables[key]} (id, payload) VALUES (?, ?)`, id, json);
      }
      old.delete(id);
    }
    for (const id of old.keys()) await db.runAsync(`DELETE FROM ${tables[key]} WHERE id = ?`, id);
  }
}

let opened: Promise<Database> | undefined;

async function database(today: string): Promise<Database> {
  opened ??= (async () => {
    const db = await openDatabaseAsync('ichinichi.db');
    try {
      const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
      if (version > 1) throw new Error('Unsupported data version');
      if (version === 0) {
        await db.withExclusiveTransactionAsync(async tx => {
          for (const table of Object.values(tables)) {
            await tx.execAsync(`CREATE TABLE ${table} (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL)`);
          }
          await writeChanges(tx, starterData(today));
          await tx.execAsync('PRAGMA user_version = 1');
        });
      }
      return db;
    } catch (error) {
      await db.closeAsync();
      throw error;
    }
  })().catch(error => {
    opened = undefined;
    throw error;
  });
  return opened;
}

export async function loadData(today: string): Promise<DayData> {
  const db = await database(today);
  async function read<T>(table: Table): Promise<[string, T][]> {
    const rows = await db.getAllAsync<{ id: string; payload: string }>(`SELECT id, payload FROM ${tables[table]}`);
    return rows.map(({ id, payload }) => [id, JSON.parse(payload) as T]);
  }
  async function list<T>(table: Table): Promise<T[]> {
    return (await read<T>(table)).map(([, value]) => value);
  }
  return {
    people: await list('people'),
    assignments: await list('assignments'),
    routines: await list('routines'),
    versions: await list('versions'),
    records: Object.fromEntries(await read('records')),
    meals: Object.fromEntries(await read('meals')),
    bagItems: await list('bagItems'),
    bags: Object.fromEntries(await read('bags')),
    timer: (await list<DayData['timer']>('timer'))[0] ?? null,
  };
}

export async function saveData(today: string, previous: DayData, next: DayData): Promise<void> {
  const db = await database(today);
  if (Platform.OS === 'web') throw new Error('SQLite is only used in the native app');
  await db.withExclusiveTransactionAsync(tx => writeChanges(tx, next, previous));
}
