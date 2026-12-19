import { useRef, useState, type PropsWithChildren } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { missingCalendarAssignments } from './calendarAssignments';
import { ConfirmDelete } from './ConfirmDelete';
import type { CalendarList } from './calendarSource';
import {
  addBagItem, bagLeadMinuteOptions, moveBagItem, nextBagItemId, removeBagItem, setBagLeadMinutes,
  addPerson, addRoutine, assignCalendar, editPerson, editRoutine, hasSampleItems, insertSamples, latestRoutineVersion,
  moveRoutine, reassignCalendar, removePerson, removeRoutine, removeSamples, setMealSlot, unassignCalendar,
} from './dayMutations';
import { dayKey, formatTime, weekdays } from './dates';
import type { DayData, MealSlot, Minutes, Person, RoutineTime, RoutineVersion } from './model';
import { accessibilityNames, Button, Tap } from './motion';
import { Field, Sheet, TimeFields, useTimeFields, type SheetVisibility } from './sheets';
import { palette, styles } from './styles';
import { supportLinks } from './supportLinks';
import type { ClearResult } from './useDayData';

const sections = {
  people: '家族',
  routines: '繰り返しの項目',
  bagItems: '持ち物',
  mealSlots: '食事の枠',
  samples: '見本',
  calendars: 'カレンダーの割り当て',
  clear: 'データの消去',
} as const;
type Section = keyof typeof sections;
type Page = { kind: 'menu' | Section } | { kind: 'person' | 'routine'; id?: string } | { kind: 'mealSlot'; slot: MealSlot };
type Save = (change: (data: DayData, today: string) => DayData, onSaved?: () => void) => Promise<void>;
type RoutineFields = Omit<RoutineVersion, 'routineId' | 'startsOn'>;

