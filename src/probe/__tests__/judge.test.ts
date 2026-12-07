import {
  ARRIVAL_GRACE_MS,
  FOREGROUND_CASES,
  findShapes,
  judgeArrivals,
  judgeBackup,
  judgeCalendars,
  judgeEnvironment,
  judgeFixedId,
  judgeForeground,
  judgeIdentity,
  judgeShapes,
  looksLikeGoogle,
  shapeOf,
} from '../judge';

const d = (day: number, h: number, m = 0, s = 0) => new Date(2026, 11, day, h, m, s);

describe('1・2点目', () => {
  it('開発用サーバーの番地があれば通る', () => {
    expect(judgeEnvironment('192.168.1.5:8081').status).toBe('pass');
    expect(judgeEnvironment(null).status).toBe('fail');
  });

  it('Google は名前か、iCloud 以外の CalDAV でメールの形の名前で見分ける', () => {
    expect(looksLikeGoogle({ sourceName: 'Gmail', sourceType: 'caldav' })).toBe(true);
    expect(looksLikeGoogle({ sourceName: 'someone@example.com', sourceType: 'caldav' })).toBe(true);
    expect(looksLikeGoogle({ sourceName: 'iCloud', sourceType: 'caldav' })).toBe(false);
    expect(looksLikeGoogle({ sourceName: 'デフォルト', sourceType: 'local' })).toBe(false);
  });

  it('Google があり、共有も並ぶと答えたら通る。答える前は要確認', () => {
    const list = [
      { sourceName: 'iCloud', sourceType: 'caldav' },
      { sourceName: 'Gmail', sourceType: 'caldav' },
    ];
    expect(judgeCalendars(list, null).status).toBe('check');
    expect(judgeCalendars(list, true).status).toBe('pass');
    expect(judgeCalendars(list, false).status).toBe('fail');
    expect(judgeCalendars([list[0]], true).status).toBe('fail');
    expect(judgeCalendars([], null).status).toBe('fail');
  });
});

describe('3点目：予定の形', () => {
  const allDay1 = { id: 'a1', allDay: true, start: d(1, 0), end: d(1, 23, 59, 59) };
  const allDay2 = { id: 'a2', allDay: true, start: d(1, 0), end: d(2, 23, 59, 59) };
  const overnight = { id: 'o', allDay: false, start: d(1, 23), end: d(2, 1) };
  const timed = { id: 't', allDay: false, start: d(1, 10), end: d(1, 11) };
  const untilMidnight = { id: 'm', allDay: false, start: d(1, 22), end: d(2, 0) };

  it('4つの形に分ける。0:00ちょうどに終わる予定は日をまたがない', () => {
    expect([allDay1, allDay2, overnight, timed, untilMidnight].map(shapeOf)).toEqual([
      'allDay1',
      'allDay2',
      'overnight',
      'timed',
      'timed',
    ]);
  });

  it('次の日にも出るか、終日の終わりの形を記録し、4つそろえば通る', () => {
    const found = findShapes([allDay1, allDay2, overnight, timed], [allDay2, overnight]);
    const byShape = Object.fromEntries(found.map((f) => [f.shape, f]));
    expect(byShape.allDay2.inNextDay).toBe(true);
    expect(byShape.allDay1.inNextDay).toBe(false);
    expect(byShape.allDay1.endForm).toBe('終わりの日の 23:59');
    expect(byShape.timed.endForm).toBeNull();
    expect(judgeShapes(found).status).toBe('pass');
  });

  it('終日の終わりが次の日の 0:00 で返る形も見分ける', () => {
    const f = findShapes([{ id: 'x', allDay: true, start: d(1, 0), end: d(2, 0) }], []);
    expect(f[0].shape).toBe('allDay1');
    expect(f[0].endForm).toBe('終わりの日の次の日の 0:00');
  });

  it('足りない形があれば要確認', () => {
    const v = judgeShapes(findShapes([timed], []));
    expect(v.status).toBe('check');
    expect(v.detail).toContain('2日にわたる終日の予定');
  });
});

describe('4点目：識別子', () => {
  const base = { unchanged: [], moved: [], gone: [], added: [] };
  it('時刻だけ変わったら通る。消えた識別子があれば崩れた。動いたものが無ければ要確認', () => {
    const moved = { id: 'a', title: 'x', before: ['1'], after: ['2'] };
    expect(judgeIdentity({ ...base, moved: [moved] }).status).toBe('pass');
    expect(judgeIdentity({ ...base, gone: [{ id: 'a', title: 'x', before: ['1'] }] }).status).toBe('fail');
    expect(judgeIdentity({ ...base, unchanged: ['a'] }).status).toBe('check');
  });
});

