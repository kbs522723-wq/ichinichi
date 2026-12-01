import { backupVerdict, compareSnapshots, dayRange } from '../compare';

const row = (id: string, start: string, end: string, title = id) => ({ id, start, end, title });

describe('compareSnapshots', () => {
  it('時刻だけ動いた予定は moved に入る', () => {
    const before = [row('a', '09:00', '10:00'), row('b', '11:00', '12:00')];
    const after = [row('a', '13:00', '14:00'), row('b', '11:00', '12:00')];
    const r = compareSnapshots(before, after);
    expect(r.unchanged).toEqual(['b']);
    expect(r.moved.map((m) => m.id)).toEqual(['a']);
    expect(r.gone).toEqual([]);
    expect(r.added).toEqual([]);
  });

  it('識別子が変わると gone と added に分かれる', () => {
    const r = compareSnapshots([row('a', '09:00', '10:00')], [row('z', '13:00', '14:00')]);
    expect(r.gone.map((g) => g.id)).toEqual(['a']);
    expect(r.added.map((g) => g.id)).toEqual(['z']);
  });

  it('繰り返す予定は識別子ごとに束ねて比べる', () => {
    const before = [row('r', 'd1 09:00', 'd1 10:00'), row('r', 'd2 09:00', 'd2 10:00')];
    const after = [row('r', 'd1 09:00', 'd1 10:00'), row('r', 'd2 15:00', 'd2 16:00')];
    const r = compareSnapshots(before, after);
    expect(r.moved).toHaveLength(1);
    expect(r.moved[0].after).toEqual(['d1 09:00〜d1 10:00', 'd2 15:00〜d2 16:00']);
  });
});

describe('backupVerdict', () => {
  it('Documents の下はバックアップに入る', () => {
    expect(backupVerdict('/var/mobile/Containers/Data/Application/X/Documents/SQLite/probe.db')).toBe('included');
  });
  it('Library/Caches の下は入らない', () => {
    expect(backupVerdict('file:///var/mobile/Containers/Data/Application/X/Library/Caches/probe.db')).toBe('excluded');
  });
  it('どちらでもなければ不明', () => {
    expect(backupVerdict('/somewhere/probe.db')).toBe('unknown');
  });
});

describe('dayRange', () => {
  it('0:00 から翌日の 0:00 まで。月をまたいでも崩れない', () => {
    const { start, end } = dayRange(new Date(2026, 11, 31, 15, 30), 0);
    expect([start.getFullYear(), start.getMonth(), start.getDate(), start.getHours()]).toEqual([2026, 11, 31, 0]);
    expect([end.getFullYear(), end.getMonth(), end.getDate(), end.getHours()]).toEqual([2027, 0, 1, 0]);
  });
});
