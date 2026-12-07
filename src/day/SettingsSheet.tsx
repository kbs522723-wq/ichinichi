import { useRef, useState, type PropsWithChildren } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import type { CalendarList } from './calendarSource';
import {
  addPerson, addRoutine, editPerson, editRoutine, hasSampleItems, insertSamples, latestRoutineVersion,
  moveRoutine, removePerson, removeRoutine, removeSamples,
} from './dayMutations';
import { dayKey, formatTime, weekdays } from './dates';
import type { DayData, Minutes, Person, RoutineTime, RoutineVersion } from './model';
import { Button, Tap } from './motion';
import { Field, Sheet, TimeFields, useTimeFields } from './sheets';
import { palette, styles } from './styles';

const sections = {
  people: '家族',
  routines: '繰り返しの項目',
  samples: '見本',
  calendars: 'カレンダーの割り当て',
} as const;
type Section = keyof typeof sections;
type Page = { kind: 'menu' | Section } | { kind: 'person' | 'routine'; id?: string };
type Save = (change: (data: DayData, today: string) => DayData, onSaved?: () => void) => Promise<void>;
type RoutineFields = Omit<RoutineVersion, 'routineId' | 'startsOn'>;

export function SettingsSheet({ data, calendars, refreshCalendars, update, close, reduce, initialSection }: {
  data: DayData; calendars: CalendarList | null; refreshCalendars: (request: boolean) => Promise<CalendarList | null>;
  update: (change: (previous: DayData) => DayData) => Promise<boolean>; close: () => void; reduce: boolean;
  initialSection?: Section;
}) {
  const [page, setPage] = useState<Page>({ kind: initialSection ?? 'menu' });
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState('');
  const today = dayKey(new Date());
  const routines = data.routines.filter(item => item.endsOn === undefined).sort((a, b) => a.order - b.order);

  function open(next: Page) {
    setError('');
    setPage(next);
  }

  const save: Save = async (change, onSaved) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    const actionDay = dayKey(new Date());
    try {
      if (await update(previous => change(previous, actionDay))) onSaved?.();
      else setError('変更を保存できませんでした');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const parent = page.kind === 'person' ? 'people' : page.kind === 'routine' ? 'routines' : 'menu';
  const title = page.kind === 'menu' ? '設定'
    : page.kind === 'person' ? page.id ? '家族を変える' : '家族を足す'
    : page.kind === 'routine' ? page.id ? '繰り返しを変える' : '繰り返しの項目を登録する'
    : sections[page.kind];
  const person = page.kind === 'person' ? data.people.find(item => item.id === page.id) : undefined;
  const assigned = !!person && data.assignments.some(item => item.personId === person.id);

  return (
    <Sheet title={title} close={close} reduce={reduce}>
      {page.kind !== 'menu' && (
        <View style={styles.wrap}><Button label="戻る" reduce={reduce} disabled={busy} onPress={() => open({ kind: parent })} /></View>
      )}
      {page.kind === 'menu' && (
        <View>
          {(Object.keys(sections) as Section[]).map(section => (
            <SettingsRow key={section} label={sections[section]} reduce={reduce} onPress={() => open({ kind: section })} />
          ))}
        </View>
      )}
      {page.kind === 'people' && (
        <>
          <View>
            {data.people.map(item => (
              <SettingsRow key={item.id} label={item.self ? `${item.name}（本人）` : item.name} reduce={reduce}
                onPress={() => open({ kind: 'person', id: item.id })}>
                <View style={styles.personTop}>
                  <View style={[styles.personDot, { backgroundColor: item.color }]} />
                  <Text style={styles.personName}>{item.name}</Text>
                  {item.self && <Text style={styles.tag}>本人</Text>}
                </View>
              </SettingsRow>
            ))}
          </View>
          <View style={styles.wrap}><Button label="家族を足す" primary reduce={reduce} onPress={() => open({ kind: 'person' })} /></View>
        </>
      )}
      {page.kind === 'person' && (
        <PersonForm initial={person} assigned={assigned} reduce={reduce} busy={busy}
          submit={fields => void save(previous => person ? editPerson(previous, person.id, fields) : addPerson(previous, fields),
            () => open({ kind: 'people' }))}
          remove={() => { if (person) void save(previous => removePerson(previous, person.id), () => open({ kind: 'people' })); }} />
      )}
      {page.kind === 'routines' && (
        <>
          <View>
            {routines.map((item, index) => {
              const version = latestRoutineVersion(data, item.id);
              if (!version) return null;
              const days = version.weekdays ? weekdays.filter((_, day) => version.weekdays?.includes(day)).join('・') : '毎日';
              return (
                <View key={item.id} style={layout.routineRow}>
                  <SettingsRow label={version.title} reduce={reduce} disabled={busy} bordered={false}
                    onPress={() => open({ kind: 'routine', id: item.id })}>
                    <Text style={styles.rowTitle}>{version.title}</Text>
                    <Text style={styles.sub}>{days}　{timeLabel(version.time)}</Text>
                    {version.startsOn > today && <Text style={styles.tag}>明日から反映</Text>}
                  </SettingsRow>
                  <View style={styles.wrap}>
                    <Button label="上へ" reduce={reduce} disabled={busy || index === 0}
                      onPress={() => void save(previous => moveRoutine(previous, item.id, -1))} />
                    <Button label="下へ" reduce={reduce} disabled={busy || index === routines.length - 1}
                      onPress={() => void save(previous => moveRoutine(previous, item.id, 1))} />
                  </View>
                </View>
              );
            })}
          </View>
          <View style={styles.wrap}>
            <Button label="繰り返しの項目を登録する" primary reduce={reduce} disabled={busy} onPress={() => open({ kind: 'routine' })} />
          </View>
        </>
      )}
      {page.kind === 'routine' && (
        <RoutineForm initial={page.id ? latestRoutineVersion(data, page.id) : undefined} reduce={reduce} busy={busy}
          submit={fields => {
            const id = page.id;
            void save((previous, date) => id ? editRoutine(previous, date, id, fields) : addRoutine(previous, date, fields),
              () => open({ kind: 'routines' }));
          }}
          remove={() => {
            const id = page.id;
            if (id) void save((previous, date) => removeRoutine(previous, date, id), () => open({ kind: 'routines' }));
          }} />
      )}
      {page.kind === 'samples' && (
        <View style={styles.wrap}>
          {hasSampleItems(data)
            ? <Button label="見本を一括で消す" reduce={reduce} disabled={busy} onPress={() => void save(removeSamples)} />
            : <Button label="見本を入れる" primary reduce={reduce} disabled={busy} onPress={() => void save(insertSamples)} />}
        </View>
      )}
      {page.kind === 'calendars' && (
        <CalendarAssignments data={data} calendars={calendars} refresh={refreshCalendars} reduce={reduce} save={save} busy={busy} />
      )}
      {error !== '' && <Text accessibilityRole="alert" style={styles.alert}>{error}</Text>}
    </Sheet>
  );
}

function SettingsRow({ label, reduce, disabled, bordered = true, onPress, children }: PropsWithChildren<{
  label: string; reduce: boolean; disabled?: boolean; bordered?: boolean; onPress: () => void;
}>) {
  return (
    <Tap label={label} reduce={reduce} disabled={disabled} onPress={onPress}
      contentStyle={[layout.navRow, bordered && layout.divider]}>
      <View style={layout.navContent}>{children ?? <Text style={styles.rowTitle}>{label}</Text>}</View>
      <Text accessible={false} style={styles.sub}>›</Text>
    </Tap>
  );
}

const colors = [
  ['深緑', '#285b45'], ['若草', '#688375'], ['青', '#376582'], ['赤', '#984859'], ['茶', '#8a6136'],
] as const;

function PersonForm({ initial, assigned, reduce, busy, submit, remove }: {
  initial?: Person; assigned: boolean; reduce: boolean; busy: boolean;
  submit: (fields: Pick<Person, 'name' | 'color' | 'self'>) => void; remove: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [color, setColor] = useState<string>(initial?.color ?? colors[0][1]);
  const [self, setSelf] = useState(initial?.self ?? false);
  return (
    <>
      <Field label="呼び名" value={name} onChange={setName} />
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>予定カードの色</Text>
        <View style={styles.wrap}>
          {colors.map(([label, value]) => (
            <Tap key={value} label={label} selected={color === value} reduce={reduce} onPress={() => setColor(value)}
              contentStyle={[styles.button, layout.colorButton, color === value && styles.activeButton]}>
              <View style={[styles.personDot, { backgroundColor: value }]} />
              <Text style={styles.buttonText}>{label}</Text>
            </Tap>
          ))}
        </View>
      </View>
      <View style={styles.wrap}>
        {initial?.self
          ? <Text style={styles.tag}>本人</Text>
          : <Button label="本人にする" reduce={reduce} selected={self} onPress={() => setSelf(!self)} />}
      </View>
      {assigned && !initial?.self && <Text style={styles.sub}>カレンダーの割り当てを外すと消せます</Text>}
      <View style={styles.wrap}>
        <Button label="保存" primary reduce={reduce} disabled={busy || !name.trim()} onPress={() => submit({ name: name.trim(), color, self })} />
        {initial && !initial.self && !assigned && <Button label="消す" reduce={reduce} disabled={busy} onPress={remove} />}
      </View>
    </>
  );
}

const allDays = weekdays.map((_, day) => day);
const timerLengths: Minutes[] = [10, 15, 20, 30];
const defaultTime = { mode: 'exact', minute: 420 } as const;

function wholeMinutes(value: string): number | undefined {
  const parsed = Number(value);
  return /^\d+$/.test(value.trim()) && Number.isSafeInteger(parsed) ? parsed : undefined;
}

function timeLabel(time: RoutineTime): string {
  if (time.mode === 'relative') return `予定の${time.before}分前`;
  if (time.mode === 'band') return time.band;
  return formatTime(time.minute) + (time.mode === 'approx' ? 'ごろ' : '');
}

function RoutineForm({ initial, reduce, busy, submit, remove }: {
  initial?: RoutineVersion; reduce: boolean; busy: boolean;
  submit: (fields: RoutineFields) => void; remove: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [kind, setKind] = useState(initial?.kind ?? 'routine');
  const [days, setDays] = useState(initial?.weekdays ?? allDays);
  const [duration, setDuration] = useState(initial?.duration?.toString() ?? '');
  const [timer, setTimer] = useState(initial?.timer);
  const initialTime = initial?.time ?? defaultTime;
  const [relative, setRelative] = useState(initialTime.mode === 'relative');
  const [before, setBefore] = useState(initialTime.mode === 'relative' ? String(initialTime.before) : '');
  const fields = useTimeFields(initialTime.mode === 'relative' ? defaultTime : initialTime);
  const lead = wholeMinutes(before);
  const time = relative ? lead === undefined ? undefined : { mode: 'relative' as const, before: lead } : fields.parsed;
  const minutes = wholeMinutes(duration);
  const valid = !!title.trim() && !!time && days.length > 0 && (!duration.trim() || (minutes !== undefined && minutes > 0));

  return (
    <>
      {initial && <Text style={styles.tag}>明日から反映</Text>}
      <Field label="題名" value={title} onChange={setTitle} />
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>種類</Text>
        <View style={styles.wrap}>
          <Button label="日課" selected={kind === 'routine'} reduce={reduce} onPress={() => setKind('routine')} />
          <Button label="家事" selected={kind === 'chore'} reduce={reduce} onPress={() => setKind('chore')} />
        </View>
      </View>
      <TimeFields fields={fields} reduce={reduce} relative={{ selected: relative, setSelected: setRelative, value: before, onChange: setBefore }} />
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>曜日</Text>
        <View style={styles.wrap}>
          <Button label="毎日" selected={days.length === weekdays.length} reduce={reduce} onPress={() => setDays(allDays)} />
          {weekdays.map((label, day) => (
            <Button key={label} label={label} selected={days.includes(day)} reduce={reduce} onPress={() => {
              setDays(previous => previous.includes(day) ? previous.filter(value => value !== day) : [...previous, day]);
            }} />
          ))}
        </View>
      </View>
      <Field label="所要時間の目安（分）" value={duration} onChange={setDuration} numeric />
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>タイマー</Text>
        <View style={styles.wrap}>
          <Button label="なし" selected={timer === undefined} reduce={reduce} onPress={() => setTimer(undefined)} />
          {timerLengths.map(value => (
            <Button key={value} label={`${value}分`} selected={timer === value} reduce={reduce} onPress={() => setTimer(value)} />
          ))}
        </View>
      </View>
      <View style={styles.wrap}>
        <Button label="保存" primary reduce={reduce} disabled={busy || !valid} onPress={() => {
          if (!time || !valid) return;
          submit({ title: title.trim(), kind, time, weekdays: days.length === weekdays.length ? undefined : days, duration: minutes, timer });
        }} />
        {initial && <Button label="消す" reduce={reduce} disabled={busy} onPress={remove} />}
      </View>
    </>
  );
}

function CalendarAssignments({ data, calendars, refresh, reduce, save, busy }: {
  data: DayData; calendars: CalendarList | null; refresh: (request: boolean) => Promise<CalendarList | null>;
  reduce: boolean; save: Save; busy: boolean;
}) {
  const [notice, setNotice] = useState(false);
  if (calendars?.status === 'sample') return <Text style={styles.sub}>Web版では見本の予定を表示します</Text>;
  if (calendars?.status !== 'allowed') return (
    <>
      <Button reduce={reduce} label="カレンダーを読む" onPress={() => {
        void refresh(true).then(value => setNotice(value?.status === 'denied'));
      }} />
      <Button reduce={reduce} label="iPhoneの設定を開く" onPress={() => void Linking.openSettings().catch(() => setNotice(true))} />
      {notice && <Text style={styles.sub}>カレンダーのアクセス許可が必要です</Text>}
    </>
  );

  return (
    <>
      {!calendars.calendars.length && <Text style={styles.sub}>カレンダーがありません</Text>}
      {calendars.calendars.map(calendar => {
        const assigned = data.assignments.find(item => item.calendarId === calendar.id)?.personId;
        const assign = (personId?: string) => void save(previous => {
          if (personId && !previous.people.some(person => person.id === personId)) return previous;
          const assignments = previous.assignments.filter(item => item.calendarId !== calendar.id);
          if (personId) assignments.push({ calendarId: calendar.id, name: calendar.name, personId });
          return { ...previous, assignments };
        });
        return (
          <View key={calendar.id} style={styles.field}>
            <Text style={styles.bodyText}>{calendar.name}</Text>
            <View style={styles.wrap}>
              <Button reduce={reduce} label="未割り当て" selected={!assigned} disabled={busy} onPress={() => assign()} />
              {data.people.map(person => (
                <Button key={person.id} reduce={reduce} label={person.name} selected={assigned === person.id}
                  disabled={busy} onPress={() => assign(person.id)} />
              ))}
            </View>
          </View>
        );
      })}
      <Text style={styles.sub}>Google カレンダーは iPhone の設定で同期を有効にし、Google 側の同期対象と標準カレンダーの表示を確認してください。</Text>
    </>
  );
}

const layout = StyleSheet.create({
  divider: { borderBottomWidth: 1, borderBottomColor: palette.line },
  navRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  navContent: { flex: 1, minWidth: 0, gap: 2 },
  routineRow: { borderBottomWidth: 1, borderBottomColor: palette.line, paddingBottom: 3 },
  colorButton: { flexDirection: 'row', gap: 6 },
});
