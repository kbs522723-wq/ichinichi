// 確認用の画面だけが使う保存。場所は expo-sqlite の標準の場所（設計書「保存の場所」）。
import * as SQLite from 'expo-sqlite';

import type { EventRow } from './compare';
import type { Expectation, Status } from './judge';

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
        CREATE TABLE IF NOT EXISTS probe_result (
          point TEXT PRIMARY KEY,
          status TEXT NOT NULL,
          detail TEXT NOT NULL,
          at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS probe_expect (
          identifier TEXT PRIMARY KEY,
          should_arrive INTEGER NOT NULL,
          due_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS probe_seen (
          identifier TEXT PRIMARY KEY,
          how TEXT NOT NULL,
          at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS probe_fg_answer (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          answer TEXT NOT NULL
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

// ---- 判定の結果（まとめに出す） ----
export type ResultRow = { point: string; status: Status; detail: string; at: string };

export async function saveResult(point: string, status: Status, detail: string): Promise<void> {
  const db = await openProbeDb();
  await db.runAsync(
    'INSERT OR REPLACE INTO probe_result (point, status, detail, at) VALUES (?, ?, ?, ?)',
    point,
    status,
    detail,
    new Date().toISOString()
  );
}

export async function readResults(): Promise<ResultRow[]> {
  const db = await openProbeDb();
  return db.getAllAsync<ResultRow>('SELECT point, status, detail, at FROM probe_result');
}

export async function clearResults(): Promise<void> {
  const db = await openProbeDb();
  await db.runAsync('DELETE FROM probe_result');
}

// ---- 5点目：届くはず・届かないはずの控えと、届いた記録 ----
export async function saveExpectations(list: Expectation[]): Promise<void> {
  const db = await openProbeDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM probe_expect');
    for (const x of list) {
      await db.runAsync(
        'INSERT INTO probe_expect (identifier, should_arrive, due_at) VALUES (?, ?, ?)',
        x.identifier,
        x.shouldArrive ? 1 : 0,
        x.dueAt
      );
    }
  });
}

export async function readExpectations(): Promise<Expectation[]> {
  const db = await openProbeDb();
  const rows = await db.getAllAsync<{ identifier: string; should_arrive: number; due_at: number }>(
    'SELECT identifier, should_arrive, due_at FROM probe_expect'
  );
  return rows.map((r) => ({ identifier: r.identifier, shouldArrive: r.should_arrive === 1, dueAt: r.due_at }));
}

export async function markSeen(identifier: string, how: string): Promise<void> {
  const db = await openProbeDb();
  await db.runAsync(
    'INSERT OR IGNORE INTO probe_seen (identifier, how, at) VALUES (?, ?, ?)',
    identifier,
    how,
    new Date().toISOString()
  );
}

export async function readSeen(): Promise<Set<string>> {
  return new Set((await readSeenHow()).keys());
}

// 最初に見えた形（received＝開いている間に受けた／presented＝通知センターにあった／tapped）。
// INSERT OR IGNORE なので、最初の形が残る。
export async function readSeenHow(): Promise<Map<string, string>> {
  const db = await openProbeDb();
  const rows = await db.getAllAsync<{ identifier: string; how: string }>('SELECT identifier, how FROM probe_seen');
  return new Map(rows.map((r) => [r.identifier, r.how]));
}

// 7点目の答え。アプリを開き直しても続きから答えられるように残す。
export async function addFgAnswer(answer: object): Promise<void> {
  const db = await openProbeDb();
  await db.runAsync('INSERT INTO probe_fg_answer (answer) VALUES (?)', JSON.stringify(answer));
}

export async function readFgAnswers<T>(): Promise<T[]> {
  const db = await openProbeDb();
  const rows = await db.getAllAsync<{ answer: string }>('SELECT answer FROM probe_fg_answer ORDER BY id');
  return rows.map((r) => JSON.parse(r.answer) as T);
}

export async function clearFgAnswers(): Promise<void> {
  const db = await openProbeDb();
  await db.runAsync('DELETE FROM probe_fg_answer');
}

export async function clearSeen(): Promise<void> {
  const db = await openProbeDb();
  await db.runAsync('DELETE FROM probe_seen');
}
