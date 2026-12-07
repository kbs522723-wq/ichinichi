// 実機で確かめる8点の判定。画面から切り離し、Windows の上で試験できるようにしてある。
// どの判定も「通った・崩れた・要確認・待ち」と、その理由の文を返す。

import type { CompareResult } from './compare';

export type Status = 'pass' | 'fail' | 'check' | 'wait';

export type Verdict = { status: Status; detail: string };

export const STATUS_LABEL: Record<Status | 'none', string> = {
  pass: '通った',
  fail: '崩れた',
  check: '要確認',
  wait: '待ち',
  none: '未実施',
};

/** まとめに並べる項目。4点目は3通りの動かし方を別々に持つ。 */
export const POINTS: { key: string; title: string }[] = [
  { key: '1', title: '開発用のアプリが入り、つながる' },
  { key: '2', title: 'Google の予定と共有カレンダーが一覧に出る' },
  { key: '3', title: '読んだ予定の中身' },
  { key: '4-1', title: '識別子：同じ日の中で動かす' },
  { key: '4-2', title: '識別子：繰り返しの1回だけ動かす' },
  { key: '4-3', title: '識別子：Google の側で動かす' },
  { key: '5', title: '終了・再起動の後も通知が届く' },
  { key: '6', title: '識別子を指定して予約し直せる' },
  { key: '7', title: '開いている間の通知の出方と音' },
  { key: '8', title: '保存の場所がバックアップの対象' },
];

// ---- 1 ----
export function judgeEnvironment(hostUri: string | null | undefined): Verdict {
  return hostUri
    ? { status: 'pass', detail: `開発用サーバーにつながっている（${hostUri}）` }
    : { status: 'fail', detail: '開発用サーバーの番地が無い。手順6をやり直す' };
}

// ---- 2 ----
export type CalendarSourceInfo = { sourceName: string; sourceType: string };

/** Google のアカウントは iPhone の中では CalDAV の元として出る。iCloud も CalDAV なので名前で分ける。 */
export function looksLikeGoogle(c: CalendarSourceInfo): boolean {
  const name = c.sourceName.toLowerCase();
  if (/google|gmail/.test(name)) return true;
  return c.sourceType.toLowerCase() === 'caldav' && !/icloud/.test(name) && name.includes('@');
}

/** sharedSeen は「家族と共有しているカレンダーも並んでいるか」への利用者の答え。答える前は null。 */
export function judgeCalendars(list: CalendarSourceInfo[], sharedSeen: boolean | null): Verdict {
  if (list.length === 0) return { status: 'fail', detail: 'カレンダーが1件も読めない' };
  const google = list.filter(looksLikeGoogle).length;
  const base = `カレンダー ${list.length}件、うち Google と見られるもの ${google}件`;
  if (google === 0) {
    return { status: 'fail', detail: `${base}。「設定」→「カレンダー」→「カレンダーアカウント」で Google を足したか見る` };
  }
  if (sharedSeen === null) return { status: 'check', detail: `${base}。共有のカレンダーが並んでいるかを答える` };
  return sharedSeen
    ? { status: 'pass', detail: `${base}。共有のカレンダーも並んでいる` }
    : { status: 'fail', detail: `${base}。共有のカレンダーが並ばない（要件 B8 の手順を直す）` };
}

// ---- 3 ----
export type EventShape = 'allDay1' | 'allDay2' | 'overnight' | 'timed';

export const SHAPE_LABEL: Record<EventShape, string> = {
  allDay1: '1日の終日の予定',
  allDay2: '2日にわたる終日の予定',
  overnight: '0時をまたぐ予定',
  timed: 'ふつうの予定',
};

export type EventLite = { id: string; allDay: boolean; start: Date; end: Date };

const DAY_MS = 24 * 60 * 60 * 1000;

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function isMidnight(d: Date): boolean {
  return d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
}

export function shapeOf(e: EventLite): EventShape {
  const span = e.end.getTime() - e.start.getTime();
  if (e.allDay) return span > DAY_MS + 60 * 1000 ? 'allDay2' : 'allDay1';
  const endsNextDay = !sameDay(e.start, e.end) && !(isMidnight(e.end) && span <= DAY_MS);
  return endsNextDay ? 'overnight' : 'timed';
}

/** 終日の予定の終わりが、どの形で返ってくるか。 */
export function allDayEndForm(e: EventLite): string {
  if (isMidnight(e.end)) return '終わりの日の次の日の 0:00';
  if (e.end.getHours() === 23 && e.end.getMinutes() === 59) return '終わりの日の 23:59';
  return `その他（${e.end.getHours()}:${String(e.end.getMinutes()).padStart(2, '0')}）`;
}

