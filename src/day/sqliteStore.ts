import type { SQLiteDatabase } from 'expo-sqlite';

type SqlValue = string | number | null;

export interface SqlExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, ...params: SqlValue[]): Promise<void>;
  get<T>(sql: string, ...params: SqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
}

export interface SqliteStore extends SqlExecutor {
  transaction(work: (tx: SqlExecutor) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

function executor(db: SQLiteDatabase): SqlExecutor {
  return {
    exec: sql => db.execAsync(sql),
    async run(sql, ...params) {
      await db.runAsync(sql, ...params);
    },
    async get<T>(sql: string, ...params: SqlValue[]) {
      return (await db.getFirstAsync<T>(sql, ...params)) ?? undefined;
    },
    all: (sql, ...params) => db.getAllAsync(sql, ...params),
  };
}

export function expoSqliteStore(db: SQLiteDatabase): SqliteStore {
  return {
    ...executor(db),
    transaction: work => db.withExclusiveTransactionAsync(tx => work(executor(tx))),
    close: () => db.closeAsync(),
  };
}
