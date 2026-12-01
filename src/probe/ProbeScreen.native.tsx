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
  appendLog,
  clearLog,
  openProbeDb,
  PROBE_DB_NAME,
  readLog,
  readSnapshot,
  saveSnapshot,
  type LogLine,
} from '@/probe/db';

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

type Scheduled = { identifier: string; title: string; when: string };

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

  const say = useCallback(async (line: string) => {
    try {
      await appendLog(line);
      setLog(await readLog());
    } catch (e) {
      setLog((prev) => [...prev, { id: Date.now(), at: new Date().toISOString(), line: `${line}（記録の保存に失敗: ${errorText(e)}）` }]);
    }
  }, []);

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
    void say('起動した');
    const received = Notifications.addNotificationReceivedListener((n) => {
      void say(`開いている間に通知が届いた: ${n.request.identifier}「${n.request.content.title ?? ''}」`);
    });
    const responded = Notifications.addNotificationResponseReceivedListener((r) => {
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
      await say(`4. 控えとの比較\n${lines.join('\n')}`);
    });

  // ---- 5〜7. 通知 ----
  const refreshScheduled = async (): Promise<Scheduled[]> => {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    const list = all.map((n) => {
      const trigger = n.trigger as { type?: string; date?: number | string; value?: number } | null;
      const at = trigger?.date ?? trigger?.value;
      return {
        identifier: n.identifier,
        title: n.content.title ?? '',
        when: at != null ? localStamp(new Date(at)) : JSON.stringify(n.trigger),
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
  const checkStorage = () =>
    run('保存の場所', async () => {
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
    });

  const shareLog = () =>
    run('記録の書き出し', async () => {
      const all = await readLog();
      const text = all.map((l) => `[${localStamp(new Date(l.at))}] ${l.line}`).join('\n');
      await Share.share({ message: text });
    });

  const wipeLog = () =>
    run('記録を消す', async () => {
      await clearLog();
      setLog([]);
    });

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
          上から順に押し、結果は一番下の「記録」に残る。記録は端末の中に保存され、アプリを終了しても消えない。
        </Text>

        <Section no="1" title="開発用のアプリが入り、つながる" hint="この画面が出ていれば通っている。下の「開発用サーバー」にパソコンの番地が出ることを見る。">
          <Result text={env} />
          <Btn label="この内容を記録する" onPress={() => run('環境', () => say(`1. 環境\n${env}`))} disabled={busy} />
        </Section>

        <Section no="2" title="Googleの予定と共有カレンダーが一覧に出る" hint="許可の確認には「フルアクセスを許可」を選ぶ。同期済みのGoogleのカレンダーと、家族と共有しているカレンダーが並ぶかを見る。">
          <Btn label="カレンダーを読む" onPress={loadCalendars} disabled={busy} />
          <Result text={calendarStatus} />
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
          <View style={styles.inline}>
            <Btn label="今の予定を控える" onPress={takeSnapshot} disabled={busy} />
            <Btn label="控えと比べる" onPress={compareSnapshot} disabled={busy} />
          </View>
          {compareText !== '' && <Result text={compareText} />}
        </Section>

        <Section no="5" title="終了・再起動の後も通知が届く。取り消した通知は届かない" hint="予約してから、アプリを上へはじいて終了する。別の回では、予約してから端末の電源を入れ直す。「2つ予約して片方を取り消す」は、押した直後にアプリを終了する。">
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

        <Section no="7" title="開いている間に時刻が来たときの出方と音" hint="「10秒後」を押し、アプリを開いたまま待つ。上から帯が出るか、音が鳴るかを見る。スイッチを切り替えて、もう一度見る。消音スイッチの入・切でも見る。">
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

function Btn(props: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      disabled={props.disabled}
      style={({ pressed }) => [styles.btn, pressed && styles.btnPressed, props.disabled && styles.btnDisabled]}
    >
      <Text style={styles.btnText}>{props.label}</Text>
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
});
