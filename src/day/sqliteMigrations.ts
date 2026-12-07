import { defaultSettings } from './model';
import type { SqlExecutor, SqliteStore } from './sqliteStore';

const v1Tables = {
  people: 'people', assignments: 'calendar_assignments', routines: 'routines', versions: 'routine_versions',
  records: 'day_records', meals: 'meals', bagItems: 'bag_items', bags: 'bag_records', timer: 'timer',
} as const;
const addedTables = { dayItems: 'day_items', settings: 'settings' } as const;
export const tables = { ...v1Tables, ...addedTables };
export const settingsId = 'app';

type MigrationErrorCode = 'newer-version' | 'invalid-version' | 'missing-table' | 'unexpected-table' | 'migration-failed';

export class MigrationError extends Error {
  constructor(readonly code: MigrationErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'MigrationError';
  }
}

export async function migrateDatabase(store: SqliteStore, seed: (tx: SqlExecutor) => Promise<void>) {
  try {
    await store.transaction(async tx => {
      const version = (await tx.get<{ user_version: number }>('PRAGMA user_version'))?.user_version;
      if (version === undefined || version < 0) {
        throw new MigrationError('invalid-version', `Invalid data version: ${version}`);
      }
      if (version > 2) throw new MigrationError('newer-version', `Unsupported data version: ${version}`);

      const rows = await tx.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table'");
      const existing = new Set(rows.map(row => row.name).filter(name => !name.startsWith('sqlite_')));
      const required = Object.values(version === 2 ? tables : v1Tables);
      if (version === 0 && existing.size > 0) {
        throw new MigrationError('unexpected-table', 'Version 0 already contains tables');
      }
      if (version !== 0) {
        const missing = required.filter(name => !existing.has(name));
        if (missing.length > 0) throw new MigrationError('missing-table', `Missing tables: ${missing.join(', ')}`);
      }
      if (version === 2) return;

      for (const table of Object.values(version === 0 ? tables : addedTables)) {
        await tx.exec(`CREATE TABLE ${table} (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL)`);
      }
      if (version === 0) {
        await seed(tx);
      } else {
        await tx.run(`INSERT INTO ${tables.settings} (id, payload) VALUES (?, ?)`, settingsId, JSON.stringify(defaultSettings()));
      }
      await tx.exec('PRAGMA user_version = 2');
    });
  } catch (error) {
    if (error instanceof MigrationError) throw error;
    throw new MigrationError('migration-failed', 'Could not migrate the saved data', { cause: error });
  }
}
