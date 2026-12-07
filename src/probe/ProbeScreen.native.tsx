// 実機で確かめる8点（設計書「先に実機で確かめること」）を1画面で調べるための画面。
// 本編の画面ではない。「土台と時系列」の区切りに入るときに置き換える。
import DateTimePicker from '@react-native-community/datetimepicker';
import * as Calendar from 'expo-calendar';
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import * as SQLite from 'expo-sqlite';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { backupVerdict, compareSnapshots, dayRange, type EventRow } from '@/probe/compare';
import {
  addFgAnswer,
  appendLog,
  clearFgAnswers,
  clearLog,
  clearResults,
  clearSeen,
  readFgAnswers,
  readSeenHow,
  markSeen,
  openProbeDb,
  PROBE_DB_NAME,
  readExpectations,
  readLog,
  readResults,
  readSnapshot,
  saveExpectations,
  saveResult,
  saveSnapshot,
  type LogLine,
  type ResultRow,
} from '@/probe/db';
import {
  caseLabel,
  findShapes,
  FOREGROUND_CASES,
  judgeArrivals,
  judgeBackup,
  judgeCalendars,
  judgeEnvironment,
  judgeFixedId,
  judgeForeground,
  judgeIdentity,
  judgeShapes,
  looksLikeGoogle,
  POINTS,
  STATUS_LABEL,
  type CalendarSourceInfo,
  type EventLite,
  type ForegroundAnswer,
  type Status,
  type Verdict,
} from '@/probe/judge';

// 開いている間に通知が来たときの出し方。画面のスイッチで切り替える。
const foreground = { banner: true, sound: true };

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: foreground.banner,
    shouldShowList: true,
    shouldPlaySound: foreground.sound,
    shouldSetBadge: false,
  }),
});

const FIXED_ID = 'probe-fixed';
const SNAPSHOT_DAYS_BEFORE = 1;
const SNAPSHOT_DAYS_AFTER = 14;

type EventView = {
  id: string;
  calendarTitle: string;
  title: string;
  allDay: boolean;
  startRaw: string;
  endRaw: string;
  startLocal: string;
  endLocal: string;
  timeZone: string;
  recurring: boolean;
  isDetached: boolean | undefined;
  originalStart: string;
};

type Scheduled = { identifier: string; title: string; when: string; at: number | null; seconds: number | null };

const TRIAL_KEEP = 'probe-trial-keep';
const TRIAL_CANCEL = 'probe-trial-cancel';
const TRIAL_MINUTES = 5;

const pad = (n: number) => String(n).padStart(2, '0');

function localStamp(d: Date): string {
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function raw(value: string | Date | undefined | null): string {
  if (value == null) return '';
  return typeof value === 'string' ? value : value.toISOString();
}

function toLocal(value: string | Date): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '(日付として読めない)' : localStamp(d);
}

function sourcesOf(list: Calendar.ExpoCalendar[]): CalendarSourceInfo[] {
  return list.map((c) => ({ sourceName: c.source?.name ?? '', sourceType: String(c.source?.type ?? '') }));
}