describe('5点目：終了・再起動の後の通知', () => {
  const due = 1_000_000;
  const xs = [
    { identifier: 'keep', shouldArrive: true, dueAt: due },
    { identifier: 'cancel', shouldArrive: false, dueAt: due },
  ];
  const after = due + ARRIVAL_GRACE_MS + 1;

  it('届くはずだけが届けば通る', () => {
    expect(judgeArrivals(xs, new Set(['keep']), new Set(), after).status).toBe('pass');
  });
  it('届くはずをアプリを開いている間に受けたら、確かめにならないので要確認', () => {
    const v = judgeArrivals(xs, new Set(['keep']), new Set(), after, new Set(['keep']));
    expect(v.status).toBe('check');
    expect(v.detail).toContain('開いている間');
  });
  it('開いている間に受けても、取り消した通知が届いたなら崩れた', () => {
    expect(judgeArrivals(xs, new Set(['keep', 'cancel']), new Set(), after, new Set(['keep'])).status).toBe('fail');
  });
  it('取り消した通知が届いたら崩れた', () => {
    expect(judgeArrivals(xs, new Set(['keep', 'cancel']), new Set(), after).status).toBe('fail');
  });
  it('届くはずが届かず予約が残っていたら崩れた', () => {
    const v = judgeArrivals(xs, new Set(), new Set(['keep']), after);
    expect(v.status).toBe('fail');
    expect(v.detail).toContain('予約が残ったまま');
  });
  it('時刻前は待ち。仕掛けていなければ要確認', () => {
    expect(judgeArrivals(xs, new Set(), new Set(['keep']), due - 1).status).toBe('wait');
    expect(judgeArrivals([], new Set(), new Set(), after).status).toBe('check');
  });
});

describe('6点目：識別子を指定した予約', () => {
  const second = { at: 5000, seconds: 360 };
  it('一覧に1件だけ、後の時刻で残っていれば通る', () => {
    expect(judgeFixedId('f', ['f', 'f'], second, [{ identifier: 'f', at: 5000 }]).status).toBe('pass');
  });
  it('iOS の形（時刻なし、秒数だけ）でも、後の秒数なら通る', () => {
    expect(judgeFixedId('f', ['f', 'f'], second, [{ identifier: 'f', at: null, seconds: 359.98 }]).status).toBe('pass');
    expect(judgeFixedId('f', ['f', 'f'], second, [{ identifier: 'f', at: null, seconds: 299.99 }]).status).toBe('fail');
  });
  it('時刻も秒数も読めなければ要確認', () => {
    expect(judgeFixedId('f', ['f', 'f'], second, [{ identifier: 'f', at: null }]).status).toBe('check');
  });
  it('2件残る、前の時刻のまま、返った識別子が違う、はどれも崩れた', () => {
    expect(judgeFixedId('f', ['f', 'f'], second, [{ identifier: 'f', at: 5000 }, { identifier: 'f', at: 1000 }]).status).toBe('fail');
    expect(judgeFixedId('f', ['f', 'f'], second, [{ identifier: 'f', at: 1000 }]).status).toBe('fail');
    expect(judgeFixedId('f', ['f', 'z'], second, [{ identifier: 'f', at: 5000 }]).status).toBe('fail');
  });
});

describe('7点目：開いている間の通知', () => {
  const asSet = FOREGROUND_CASES.map((c) => ({ ...c, sawBanner: c.banner, heardSound: c.sound && !c.silentSwitch }));
  it('全部答えるまでは待ち', () => {
    expect(judgeForeground(asSet.slice(0, 2)).status).toBe('wait');
  });
  it('設定どおりなら通る。消音スイッチの回は音を問わない', () => {
    expect(judgeForeground(asSet).status).toBe('pass');
  });
  it('帯を出す設定で帯が出なければ要確認', () => {
    const off = asSet.map((a, i) => (i === 0 ? { ...a, sawBanner: false } : a));
    expect(judgeForeground(off).status).toBe('check');
  });
});

describe('8点目：保存の場所', () => {
  it('バックアップに入る場所で読み戻せれば通る', () => {
    expect(judgeBackup('included', '/x/Documents/SQLite/probe.db', true).status).toBe('pass');
    expect(judgeBackup('included', '/x/Documents/SQLite/probe.db', false).status).toBe('fail');
    expect(judgeBackup('excluded', '/x/Library/Caches/probe.db', true).status).toBe('fail');
    expect(judgeBackup('unknown', '/x/probe.db', true).status).toBe('check');
  });
});
