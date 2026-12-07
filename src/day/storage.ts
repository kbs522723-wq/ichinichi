import { openDatabaseAsync } from 'expo-sqlite';
import { recordKey, type DayData } from './model';
import { starterData } from './sample';
import { migrateDatabase, settingsId, tables } from './sqliteMigrations';
import { expoSqliteStore, type SqlExecutor, type SqliteStore } from './sqliteStore';

type Table = keyof typeof tables;
const names = Object.keys(tables) as Table[];

function entries(data: DayData, table: Table): [string, unknown][] {
  switch (table) {
    case 'people': return data.people.map(row => [row.id, row]);
    case 'assignments': return data.assignments.map(row => [row.calendarId, row]);
    case 'routines': return data.routines.map(row => [row.id, row]);
    case 'versions': return data.versions.map(row => [recordKey(row.startsOn, row.routineId), row]);
    case 'bagItems': return data.bagItems.map(row => [row.id, row]);
    case 'timer': return data.timer ? [['current', data.timer]] : [];
    case 'settings': return [[settingsId, data.settings]];
    default: return Object.entries(data[table]);
  }
}

async function writeChanges(db: SqlExecutor, next: DayData, previous?: DayData) {
  for (const key of names) {
    const old = new Map(previous && entries(previous, key).map(([id, value]) => [id, JSON.stringify(value)]));
    for (const [id, value] of entries(next, key)) {
      const json = JSON.stringify(value);
      if (old.get(id) !== json) {
        await db.run(`INSERT OR REPLACE INTO ${tables[key]} (id, payload) VALUES (?, ?)`, id, json);
      }
      old.delete(id);
    }
    for (const id of old.keys()) await db.run(`DELETE FROM ${tables[key]} WHERE id = ?`, id);
  }
}

async function readData(db: SqlExecutor): Promise<DayData> {
  async function read<T>(table: Table): Promise<[string, T][]> {
    const rows = await db.all<{ id: string; payload: string }>(`SELECT id, payload FROM ${tables[table]}`);
    return rows.map(({ id, payload }) => [id, JSON.parse(payload) as T]);
  }
  async function list<T>(table: Table): Promise<T[]> {
    return (await read<T>(table)).map(([, value]) => value);
  }
  const settingsRow = await db.get<{ payload: string }>(`SELECT payload FROM ${tables.settings} WHERE id = ?`, settingsId);
  if (!settingsRow) throw new Error('Missing app settings');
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
    dayItems: Object.fromEntries(await read('dayItems')),
    settings: JSON.parse(settingsRow.payload) as DayData['settings'],
  };
}

export function createDayStorage(connect: () => Promise<SqliteStore>) {
  let opened: SqliteStore | undefined;
  let queue = Promise.resolve();

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const operation = queue.then(work);
    queue = operation.then(() => {}, () => {});
    return operation;
  }

  async function closeAfterFailure() {
    const db = opened;
    opened = undefined;
    try {
      await db?.close();
    } catch {
      // 呼び出し元には、読み込みや移行を止めた元のエラーを返す。
    }
  }

  async function database(today: string): Promise<SqliteStore> {
    if (!opened) {
      opened = await connect();
      try {
        await migrateDatabase(opened, tx => writeChanges(tx, starterData(today)));
      } catch (error) {
        await closeAfterFailure();
        throw error;
      }
    }
    return opened;
  }

  return {
    loadData(today: string): Promise<DayData> {
      return enqueue(async () => {
        const db = await database(today);
        try {
          return await readData(db);
        } catch (error) {
          await closeAfterFailure();
          throw error;
        }
      });
    },
    saveData(today: string, previous: DayData, next: DayData): Promise<void> {
      return enqueue(async () => {
        const db = await database(today);
        await db.transaction(tx => writeChanges(tx, next, previous));
      });
    },
  };
}

export const { loadData, saveData } = createDayStorage(async () =>
  expoSqliteStore(await openDatabaseAsync('ichinichi.db', { useNewConnection: true })),
);
