/**
 * @jest-environment node
 */
// 設計書「試験」：保存の試験には Windows で動く SQLite を使う。
// Node に内蔵の node:sqlite が Jest の中で動くことだけを、ここで確かめる。
// 次の区切りで、保存の入れ物（差し替えられる層）の試験の土台にする。
import { DatabaseSync } from 'node:sqlite';

describe('Windows の上の SQLite', () => {
  it('表を作り、書いて、読み戻せる', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE item (id INTEGER PRIMARY KEY, title TEXT NOT NULL)');
    db.prepare('INSERT INTO item (title) VALUES (?)').run('朝ごはん');
    const rows = db.prepare('SELECT id, title FROM item').all();
    expect(rows).toEqual([{ id: 1, title: '朝ごはん' }]);
    db.close();
  });

  it('データの版（user_version）を上げて読み戻せる', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA user_version = 3');
    const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
    expect(row.user_version).toBe(3);
    db.close();
  });
});