function errorText(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

export default function ProbeScreen() {
  const [log, setLog] = useState<LogLine[]>([]);
  const [busy, setBusy] = useState(false);

  const [calendars, setCalendars] = useState<Calendar.ExpoCalendar[]>([]);
  const [calendarStatus, setCalendarStatus] = useState('まだ調べていない');
  const [dayOffset, setDayOffset] = useState(0);
  const [events, setEvents] = useState<EventView[] | null>(null);
  const [includeTitles, setIncludeTitles] = useState(false);
  const [compareText, setCompareText] = useState('');

  const [notifStatus, setNotifStatus] = useState('まだ調べていない');
  const [scheduled, setScheduled] = useState<Scheduled[] | null>(null);
  const [banner, setBanner] = useState(true);
  const [sound, setSound] = useState(true);

  const [storageText, setStorageText] = useState('');
  const [pickerTime, setPickerTime] = useState(new Date(2026, 0, 1, 7, 30));

  const [results, setResults] = useState<ResultRow[]>([]);
  const [calendarInfo, setCalendarInfo] = useState<CalendarSourceInfo[] | null>(null);
  const [round, setRound] = useState<1 | 2 | 3>(1);
  const [fgAnswers, setFgAnswers] = useState<ForegroundAnswer[]>([]);
  const [fgWaiting, setFgWaiting] = useState(false);

  const say = useCallback(async (line: string) => {
    try {
      await appendLog(line);
      setLog(await readLog());
    } catch (e) {
      setLog((prev) => [...prev, { id: Date.now(), at: new Date().toISOString(), line: `${line}（記録の保存に失敗: ${errorText(e)}）` }]);
    }
  }, []);

  const judge = useCallback(
    async (point: string, v: Verdict) => {
      await saveResult(point, v.status, v.detail);
      setResults(await readResults());
      await say(`【判定 ${point}：${STATUS_LABEL[v.status]}】${v.detail}`);
    },
    [say]
  );

  const run = useCallback(
    async (label: string, task: () => Promise<void>) => {
      setBusy(true);
      try {
        await task();
      } catch (e) {
        await say(`【失敗】${label}: ${errorText(e)}`);
      } finally {
        setBusy(false);
      }
    },
    [say]
  );

  const title = useCallback((t: string) => (includeTitles ? t : `（題名 ${t.length}文字）`), [includeTitles]);

  // 起動のたびに1行残す。強制終了・再起動の確認で、いつ開き直したかが分かる。
  useEffect(() => {
    void (async () => {
      await say('起動した');
      setResults(await readResults());
      setFgAnswers(await readFgAnswers<ForegroundAnswer>());
      try {
        await checkTrial();
      } catch (e) {
        await say(`【失敗】5点目の判定: ${errorText(e)}`);
      }
    })();
    const received = Notifications.addNotificationReceivedListener((n) => {
      void markSeen(n.request.identifier, 'received');
      void say(`開いている間に通知が届いた: ${n.request.identifier}「${n.request.content.title ?? ''}」`);
    });
    const responded = Notifications.addNotificationResponseReceivedListener((r) => {
      void markSeen(r.notification.request.identifier, 'tapped');
      void say(`通知をタップして開いた: ${r.notification.request.identifier}`);
    });
    return () => {
      received.remove();
      responded.remove();
    };
  }, [say]);

  // ---- 2. カレンダーの一覧 ----
  const loadCalendars = () =>
    run('カレンダーの一覧', async () => {
      const perm = await Calendar.requestCalendarPermissions();
      setCalendarStatus(`許可: ${perm.status}（granted=${perm.granted}）`);
      if (!perm.granted) {
        await say(`2. カレンダーの許可が出ていない: ${perm.status}`);
        return;
      }
      const list = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
      setCalendars(list);
      const info = sourcesOf(list);
      setCalendarInfo(info);
      await judge('2', judgeCalendars(info, null));
      const lines = list.map(
        (c) => `　${includeTitles ? c.title : `（名前 ${c.title.length}文字）`}｜元: ${c.source?.name ?? '?'}（${c.source?.type ?? '?'}）｜種類: ${c.type ?? '?'}｜書き込み可: ${c.allowsModifications}`
      );
      await say(`2. カレンダー ${list.length}件\n${lines.join('\n')}`);
    });

  // ---- 3. 予定の中身 ----
  const readEvents = async (start: Date, end: Date): Promise<EventView[]> => {
    const perm = await Calendar.getCalendarPermissions();
    if (!perm.granted) throw new Error('カレンダーの許可が出ていない。先に「カレンダーを読む」を押す');
    const list = calendars.length > 0 ? calendars : await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
    if (calendars.length === 0) setCalendars(list);
    const names = new Map(list.map((c) => [c.id, c.title]));
    const found = await Calendar.listEvents(list, start, end);
    return found
      .map((e) => ({
        id: e.id,
        calendarTitle: names.get(e.calendarId) ?? e.calendarId,
        title: e.title,
        allDay: e.allDay,
        startRaw: raw(e.startDate),
        endRaw: raw(e.endDate),
        startLocal: toLocal(e.startDate),
        endLocal: toLocal(e.endDate),
        timeZone: e.timeZone ?? '',
        recurring: e.recurrenceRule != null,
        isDetached: e.isDetached,
        originalStart: raw(e.originalStartDate),
      }))
      .sort((a, b) => a.startRaw.localeCompare(b.startRaw));
  };

  const loadEvents = (offset: number) =>
    run('予定の読み取り', async () => {
      setDayOffset(offset);
      const { start, end } = dayRange(new Date(), offset);
      const list = await readEvents(start, end);
      setEvents(list);
      const lines = list.map(
        (e) =>
          `　${title(e.title)}｜終日: ${e.allDay}｜${e.startLocal} 〜 ${e.endLocal}｜生の値: ${e.startRaw} 〜 ${e.endRaw}｜時間帯: ${e.timeZone || 'なし'}｜繰り返し: ${e.recurring}｜1回だけ変更: ${e.isDetached ?? '?'}｜識別子: ${e.id}`
      );
      await say(`3. 範囲 ${localStamp(start)} 〜 ${localStamp(end)} に ${list.length}件\n${lines.join('\n')}`);
    });

  // ---- 4. 識別子が変わらないか ----
  const snapshotRange = () => {
    const now = new Date();
    return {
      start: dayRange(now, -SNAPSHOT_DAYS_BEFORE).start,
      end: dayRange(now, SNAPSHOT_DAYS_AFTER).end,
    };
  };

  const toRows = (list: EventView[]): EventRow[] =>
    list.map((e) => ({ id: e.id, start: e.startLocal, end: e.endLocal, title: e.title }));

  const takeSnapshot = () =>
    run('識別子の控え', async () => {
      const { start, end } = snapshotRange();
      const rows = toRows(await readEvents(start, end));
      await saveSnapshot(rows);
      setCompareText(`控えた: ${rows.length}行（昨日から${SNAPSHOT_DAYS_AFTER}日先まで）`);
      await say(`4. 識別子を控えた: ${rows.length}行`);
    });

  const compareSnapshot = () =>
    run('識別子の比較', async () => {
      const before = await readSnapshot();
      if (before.length === 0) {
        setCompareText('控えが無い。先に「今の予定を控える」を押す');
        return;
      }
      const { start, end } = snapshotRange();
      const after = toRows(await readEvents(start, end));
      const r = compareSnapshots(before, after);
      const lines = [
        `変わらない: ${r.unchanged.length}件`,
        `識別子は同じで時刻が変わった: ${r.moved.length}件`,
        ...r.moved.map((m) => `　${title(m.title)}｜前: ${m.before.join('、')}｜後: ${m.after.join('、')}｜${m.id}`),
        `控えにあって今は無い識別子: ${r.gone.length}件`,
        ...r.gone.map((g) => `　${title(g.title)}｜前: ${g.before.join('、')}｜${g.id}`),
        `控えに無くて今ある識別子: ${r.added.length}件`,
        ...r.added.map((a) => `　${title(a.title)}｜後: ${a.after.join('、')}｜${a.id}`),
      ];
      setCompareText(lines.join('\n'));
      await say(`4. 控えとの比較（${round}回目）\n${lines.join('\n')}`);
      await judge(`4-${round}`, judgeIdentity(r));
    });

  // ---- 5〜7. 通知 ----
  const refreshScheduled = async (): Promise<Scheduled[]> => {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    const list = all.map((n) => {
      const trigger = n.trigger as { type?: string; date?: number | string; value?: number; seconds?: number } | null;
      const at = trigger?.date ?? trigger?.value;
      const ms = at != null ? new Date(at).getTime() : NaN;
      // iOS は DATE の予約を「何秒後」で登録し、秒数だけを返す（judge.ts の judgeFixedId を参照）
      const seconds = typeof trigger?.seconds === 'number' ? trigger.seconds : null;
      return {
        identifier: n.identifier,
        title: n.content.title ?? '',
        when:
          at != null
            ? localStamp(new Date(at))
            : seconds != null
              ? `予約したときから ${Math.round(seconds)} 秒後`
              : JSON.stringify(n.trigger),
        at: Number.isNaN(ms) ? null : ms,
        seconds,
      };
    });
    setScheduled(list);
    return list;
  };

  const askNotifications = () =>
    run('通知の許可', async () => {
      const perm = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      });
      const text = `許可: ${perm.status}（iOSの状態=${perm.ios?.status ?? '?'}、音=${perm.ios?.allowsSound ?? '?'}、表示=${perm.ios?.allowsAlert ?? '?'}）`;
      setNotifStatus(text);
      await say(`通知の${text}`);
    });

  const schedule = (seconds: number, identifier?: string) =>
    run('通知の予約', async () => {
      const date = new Date(Date.now() + seconds * 1000);
      const id = await Notifications.scheduleNotificationAsync({
        identifier,
        content: {
          title: `確認用の通知（${localStamp(date)}）`,
          body: identifier ? `指定した識別子: ${identifier}` : '識別子はおまかせ',
          sound: true,
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
      });
      const list = await refreshScheduled();
      await say(
        `通知を予約: ${localStamp(date)}｜指定した識別子: ${identifier ?? 'なし'}｜返った識別子: ${id}｜一致: ${identifier ? id === identifier : '—'}｜予約の数: ${list.length}`
      );
    });

  const scheduleTwoCancelOne = () =>
    run('2つ予約して片方を取り消す', async () => {
      const date = new Date(Date.now() + 120 * 1000);
      const make = (identifier: string, label: string) =>
        Notifications.scheduleNotificationAsync({
          identifier,
          content: { title: `確認用：${label}（${localStamp(date)}）`, body: identifier, sound: true },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
        });
      await make('probe-keep', '届くはず');
      await make('probe-cancel', '届かないはず');
      await Notifications.cancelScheduledNotificationAsync('probe-cancel');
      const list = await refreshScheduled();
      await say(
        `5. ${localStamp(date)} に2つ予約し、「届かないはず」をすぐ取り消した。残っている予約: ${list.map((s) => s.identifier).join('、') || 'なし'}`
      );
    });

  const listScheduled = () =>
    run('予約の一覧', async () => {
      const list = await refreshScheduled();
      await say(`6. 予約の一覧 ${list.length}件\n${list.map((s) => `　${s.when}｜${s.identifier}`).join('\n')}`);
    });

  const cancelOne = (identifier: string) =>
    run('通知の取り消し', async () => {
      await Notifications.cancelScheduledNotificationAsync(identifier);
      const list = await refreshScheduled();
      await say(`通知を取り消した: ${identifier}｜残り ${list.length}件`);
    });

  const cancelAll = () =>
    run('通知をすべて取り消す', async () => {
      await Notifications.cancelAllScheduledNotificationsAsync();
      const list = await refreshScheduled();
      await say(`通知をすべて取り消した｜残り ${list.length}件`);
    });

  // ---- 8. 保存の場所 ----
  const checkStorage = () => run('保存の場所', () => checkStorageInner());

  async function checkStorageInner() {
    {
      const db = await openProbeDb();
      const version = await db.getFirstAsync<{ v: string }>('SELECT sqlite_version() AS v');
      const count = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM probe_log');
      const path = db.databasePath;
      const uri = path.startsWith('file://') ? path : `file://${path}`;
      const exists = new File(uri).exists;
      const verdict = backupVerdict(path);
      const verdictText =
        verdict === 'included'
          ? 'バックアップに入る場所'
          : verdict === 'excluded'
            ? 'バックアップに入らない場所（設計を直す）'
            : '判定できない（パスを見て判断する）';
      const lines = [
        `ファイル名: ${PROBE_DB_NAME}`,
        `保存の場所: ${path}`,
        `標準の場所: ${String(SQLite.defaultDatabaseDirectory)}`,
        `書類の場所（Documents）: ${Paths.document.uri}`,
        `一時の場所（Caches）: ${Paths.cache.uri}`,
        `ファイルがある: ${exists}`,
        `判定: ${verdictText}`,
        `SQLite の版: ${version?.v ?? '?'}｜記録の行数: ${count?.n ?? '?'}（書いて読み戻せている）`,
      ];
      setStorageText(lines.join('\n'));
      await say(`8. 保存の場所\n${lines.map((l) => `　${l}`).join('\n')}`);
      await judge('8', judgeBackup(verdict, path, exists && (count?.n ?? 0) > 0));
    }
  }

  // 日の画面の保存（ichinichi.db）の中身を、題名やメモの文を出さずに記録する（2026-12-07、移行の確認用）。
  const inspectDayDb = () =>
    run('日の画面の保存を見る', async () => {
      const db = await SQLite.openDatabaseAsync('ichinichi.db', { useNewConnection: true });
      try {
        const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version;
        const journal = (await db.getFirstAsync<{ journal_mode: string }>('PRAGMA journal_mode'))?.journal_mode;
        const tables = await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
        const counts: string[] = [];
        for (const t of tables) {
          const c = await db.getFirstAsync<{ n: number }>(`SELECT count(*) AS n FROM "${t.name}"`);
          counts.push(`${t.name}=${c?.n ?? '?'}`);
        }
        const lines = [`版=${version}｜journal=${journal}｜${counts.join('、')}`];
        if (tables.some((t) => t.name === 'day_records')) {
          const rows = await db.getAllAsync<{ id: string; payload: string }>('SELECT id, payload FROM day_records ORDER BY id');
          for (const r of rows) {
            const p = JSON.parse(r.payload) as { change?: Record<string, unknown>; completedAt?: number; skipped?: boolean };
            const change = p.change ?? {};
            const note = typeof change.note === 'string' ? `メモ${change.note.length}文字` : 'メモなし';
            lines.push(`　${r.id}｜変更の項目: ${Object.keys(change).join('・') || 'なし'}｜${note}｜完了=${p.completedAt ? 'あり' : 'なし'}｜休み=${p.skipped ? 'あり' : 'なし'}`);
          }
        }
        // メモを食事の欄に書いた場合も見分けられるよう、メモのある食事だけ文字数を出す。
        if (tables.some((t) => t.name === 'meals')) {
          const rows = await db.getAllAsync<{ id: string; payload: string }>('SELECT id, payload FROM meals ORDER BY id');
          for (const r of rows) {
            const p = JSON.parse(r.payload) as { note?: unknown; prepCompletedAt?: number };
            const note = typeof p.note === 'string' && p.note.length > 0 ? `メモ${p.note.length}文字` : 'メモなし';
            lines.push(`　食事 ${r.id}｜${note}｜調理スタートの完了=${p.prepCompletedAt ? 'あり' : 'なし'}`);
          }
        }
        await say(`日の画面の保存\n${lines.join('\n')}`);
      } finally {
        await db.closeAsync();
      }
    });

  const shareLog = () =>
    run('記録の書き出し', async () => {
      const all = await readLog();
      const rows = await readResults();
      const summary = POINTS.map((p) => {
        const r = rows.find((x) => x.point === p.key);
        return `${p.key} ${p.title}：${STATUS_LABEL[r?.status ?? 'none']}${r ? `\n　${r.detail.replace(/\n/g, '\n　')}` : ''}`;
      }).join('\n');
      const text =
        `■ まとめ\n${summary}\n\n■ 記録\n` + all.map((l) => `[${localStamp(new Date(l.at))}] ${l.line}`).join('\n');
      await Share.share({ message: text });
    });

  const wipeLog = () =>
    run('記録を消す', async () => {
      await clearLog();
      setLog([]);
    });

  // ---- 自動の判定 ----
  const toLite = (list: EventView[]): EventLite[] =>
    list.map((e) => ({ id: e.id, allDay: e.allDay, start: new Date(e.startRaw), end: new Date(e.endRaw) }));

  const autoShapes = async () => {
    const today = dayRange(new Date(), 0);
    const next = dayRange(new Date(), 1);
    const a = await readEvents(today.start, today.end);
    const b = await readEvents(next.start, next.end);
    await judge('3', judgeShapes(findShapes(toLite(a), toLite(b))));
  };

  const autoFixedId = async () => {
    const first = new Date(Date.now() + 5 * 60 * 1000);
    const second = new Date(Date.now() + 6 * 60 * 1000);
    const make = (date: Date) =>
      Notifications.scheduleNotificationAsync({
        identifier: FIXED_ID,
        content: { title: '確認用（6点目、すぐ取り消す）', sound: false },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
      });
    const ids = [await make(first), await make(second)];
    const list = await refreshScheduled();
    await say(`6. 予約の一覧（置き換えの直後）\n${list.map((s) => `　${s.when}｜${s.identifier}`).join('\n')}`);
    await judge('6', judgeFixedId(FIXED_ID, ids, { at: second.getTime(), seconds: 6 * 60 }, list));
    await Notifications.cancelScheduledNotificationAsync(FIXED_ID);
    await refreshScheduled();
  };

  const runAuto = () =>
    run('自動で確かめる', async () => {
      await say('—— 自動で確かめる ——');
      await judge('1', judgeEnvironment(Constants.expoConfig?.hostUri));
      const perm = await Calendar.requestCalendarPermissions();
      if (perm.granted) {
        const list = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
        setCalendars(list);
        const info = sourcesOf(list);
        setCalendarInfo(info);
        // 共有のカレンダーへの答えが済んでいれば、それを引き継ぐ。
        const prev = results.find((r) => r.point === '2');
        const answered = prev?.status === 'pass' ? true : prev?.status === 'fail' && info.some(looksLikeGoogle) ? false : null;
        await judge('2', judgeCalendars(info, answered));
        await autoShapes();
        const { start, end } = snapshotRange();
        const rows = toRows(await readEvents(start, end));
        await saveSnapshot(rows);
        setCompareText(`控えた: ${rows.length}行。予定を動かしてから「控えと比べる」を押す`);
        await say(`4. 識別子を控えた: ${rows.length}行`);
      } else {
        await judge('2', { status: 'fail', detail: `カレンダーの許可が出ていない（${perm.status}）` });
      }
      const n = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      });
      setNotifStatus(`許可: ${n.status}`);
      if (n.granted) await autoFixedId();
      else await judge('6', { status: 'fail', detail: `通知の許可が出ていない（${n.status}）` });
      await checkStorageInner();
      await say('—— 自動で確かめた。残りは「あなたの番」 ——');
    });

  const answerShared = (yes: boolean) =>
    run('共有のカレンダー', async () => {
      if (!calendarInfo) throw new Error('先に「自動で確かめる」か「カレンダーを読む」を押す');
      await judge('2', judgeCalendars(calendarInfo, yes));
    });

  // 5点目：仕掛けておき、終了・再起動の後に開き直したら自動で判定する。
  async function checkTrial() {
    const expectations = await readExpectations();
    if (expectations.length === 0) return;
    const presented = await Notifications.getPresentedNotificationsAsync();
    for (const p of presented) await markSeen(p.request.identifier, 'presented');
    const last = await Notifications.getLastNotificationResponseAsync();
    if (last) await markSeen(last.notification.request.identifier, 'tapped');
    const how = await readSeenHow();
    const seen = new Set(how.keys());
    const whileOpen = new Set([...how].filter(([, h]) => h === 'received').map(([id]) => id));
    const pending = new Set((await Notifications.getAllScheduledNotificationsAsync()).map((x) => x.identifier));
    const v = judgeArrivals(expectations, seen, pending, Date.now(), whileOpen);
    await saveResult('5', v.status, v.detail);
    setResults(await readResults());
    await say(`【判定 5：${STATUS_LABEL[v.status]}】${v.detail}`);
  }

  const armTrial = () =>
    run('通知の試験を仕掛ける', async () => {
      const perm = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      });
      if (!perm.granted) throw new Error(`通知の許可が出ていない（${perm.status}）`);
      const due = Date.now() + TRIAL_MINUTES * 60 * 1000;
      const date = new Date(due);
      await Notifications.cancelScheduledNotificationAsync(TRIAL_KEEP);
      await Notifications.cancelScheduledNotificationAsync(TRIAL_CANCEL);
      await clearSeen();
      const make = (identifier: string, label: string) =>
        Notifications.scheduleNotificationAsync({
          identifier,
          content: { title: `確認用：${label}（${localStamp(date)}）`, body: '通知センターから消さずに置いておく', sound: true },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
        });
      await make(TRIAL_KEEP, '届くはず');
      await make(TRIAL_CANCEL, '届かないはず');
      await Notifications.cancelScheduledNotificationAsync(TRIAL_CANCEL);
      await saveExpectations([
        { identifier: TRIAL_KEEP, shouldArrive: true, dueAt: due },
        { identifier: TRIAL_CANCEL, shouldArrive: false, dueAt: due },
      ]);
      await refreshScheduled();
      await saveResult('5', 'wait', `${localStamp(date)} に届くはず。アプリを終了して電源を入れ直し、時刻を過ぎてから開く`);
      setResults(await readResults());
      await say(`5. 試験を仕掛けた: ${localStamp(date)} に「届くはず」だけが届けば通る`);
    });

  const recheckTrial = () => run('5点目の判定', () => checkTrial());

  // 7点目：組み合わせごとに通知を出し、見えたこと・聞こえたことを答えてもらう。
  const fgIndex = fgAnswers.length;
  const fgCase = FOREGROUND_CASES[fgIndex];

  const fireForeground = () =>
    run('開いている間の通知', async () => {
      if (!fgCase) return;
      foreground.banner = fgCase.banner;
      foreground.sound = fgCase.sound;
      setBanner(fgCase.banner);
      setSound(fgCase.sound);
      await Notifications.scheduleNotificationAsync({
        content: { title: `確認用：開いている間（${fgIndex + 1}通り目）`, sound: true },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 8 },
      });
      setFgWaiting(true);
      await say(`7. ${fgIndex + 1}通り目を8秒後に出す（${caseLabel(fgCase)}）`);
    });

  const answerForeground = (sawBanner: boolean, heardSound: boolean) =>
    run('開いている間の答え', async () => {
      if (!fgCase) return;
      const answer = { ...fgCase, sawBanner, heardSound };
      await addFgAnswer(answer);
      const next = [...fgAnswers, answer];
      setFgAnswers(next);
      setFgWaiting(false);
      await judge('7', judgeForeground(next));
    });

  const resetAll = () =>
    run('判定を消す', async () => {
      await clearResults();
      await clearFgAnswers();
      setResults([]);
      setFgAnswers([]);
      setFgWaiting(false);
      await say('判定をすべて消した');
    });

  const resultOf = (key: string) => results.find((r) => r.point === key);

  const env = [
    `アプリの種類: ${Constants.executionEnvironment}`,
    `iOS: ${Platform.OS} ${String(Platform.Version)}`,
    `端末: ${Constants.deviceName ?? '?'}`,
    `Expo SDK: ${Constants.expoConfig?.sdkVersion ?? '?'}`,
    `開発用サーバー: ${Constants.expoConfig?.hostUri ?? 'つないでいない'}`,
  ].join('\n');

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.h1}>実機で確かめること</Text>
        <Text style={styles.lead}>
          まず「自動で確かめる」を押す。1・3・6・8点目はそれで判定まで終わる。残りは下の各項目の「あなたの番」に従う。判定と記録は端末の中に保存され、アプリを終了しても消えない。
        </Text>

        <View style={styles.section}>
          <Text style={styles.h2}>まとめ</Text>
          <View style={styles.inline}>
            <Btn label="自動で確かめる" onPress={runAuto} disabled={busy} />
            <Btn label="記録を書き出す" onPress={shareLog} disabled={busy} />
            <Btn label="日の画面の保存を見る" onPress={inspectDayDb} disabled={busy} />
          </View>
          {POINTS.map((p) => {
            const r = resultOf(p.key);
            const status: Status | 'none' = r?.status ?? 'none';
            return (
              <View key={p.key} style={styles.summaryRow}>
                <Text style={[styles.badge, styles[`badge_${status}`]]}>{STATUS_LABEL[status]}</Text>
                <Text style={styles.rowText}>
                  {p.key}　{p.title}
                  {r ? (
                    <Text style={styles.small}>
                      {'\n'}
                      {r.detail}
                    </Text>
                  ) : null}
                </Text>
              </View>
            );
          })}
          <Btn label="判定をすべて消す" onPress={resetAll} disabled={busy} />
        </View>

        <Section no="1" title="開発用のアプリが入り、つながる" hint="この画面が出ていれば通っている。下の「開発用サーバー」にパソコンの番地が出ることを見る。">
          <Result text={env} />
          <Btn label="この内容を記録する" onPress={() => run('環境', () => say(`1. 環境\n${env}`))} disabled={busy} />
        </Section>

        <Section no="2" title="Googleの予定と共有カレンダーが一覧に出る" hint="許可の確認には「フルアクセスを許可」を選ぶ。同期済みのGoogleのカレンダーと、家族と共有しているカレンダーが並ぶかを見る。">
          <Btn label="カレンダーを読む" onPress={loadCalendars} disabled={busy} />
          <Result text={calendarStatus} />
          {calendarInfo && (
            <>
              <Text style={styles.turn}>あなたの番：家族と共有しているカレンダーも、下の一覧に並んでいる？</Text>
              <View style={styles.inline}>
                <Btn label="並んでいる" onPress={() => answerShared(true)} disabled={busy} />
                <Btn label="並んでいない" onPress={() => answerShared(false)} disabled={busy} />
              </View>
            </>
          )}
          {calendars.map((c) => (
            <View key={c.id} style={styles.row}>
              <View style={[styles.dot, { backgroundColor: c.color ?? '#999' }]} />
              <Text style={styles.rowText}>
                {c.title}
                {'\n'}
                <Text style={styles.small}>
                  元: {c.source?.name ?? '?'}（{c.source?.type ?? '?'}）／書き込み可: {String(c.allowsModifications)}
                </Text>
              </Text>
            </View>
          ))}
        </Section>

        <Section no="3" title="読んだ予定の中身" hint="終日の予定、日付をまたぐ予定、0時をまたいで前の日から続く予定を、iPhoneのカレンダーに入れてから読む。前後の日でも読み、同じ予定がどちらの日に出るかを見る。">
          <View style={styles.inline}>
            <Btn label="前の日" onPress={() => loadEvents(dayOffset - 1)} disabled={busy} />
            <Btn label="今日" onPress={() => loadEvents(0)} disabled={busy} />
            <Btn label="次の日" onPress={() => loadEvents(dayOffset + 1)} disabled={busy} />
          </View>
          {events && (
            <Result
              text={
                `今日から ${dayOffset} 日の範囲に ${events.length}件` +
                events
                  .map(
                    (e) =>
                      `\n\n${e.title}（${e.calendarTitle}）\n終日: ${e.allDay}／繰り返し: ${e.recurring}／1回だけ変更: ${String(e.isDetached)}\n${e.startLocal} 〜 ${e.endLocal}\n生の値: ${e.startRaw} 〜 ${e.endRaw}\n時間帯: ${e.timeZone || 'なし'}\n識別子: ${e.id}`
                  )
                  .join('')
              }
            />
          )}
        </Section>

        <Section no="4" title="時刻を動かしても識別子が変わらない" hint="「控える」→ カレンダーのアプリで予定の時刻を同じ日の中で動かす → 戻って「比べる」。繰り返す予定の1回だけを動かした場合と、Googleの側（パソコンやWeb）で動かして同期を待った場合も、同じ手順で見る。">
          <Text style={styles.turn}>
            あなたの番：何回目かを選ぶ →「今の予定を控える」→ 予定を動かす → 戻って「控えと比べる」。比べた時点で判定される。
          </Text>
          <View style={styles.inline}>
            {([1, 2, 3] as const).map((n) => (
              <Btn
                key={n}
                label={`${n}回目${round === n ? '（選択中）' : ''}`}
                onPress={() => setRound(n)}
                disabled={busy}
                quiet={round !== n}
              />
            ))}
          </View>
          <View style={styles.inline}>
            <Btn label="今の予定を控える" onPress={takeSnapshot} disabled={busy} />
            <Btn label="控えと比べる" onPress={compareSnapshot} disabled={busy} />
          </View>
          {compareText !== '' && <Result text={compareText} />}
        </Section>

        <Section no="5" title="終了・再起動の後も通知が届く。取り消した通知は届かない" hint="予約してから、アプリを上へはじいて終了する。別の回では、予約してから端末の電源を入れ直す。「2つ予約して片方を取り消す」は、押した直後にアプリを終了する。">
          <Text style={styles.turn}>
            あなたの番：「試験を仕掛ける」→ アプリを上へはじいて終了 → iPhone の電源を入れ直す → {TRIAL_MINUTES}分たったら、届いた通知を消さずにこのアプリを開く。開いた時点で判定される。
          </Text>
          <View style={styles.inline}>
            <Btn label={`試験を仕掛ける（${TRIAL_MINUTES}分後）`} onPress={armTrial} disabled={busy} />
            <Btn label="判定し直す" onPress={recheckTrial} disabled={busy} />
          </View>
          <Text style={styles.hint}>以下は手で試すためのボタン。</Text>
          <Btn label="通知の許可を求める" onPress={askNotifications} disabled={busy} />
          <Result text={notifStatus} />
          <View style={styles.inline}>
            <Btn label="1分後" onPress={() => schedule(60)} disabled={busy} />
            <Btn label="3分後" onPress={() => schedule(180)} disabled={busy} />
            <Btn label="5分後" onPress={() => schedule(300)} disabled={busy} />
          </View>
          <Btn label="2分後に2つ予約して片方を取り消す" onPress={scheduleTwoCancelOne} disabled={busy} />
        </Section>

        <Section no="6" title="予約の一覧を読めて、識別子を指定して予約できる" hint="「識別子を指定して予約」を2回押す。一覧に probe-fixed が1件だけ出て、時刻が後のものに置き換わっていれば、同じ識別子で入れ直せている。">
          <View style={styles.inline}>
            <Btn label="識別子を指定して予約（5分後）" onPress={() => schedule(300, FIXED_ID)} disabled={busy} />
            <Btn label="予約の一覧を読む" onPress={listScheduled} disabled={busy} />
          </View>
          {scheduled && scheduled.length === 0 && <Result text="予約は無い" />}
          {scheduled?.map((s) => (
            <View key={s.identifier} style={styles.row}>
              <Text style={styles.rowText}>
                {s.when}
                {'\n'}
                <Text style={styles.small}>{s.identifier}</Text>
              </Text>
              <Btn label="取り消す" onPress={() => cancelOne(s.identifier)} disabled={busy} />
            </View>
          ))}
          <Btn label="すべて取り消す" onPress={cancelAll} disabled={busy} />
        </Section>

        <Section no="7" title="開いている間に時刻が来たときの出方と音" hint="帯と音の設定は、組み合わせごとに自動で切り替わる。">
          {fgCase ? (
            <>
              <Text style={styles.turn}>
                あなたの番（{fgIndex + 1}／{FOREGROUND_CASES.length}）：消音スイッチを「{fgCase.silentSwitch ? '入（消音）' : '切（音が出る）'}」にして「通知を出す」。アプリを開いたまま8秒待ち、見えた・聞こえたものを答える。
              </Text>
              <Text style={styles.small}>{caseLabel(fgCase)}</Text>
              <Btn label="通知を出す（8秒後）" onPress={fireForeground} disabled={busy || fgWaiting} />
              {fgWaiting && (
                <View style={styles.inline}>
                  <Btn label="帯も音もあった" onPress={() => answerForeground(true, true)} disabled={busy} />
                  <Btn label="帯だけ" onPress={() => answerForeground(true, false)} disabled={busy} />
                  <Btn label="音だけ" onPress={() => answerForeground(false, true)} disabled={busy} />
                  <Btn label="どちらもない" onPress={() => answerForeground(false, false)} disabled={busy} />
                </View>
              )}
            </>
          ) : (
            <Result text="全部の組み合わせを記録した。やり直すときは「判定をすべて消す」" />
          )}
          <Text style={styles.hint}>以下は手で試すためのスイッチとボタン。</Text>
          <Toggle
            label="開いている間も帯を出す"
            value={banner}
            onChange={(v) => {
              foreground.banner = v;
              setBanner(v);
            }}
          />
          <Toggle
            label="開いている間も音を鳴らす"
            value={sound}
            onChange={(v) => {
              foreground.sound = v;
              setSound(v);
            }}
          />
          <Btn
            label="10秒後"
            onPress={() =>
              run('開いている間の通知', async () => {
                await say(`7. 開いたまま待つ（帯=${foreground.banner}、音=${foreground.sound}）`);
                await schedule(10);
              })
            }
            disabled={busy}
          />
        </Section>

        <Section no="8" title="保存したファイルがバックアップの対象の場所にある" hint="保存の場所が Documents か Library（Caches を除く）の下にあれば、バックアップに入る。">
          <Btn label="保存の場所を調べる" onPress={checkStorage} disabled={busy} />
          {storageText !== '' && <Result text={storageText} />}
        </Section>

        <Section no="＋" title="時刻の選択部品が動く" hint="8点には入っていないが、この部品も最初の組み立てに入れてある。回して時刻が変わることを見る。">
          <DateTimePicker
            value={pickerTime}
            mode="time"
            display="spinner"
            locale="ja-JP"
            onValueChange={(_event, date) => setPickerTime(date)}
          />
          <Result text={`選んだ時刻: ${pad(pickerTime.getHours())}:${pad(pickerTime.getMinutes())}`} />
          <Btn
            label="この内容を記録する"
            onPress={() => run('時刻の選択', () => say(`＋ 時刻の選択部品: ${pad(pickerTime.getHours())}:${pad(pickerTime.getMinutes())} を選べた`))}
            disabled={busy}
          />
        </Section>

        <View style={styles.section}>
          <Text style={styles.h2}>記録</Text>
          <Toggle label="記録に予定の題名とカレンダーの名前を含める" value={includeTitles} onChange={setIncludeTitles} />
          <Text style={styles.hint}>
            切のときは、題名を文字数だけにして記録する。書き出した記録を人や別のサービスに渡す場合は、切のままにする。
          </Text>
          <View style={styles.inline}>
            <Btn label="記録を書き出す" onPress={shareLog} disabled={busy} />
            <Btn label="記録を消す" onPress={wipeLog} disabled={busy} />
          </View>
          {log.map((l) => (
            <Text key={l.id} style={styles.logLine} selectable>
              <Text style={styles.small}>{localStamp(new Date(l.at))}　</Text>
              {l.line}
            </Text>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Section(props: { no: string; title: string; hint: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.h2}>
        {props.no}．{props.title}
      </Text>
      <Text style={styles.hint}>{props.hint}</Text>
      {props.children}
    </View>
  );
}

function Btn(props: { label: string; onPress: () => void; disabled?: boolean; quiet?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      disabled={props.disabled}
      style={({ pressed }) => [
        styles.btn,
        props.quiet && styles.btnQuiet,
        pressed && styles.btnPressed,
        props.disabled && styles.btnDisabled,
      ]}
    >
      <Text style={[styles.btnText, props.quiet && styles.btnTextQuiet]}>{props.label}</Text>
    </Pressable>
  );
}

function Toggle(props: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <Text style={styles.toggleText}>{props.label}</Text>
      <Switch value={props.value} onValueChange={props.onChange} trackColor={{ true: GREEN }} accessibilityLabel={props.label} />
    </View>
  );
}

function Result(props: { text: string }) {
  return (
    <Text style={styles.result} selectable>
      {props.text}
    </Text>
  );
}

const PAPER = '#F7F5EF';
const INK = '#22241F';
const MUTED = '#6B6E66';
const LINE = '#DCD8CC';
const GREEN = '#2F5D50';

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: PAPER },
  scroll: { padding: 20, paddingBottom: 64 },
  h1: { fontSize: 24, fontWeight: '700', color: INK },
  lead: { marginTop: 8, fontSize: 14, lineHeight: 21, color: MUTED },
  section: { marginTop: 28, paddingTop: 20, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: LINE, gap: 10 },
  h2: { fontSize: 17, fontWeight: '700', color: INK, lineHeight: 24 },
  hint: { fontSize: 13, lineHeight: 20, color: MUTED },
  inline: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: {
    minHeight: 44,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    borderRadius: 6,
    backgroundColor: GREEN,
  },
  btnPressed: { opacity: 0.7 },
  btnDisabled: { opacity: 0.4 },
  btnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  toggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  toggleText: { flex: 1, fontSize: 15, color: INK },
  result: {
    fontSize: 13,
    lineHeight: 20,
    color: INK,
    backgroundColor: '#FFFFFF',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: LINE,
    borderRadius: 6,
    padding: 12,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  rowText: { flex: 1, fontSize: 15, lineHeight: 21, color: INK },
  dot: { width: 12, height: 12, borderRadius: 6 },
  small: { fontSize: 12, color: MUTED },
  logLine: { fontSize: 12, lineHeight: 18, color: INK, paddingVertical: 4 },
  btnQuiet: { backgroundColor: 'transparent', borderWidth: 1, borderColor: GREEN },
  btnTextQuiet: { color: GREEN },
  turn: { fontSize: 14, lineHeight: 21, color: INK, fontWeight: '600' },
  summaryRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 4 },
  badge: { width: 52, textAlign: 'center', fontSize: 12, fontWeight: '700', paddingVertical: 3, borderRadius: 4, overflow: 'hidden' },
  badge_pass: { color: '#FFFFFF', backgroundColor: GREEN },
  badge_fail: { color: '#FFFFFF', backgroundColor: '#8A3B2E' },
  badge_check: { color: INK, backgroundColor: '#E8DFC6' },
  badge_wait: { color: INK, backgroundColor: '#E4E6E0' },
  badge_none: { color: MUTED, backgroundColor: 'transparent', borderWidth: StyleSheet.hairlineWidth, borderColor: LINE },
});