export type ShapeFinding = { shape: EventShape; id: string; inNextDay: boolean; endForm: string | null };

/** 今日の予定を形で分け、次の日の読み取りにも同じ識別子が出るかを見る。 */
export function findShapes(today: EventLite[], nextDay: EventLite[]): ShapeFinding[] {
  const nextIds = new Set(nextDay.map((e) => e.id));
  const found: ShapeFinding[] = [];
  for (const e of today) {
    const shape = shapeOf(e);
    if (found.some((f) => f.shape === shape)) continue;
    found.push({ shape, id: e.id, inNextDay: nextIds.has(e.id), endForm: e.allDay ? allDayEndForm(e) : null });
  }
  return found;
}

export function judgeShapes(found: ShapeFinding[]): Verdict {
  const all: EventShape[] = ['allDay1', 'allDay2', 'overnight', 'timed'];
  const missing = all.filter((s) => !found.some((f) => f.shape === s));
  const lines = found.map(
    (f) =>
      `${SHAPE_LABEL[f.shape]}：次の日にも出る=${f.inNextDay ? 'はい' : 'いいえ'}${f.endForm ? `／終わり=${f.endForm}` : ''}`
  );
  if (missing.length > 0) {
    return {
      status: 'check',
      detail: [`今日の予定に見つからない形：${missing.map((s) => SHAPE_LABEL[s]).join('、')}。手順の4つを入れて、もう一度`, ...lines].join('\n'),
    };
  }
  return { status: 'pass', detail: ['4つの形がそろい、出方を記録した', ...lines].join('\n') };
}

// ---- 4 ----
export function judgeIdentity(r: CompareResult): Verdict {
  const counts = `変わらない ${r.unchanged.length}／時刻だけ変わった ${r.moved.length}／消えた ${r.gone.length}／増えた ${r.added.length}`;
  if (r.gone.length > 0) {
    return { status: 'fail', detail: `識別子が変わった予定がある（${counts}）。「予定が見つかりません」の案内を直す` };
  }
  if (r.moved.length === 0) {
    return { status: 'check', detail: `時刻が変わった予定が見つからない（${counts}）。動かしてから比べたか、同期を待ったかを見る` };
  }
  return { status: 'pass', detail: `識別子は同じまま時刻が変わった（${counts}）` };
}

// ---- 5 ----
export type Expectation = { identifier: string; shouldArrive: boolean; dueAt: number };

/** 予約した時刻から、届いたと見なすまでの猶予。 */
export const ARRIVAL_GRACE_MS = 60 * 1000;

/**
 * 届いたかどうかは、通知センターに残っているもの・開いている間に受けたもの・タップしたものの和で見る。
 * 通知センターから消すと「届かなかった」に見えるので、画面の説明で消さないように頼む。
 */
// receivedWhileOpen：アプリを開いている間に受けた通知。終了・再起動の後に届いたことの証拠にならない
// （2026-12-07 の実機で、時刻前に開いたまま待ち、開いている間に受けた例があった）。
export function judgeArrivals(
  expectations: Expectation[],
  seen: Set<string>,
  pending: Set<string>,
  now: number,
  receivedWhileOpen: Set<string> = new Set()
): Verdict {
  if (expectations.length === 0) return { status: 'check', detail: 'まだ仕掛けていない' };
  const lines: string[] = [];
  let waiting = false;
  let bad = false;
  let invalid = false;
  for (const x of expectations) {
    const label = x.shouldArrive ? '届くはず' : '届かないはず';
    if (now < x.dueAt + ARRIVAL_GRACE_MS && !seen.has(x.identifier)) {
      waiting = true;
      lines.push(`${x.identifier}（${label}）：まだ時刻前（${clock(x.dueAt + ARRIVAL_GRACE_MS)} を過ぎてから開く）`);
      continue;
    }
    const arrived = seen.has(x.identifier);
    const ok = arrived === x.shouldArrive;
    if (!ok) bad = true;
    const open = arrived && receivedWhileOpen.has(x.identifier);
    if (open && x.shouldArrive) invalid = true;
    const stuck = x.shouldArrive && !arrived && pending.has(x.identifier) ? '（予約が残ったまま）' : '';
    lines.push(`${x.identifier}（${label}）：${arrived ? '届いた' : '届いていない'}${open ? '（アプリを開いている間）' : ''}${stuck}`);
  }
  if (bad) return { status: 'fail', detail: [...lines, '届く条件を画面の説明に書く'].join('\n') };
  if (invalid)
    return {
      status: 'check',
      detail: [...lines, 'アプリを開いている間に受けたので、終了・再起動の確かめにならない。仕掛け直し、時刻を過ぎるまで開かない'].join('\n'),
    };
  if (waiting) return { status: 'wait', detail: lines.join('\n') };
  return { status: 'pass', detail: lines.join('\n') };
}