export function SettingsSheet({ data, calendars, refreshCalendars, update, clearAll, close, reduce, initialSection, visible, onDismiss }: SheetVisibility & {
  data: DayData; calendars: CalendarList | null; refreshCalendars: (request: boolean) => Promise<CalendarList | null>;
  update: (change: (previous: DayData) => DayData) => Promise<boolean>; close: () => void; reduce: boolean;
  clearAll: () => Promise<ClearResult>; initialSection?: Section;
}) {
  const [page, setPage] = useState<Page>({ kind: initialSection ?? 'menu' });
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const today = dayKey(new Date());
  const routines = data.routines.filter(item => item.endsOn === undefined).sort((a, b) => a.order - b.order);
  const versions = page.kind === 'routines' ? routines.map(item => latestRoutineVersion(data, item.id)) : [];
  const routineNames = accessibilityNames(versions.map(version => version?.title ?? ''));
  const personNames = accessibilityNames(data.people.map(item => item.self ? `${item.name}（本人）` : item.name));

  function open(next: Page) {
    if (page.kind === 'clear' && saving.current) return;
    setConfirmClear(false);
    setError('');
    setPage(next);
  }

  async function clear() {
    if (saving.current || !confirmClear) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await clearAll();
      if (result === 'cleared') {
        close();
      } else {
        setError(result === 'reading' ? '読み込み中です。少し待ってからもう一度押してください' : 'データを消せませんでした');
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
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

  const parent = page.kind === 'person' ? 'people' : page.kind === 'routine' ? 'routines'
    : page.kind === 'mealSlot' ? 'mealSlots' : 'menu';
  const title = page.kind === 'menu' ? '設定'
    : page.kind === 'person' ? page.id ? '家族を変える' : '家族を足す'
    : page.kind === 'routine' ? page.id ? '繰り返しを変える' : '繰り返しの項目を登録する'
    : page.kind === 'mealSlot' ? `${page.slot}の枠`
    : sections[page.kind];
  const person = page.kind === 'person' ? data.people.find(item => item.id === page.id) : undefined;
  const assigned = !!person && data.assignments.some(item => item.personId === person.id);

  return (
    <Sheet title={title} visible={visible} onDismiss={onDismiss} close={close} reduce={reduce} locked={page.kind === 'clear' && busy}>
      {page.kind !== 'menu' && (
        <View style={styles.wrap}><Button label="戻る" reduce={reduce} disabled={busy} onPress={() => open({ kind: parent })} /></View>
      )}
      {page.kind === 'menu' && (
        <View>
          {(Object.keys(sections) as Section[]).map(section => (
            <SettingsRow key={section} label={sections[section]} reduce={reduce} onPress={() => open({ kind: section })} />
          ))}
          {Object.entries(supportLinks).map(([label, url]) => (
            <SettingsRow key={label} label={label} reduce={reduce} onPress={() => {
              setError('');
              void Linking.openURL(url).catch(() => setError('ページを開けませんでした'));
            }} />
          ))}
        </View>
      )}
      {page.kind === 'people' && (
        <>
          <View>
            {data.people.map((item, index) => (
              <SettingsRow key={item.id} label={personNames[index]} reduce={reduce}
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
              const version = versions[index];
              if (!version) return null;
              const days = version.weekdays ? weekdays.filter((_, day) => version.weekdays?.includes(day)).join('・') : '毎日';
              return (
                <View key={item.id} style={layout.routineRow}>
                  <SettingsRow label={routineNames[index]} reduce={reduce} disabled={busy} bordered={false}
                    onPress={() => open({ kind: 'routine', id: item.id })}>
                    <Text style={styles.rowTitle}>{version.title}</Text>
                    <Text style={styles.sub}>{days}　{timeLabel(version.time)}</Text>
                    {version.startsOn > today && <Text style={styles.tag}>明日から反映</Text>}
                  </SettingsRow>
                  <View style={styles.wrap}>
                    <Button label="上へ" accessibilityLabel={`${routineNames[index]}を上へ`} reduce={reduce} disabled={busy || index === 0}
                      onPress={() => void save(previous => moveRoutine(previous, item.id, -1))} />
                    <Button label="下へ" accessibilityLabel={`${routineNames[index]}を下へ`} reduce={reduce} disabled={busy || index === routines.length - 1}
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
      {page.kind === 'bagItems' && <BagSettings data={data} busy={busy} reduce={reduce} save={save} />}
      {page.kind === 'mealSlots' && (
        <View>
          {(Object.keys(data.settings.mealSlots) as MealSlot[]).map(slot => {
            const setting = data.settings.mealSlots[slot];
            const detail = `${setting.enabled ? '使う' : '使わない'}　${timeLabel(setting.time)}`;
            return (
              <SettingsRow key={slot} label={`${slot}の枠、${detail}`} reduce={reduce} onPress={() => open({ kind: 'mealSlot', slot })}>
                <Text style={styles.rowTitle}>{slot}</Text>
                <Text style={styles.sub}>{detail}</Text>
              </SettingsRow>
            );
          })}
        </View>
      )}
      {page.kind === 'mealSlot' && (
        <MealSlotForm key={page.slot} setting={data.settings.mealSlots[page.slot]} busy={busy} reduce={reduce}
          submit={setting => void save(previous => setMealSlot(previous, page.slot, setting), () => open({ kind: 'mealSlots' }))} />
      )}
      {page.kind === 'samples' && (
        <View style={styles.wrap}>
          {hasSampleItems(data)
            ? <ConfirmDelete label="見本を一括で消す" deleteName="見本を一括で消す" cancelName="見本を消すのをやめる"
                question="見本の繰り返しの項目と持ち物を消しますか？" reduce={reduce} disabled={busy} onDelete={() => void save(removeSamples)} />
            : <Button label="見本を入れる" primary reduce={reduce} disabled={busy} onPress={() => void save(insertSamples)} />}
        </View>
      )}
      {page.kind === 'calendars' && (
        <CalendarAssignments data={data} calendars={calendars} refresh={refreshCalendars} reduce={reduce} save={save} busy={busy} />
      )}
      {page.kind === 'clear' && (
        <>
          <Text style={styles.bodyText}>このiPhoneに保存した家族、カレンダーの割り当て、繰り返しの項目、その日だけの項目、持ち物、献立、記録、タイマー、設定を消します。予約した通知も取り消します。</Text>
          <Text style={styles.bodyText}>標準のカレンダーの予定は残ります。消す前の内容がiCloudのバックアップに残ることがあります。</Text>
          <Text style={styles.alert}>消したデータは戻せません。</Text>
          {confirmClear ? (
            <>
              <Text style={styles.fieldLabel}>すべてのデータを消しますか？</Text>
              <View style={styles.wrap}>
                <Button label="やめる" reduce={reduce} disabled={busy} onPress={() => {
                  if (!saving.current) { setConfirmClear(false); setError(''); }
                }} />
                <Button label="消す" reduce={reduce} disabled={busy} onPress={() => void clear()} />
              </View>
            </>
          ) : <Button label="すべてのデータを消す" reduce={reduce} onPress={() => setConfirmClear(true)} />}
        </>
      )}
      {error !== '' && <Text accessibilityRole="alert" style={styles.alert}>{error}</Text>}
    </Sheet>
  );
}

function BagSettings({ data, busy, reduce, save }: {
  data: DayData; busy: boolean; reduce: boolean; save: Save;
}) {
  const [name, setName] = useState('');
  const [confirmations, setConfirmations] = useState(() => new Set<string>());
  const editingDisabled = busy || confirmations.size > 0;
  const items = [...data.bagItems].sort((a, b) => a.order - b.order);
  const names = accessibilityNames(items.map(item => item.title));
  function markConfirmation(id: string, open: boolean) {
    setConfirmations(previous => {
      const next = new Set(previous);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  return (
    <>
      {items.map((item, index) => (
        <View key={item.id} testID="bag-settings-item" style={[styles.field, layout.divider]}>
          <Text style={styles.rowTitle}>{item.title}</Text>
          <View style={styles.wrap}>
            <Button label="上へ" accessibilityLabel={`${names[index]}を上へ`} reduce={reduce} disabled={busy || index === 0}
              onPress={() => void save(previous => moveBagItem(previous, item.id, -1))} />
            <Button label="下へ" accessibilityLabel={`${names[index]}を下へ`} reduce={reduce} disabled={busy || index === items.length - 1}
              onPress={() => void save(previous => moveBagItem(previous, item.id, 1))} />
            <ConfirmDelete question={`${item.title}を消しますか？`} deleteName={`${names[index]}を消す`}
              reduce={reduce} disabled={busy} onChange={open => markConfirmation(item.id, open)}
              onDelete={() => void save(previous => removeBagItem(previous, item.id), () => markConfirmation(item.id, false))} />
          </View>
        </View>
      ))}
      <View style={styles.field}>
        <Field label="品物の名前" value={name} onChange={setName} />
        <View style={styles.wrap}>
          <Button label="足す" primary reduce={reduce} disabled={editingDisabled || !name.trim()}
            onPress={() => void save(previous => addBagItem(previous, nextBagItemId(previous), name),
              () => setName(current => current === name ? '' : current))} />
        </View>
      </View>
      <View style={styles.field}>
        <Text accessibilityRole="header" style={styles.fieldLabel}>持ち物の確認を何分前に出すか</Text>
        <View style={styles.wrap}>
          {bagLeadMinuteOptions.map(minutes => (
            <Button key={minutes} label={`${minutes}分`} reduce={reduce} disabled={editingDisabled}
              selected={data.settings.bagLeadMinutes === minutes}
              onPress={() => void save(previous => setBagLeadMinutes(previous, minutes))} />
          ))}
        </View>
      </View>
    </>
  );
}

type SlotSetting = DayData['settings']['mealSlots'][MealSlot];

function MealSlotForm({ setting, busy, reduce, submit }: {
  setting: SlotSetting; busy: boolean; reduce: boolean; submit: (setting: SlotSetting) => void;
}) {
  const [enabled, setEnabled] = useState(setting.enabled);
  const time = useTimeFields(setting.time);
  return (
    <>
      <View style={styles.wrap}>
        <Button label="使う" selected={enabled} reduce={reduce} onPress={() => setEnabled(true)} />
        <Button label="使わない" selected={!enabled} reduce={reduce} onPress={() => setEnabled(false)} />
      </View>
      <TimeFields fields={time} reduce={reduce} />
      <Button label="保存" primary reduce={reduce} disabled={busy || !time.parsed}
        onPress={() => { if (time.parsed) submit({ enabled, time: time.parsed }); }} />
    </>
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
  const [confirming, setConfirming] = useState(false);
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
        <Button label="保存" primary reduce={reduce} disabled={busy || confirming || !name.trim()} onPress={() => submit({ name: name.trim(), color, self })} />
        {initial && !initial.self && !assigned && <ConfirmDelete question={`${initial.name}を消しますか？`}
          deleteName={`${initial.name}を消す`} reduce={reduce} disabled={busy} onChange={setConfirming} onDelete={remove} />}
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
  const [confirming, setConfirming] = useState(false);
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
        <Button label="保存" primary reduce={reduce} disabled={busy || confirming || !valid} onPress={() => {
          if (!time || !valid) return;
          submit({ title: title.trim(), kind, time, weekdays: days.length === weekdays.length ? undefined : days, duration: minutes, timer });
        }} />
        {initial && <ConfirmDelete question={`${initial.title}を消しますか？`} deleteName={`${initial.title}を消す`}
          reduce={reduce} disabled={busy} onChange={setConfirming} onDelete={remove} />}
      </View>
    </>
  );
}

export function CalendarAccess({ status, refresh, reduce }: {
  status: 'undetermined' | 'denied' | undefined; refresh: (request: boolean) => Promise<CalendarList | null>; reduce: boolean;
}) {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  async function open() {
    setBusy(true);
    setNotice('');
    try {
      if (status === 'denied') await Linking.openSettings();
      else if (!await refresh(status === 'undetermined')) setNotice('カレンダーを読み込めませんでした');
    } catch {
      setNotice(status === 'denied' ? 'iPhoneの設定を開けませんでした' : 'カレンダーを読み込めませんでした');
    } finally {
      setBusy(false);
    }
  }
  const label = status === 'denied' ? 'iPhoneの設定を開く' : status === 'undetermined' ? 'カレンダーを読む' : 'カレンダーを再読み込み';
  return (
    <View style={styles.field}>
      {status === 'denied' && <Text style={styles.sub}>カレンダーの読み取りが許可されていません</Text>}
      <Button reduce={reduce} label={label} disabled={busy} onPress={() => void open()} />
      {!!notice && <Text accessibilityRole="alert" style={styles.alert}>{notice}</Text>}
    </View>
  );
}

function CalendarAssignments({ data, calendars, refresh, reduce, save, busy }: {
  data: DayData; calendars: CalendarList | null; refresh: (request: boolean) => Promise<CalendarList | null>;
  reduce: boolean; save: Save; busy: boolean;
}) {
  if (calendars?.status === 'sample') return <Text style={styles.sub}>Web版では見本の予定を表示します</Text>;
  if (calendars?.status !== 'allowed') return (
    <CalendarAccess key={calendars?.status} status={calendars?.status} refresh={refresh} reduce={reduce} />
  );

  const missing = missingCalendarAssignments(data.assignments, calendars);
  const missingNames = accessibilityNames(missing.map(({ assignment }) => assignment.name));
  const calendarNames = accessibilityNames(calendars.calendars.map(calendar => calendar.name));
  const personNames = accessibilityNames(data.people.map(person => person.name));
  return (
    <>
      {missing.map(({ assignment, candidate }, index) => (
        <View key={assignment.calendarId} style={styles.field}>
          <Text style={styles.fieldLabel}>見つからないカレンダー</Text>
          <Text style={styles.bodyText}>{assignment.name}（{data.people.find(person => person.id === assignment.personId)?.name}）</Text>
          <View style={styles.wrap}>
            {candidate && <Button reduce={reduce} label={`「${candidate.name}」に割り当て直す`}
              accessibilityLabel={`${missingNames[index]}を「${candidate.name}」に割り当て直す`} disabled={busy}
              onPress={() => void save(previous => reassignCalendar(previous, assignment.calendarId, candidate.id, calendars))} />}
            <Button reduce={reduce} label="割り当てを外す" accessibilityLabel={`${missingNames[index]}の割り当てを外す`} disabled={busy}
              onPress={() => void save(previous => unassignCalendar(previous, assignment.calendarId))} />
          </View>
        </View>
      ))}
      {!calendars.calendars.length && <Text style={styles.sub}>カレンダーがありません</Text>}
      {calendars.calendars.map((calendar, index) => {
        const assigned = data.assignments.find(item => item.calendarId === calendar.id)?.personId;
        return (
          <View key={calendar.id} style={styles.field}>
            <Text style={styles.bodyText}>{calendar.name}</Text>
            <View style={styles.wrap}>
              <Button reduce={reduce} label="未割り当て" accessibilityLabel={`${calendarNames[index]}を未割り当てにする`} selected={!assigned} disabled={busy}
                onPress={() => void save(previous => unassignCalendar(previous, calendar.id))} />
              {data.people.map((person, personIndex) => (
                <Button key={person.id} reduce={reduce} label={person.name} accessibilityLabel={`${calendarNames[index]}を${personNames[personIndex]}に割り当てる`} selected={assigned === person.id}
                  disabled={busy} onPress={() => void save(previous => assignCalendar(previous, calendar, person.id))} />
              ))}
            </View>
          </View>
        );
      })}
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>Google カレンダーが一覧に出ないとき</Text>
        <Text style={styles.sub}>1. iPhoneの「設定」で、Googleアカウントのカレンダーをオンにする。</Text>
        <Text style={styles.sub}>2. 家族と共有しているカレンダーや追加で作ったカレンダーは、Googleの同期設定のページで選ぶ。</Text>
        <Text style={styles.sub}>3. 標準のカレンダーアプリで、表示のチェックを確かめる。</Text>
      </View>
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
