// 予定の識別子が、時刻を動かした後も同じかを調べるための比較。
// 繰り返す予定は、同じ識別子で開始の時刻だけが違う行が複数返るので、識別子ごとに束ねて比べる。

export type EventRow = {
  id: string;
  start: string;
  end: string;
  title: string;
};

export type CompareResult = {
  /** 識別子も時刻も同じ */
  unchanged: string[];
  /** 識別子は同じで、時刻が変わった（＝識別子は保たれた） */
  moved: { id: string; title: string; before: string[]; after: string[] }[];
  /** 控えにあって、今は無い識別子 */
  gone: { id: string; title: string; before: string[] }[];
  /** 控えに無くて、今ある識別子 */
  added: { id: string; title: string; after: string[] }[];
};

function group(rows: EventRow[]): Map<string, { title: string; times: string[] }> {
  const map = new Map<string, { title: string; times: string[] }>();
  for (const r of rows) {
    const entry = map.get(r.id) ?? { title: r.title, times: [] };
    entry.times.push(`${r.start}〜${r.end}`);
    map.set(r.id, entry);
  }
  for (const entry of map.values()) entry.times.sort();
  return map;
}

export function compareSnapshots(before: EventRow[], after: EventRow[]): CompareResult {
  const b = group(before);
  const a = group(after);
  const result: CompareResult = { unchanged: [], moved: [], gone: [], added: [] };
  for (const [id, entry] of b) {
    const now = a.get(id);
    if (!now) {
      result.gone.push({ id, title: entry.title, before: entry.times });
    } else if (entry.times.join('|') === now.times.join('|')) {
      result.unchanged.push(id);
    } else {
      result.moved.push({ id, title: now.title, before: entry.times, after: now.times });
    }
  }
  for (const [id, entry] of a) {
    if (!b.has(id)) result.added.push({ id, title: entry.title, after: entry.times });
  }
  return result;
}

/** 保存の場所が iCloud・パソコンのバックアップに入るかを、パスから判定する。 */
export function backupVerdict(path: string): 'included' | 'excluded' | 'unknown' {
  const p = path.replace(/^file:\/\//, '');
  if (/\/Library\/Caches\//.test(p) || /\/tmp\//.test(p)) return 'excluded';
  if (/\/Documents\//.test(p) || /\/Library\//.test(p)) return 'included';
  return 'unknown';
}

/** その日の 0:00 から翌日の 0:00 まで（端末の時刻で）。 */
export function dayRange(base: Date, offsetDays: number): { start: Date; end: Date } {
  const start = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays, 0, 0, 0, 0);
  const end = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays + 1, 0, 0, 0, 0);
  return { start, end };
}