const clock = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
};

// ---- 6 ----
// iOS の expo-notifications は DATE の予約を「何秒後」の形（UNTimeIntervalNotificationTrigger）で登録し、
// 一覧には時刻ではなく予約したときの秒数（seconds）だけを返す（2026-12-07 に実機で判明）。
// そのため、時刻（at）か秒数（seconds）のどちらかで、後の予約に置き換わったかを見る。
export type ScheduledLite = { identifier: string; at: number | null; seconds?: number | null };

export function judgeFixedId(
  fixedId: string,
  returnedIds: string[],
  second: { at: number; seconds: number },
  scheduled: ScheduledLite[]
): Verdict {
  const same = returnedIds.every((id) => id === fixedId);
  const hits = scheduled.filter((s) => s.identifier === fixedId);
  const only = hits.length === 1 ? hits[0] : null;
  const known = only != null && (only.at != null || only.seconds != null);
  const later =
    only != null &&
    ((only.at != null && Math.abs(only.at - second.at) < 2000) ||
      (only.seconds != null && Math.abs(only.seconds - second.seconds) < 2));
  const how = only?.at != null ? '時刻' : only?.seconds != null ? `秒数 ${Math.round(only.seconds)}` : '不明';
  const detail = `返った識別子が指定どおり=${same}／一覧の ${fixedId}=${hits.length}件／後の予約に置き換わった=${known ? later : '読めない'}（${how}で比較）`;
  if (same && later) return { status: 'pass', detail };
  if (same && hits.length === 1 && !known) return { status: 'check', detail: `${detail}。一覧から予約の時刻が読めない` };
  return { status: 'fail', detail: `${detail}。合わせる手順を「全部取り消して入れ直す」にする` };
}

// ---- 7 ----
export type ForegroundCase = { banner: boolean; sound: boolean; silentSwitch: boolean };
export type ForegroundAnswer = ForegroundCase & { sawBanner: boolean; heardSound: boolean };

export const FOREGROUND_CASES: ForegroundCase[] = [
  { banner: true, sound: true, silentSwitch: false },
  { banner: true, sound: false, silentSwitch: false },
  { banner: false, sound: true, silentSwitch: false },
  { banner: false, sound: false, silentSwitch: false },
  { banner: true, sound: true, silentSwitch: true },
];

export function caseLabel(c: ForegroundCase): string {
  return `帯=${c.banner ? '出す' : '出さない'}・音=${c.sound ? '鳴らす' : '鳴らさない'}・消音スイッチ=${c.silentSwitch ? '入' : '切'}`;
}

export function judgeForeground(answers: ForegroundAnswer[]): Verdict {
  if (answers.length < FOREGROUND_CASES.length) {
    return { status: 'wait', detail: `${answers.length}／${FOREGROUND_CASES.length}通りを記録した` };
  }
  const lines = answers.map(
    (a) => `${caseLabel(a)} → 帯${a.sawBanner ? 'が出た' : 'は出ない'}・音${a.heardSound ? 'が鳴った' : 'は鳴らない'}`
  );
  // 設定どおりに出なかった組み合わせは、画面の中で終了を知らせる表示を足す理由になる。
  const off = answers.filter((a) => a.sawBanner !== a.banner || (!a.silentSwitch && a.heardSound !== a.sound));
  if (off.length > 0) {
    return { status: 'check', detail: [...lines, `設定と違う出方が ${off.length}通り。画面の中で終了を知らせる表示を足すか決める`].join('\n') };
  }
  return { status: 'pass', detail: lines.join('\n') };
}

// ---- 8 ----
export function judgeBackup(verdict: 'included' | 'excluded' | 'unknown', path: string, readBack: boolean): Verdict {
  if (!readBack) return { status: 'fail', detail: `書いた記録を読み戻せない（${path}）` };
  if (verdict === 'included') return { status: 'pass', detail: `バックアップに入る場所（${path}）` };
  if (verdict === 'excluded') return { status: 'fail', detail: `バックアップに入らない場所（${path}）。保存の場所を直す` };
  return { status: 'check', detail: `場所を判定できない（${path}）` };
}
