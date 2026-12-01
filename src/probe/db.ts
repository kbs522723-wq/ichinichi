// 確認用の画面だけが使う保存。場所は expo-sqlite の標準の場所（設計書「保存の場所」）。
import * as SQLite from 'expo-sqlite';

import type { EventRow } from './compare';

export const PROBE_DB_NAME = 'probe.db';

let opened: Promise<SQLite.SQLiteDatabase> | null = null;

export function openProbeDb(): Promise<SQLite.SQLiteDatabase> {
  if (!opened) {
    opened = (async () => {
      const db = await SQLite.openDatabaseAsync(PROBE_DB_NAME);
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS probe_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at TEXT NOT NULL,
          line TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS probe_snapshot (
          event_id TEXT NOT NULL,
          start TEXT NOT NULL,
          end TEXT NOT NULL,
          title TEXT NOT NULL
        );
      `);
      return db;
    })();
  }
  return opened;
}

export type LogLine = { id: number; at: string; line: string };

export async function appendLog(line: string): Promise<void> {
  const db = await openProbeDb();
  await db.runAsync('INSERT INTO probe_log (at, line) VALUES (?, ?)', new Date().toISOString(), line);
}

export async function readLog(): Promise<LogLine[]> {
  const db = await openProbeDb();
  return db.getAllAsync<LogLine>('SELECT id, at, line FROM probe_log ORDER BY id');
}

export async function clearLog(): Promise<void> {
  const db = await openProbeDb();
  await db.runAsync('DELETE FROM probe_log');
}

export async function saveSnapshot(rows: EventRow[]): Promise<void> {
  const db = await openProbeDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM probe_snapshot');
    for (const r of rows) {
      await db.runAsync(
        'INSERT INTO probe_snapshot (event_id, start, end, title) VALUES (?, ?, ?, ?)',
        r.id,
        r.start,
        r.end,
        r.title
      );
    }
  });
}

export async function readSnapshot(): Promise<EventRow[]> {
  const db = await openProbeDb();
  return db.getAllAsync<EventRow>('SELECT event_id AS id, start, end, title FROM probe_snapshot');
}
