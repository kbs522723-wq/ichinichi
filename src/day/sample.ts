import { localDate, offsetDay } from './dates';
import { type CalendarEvent, type DayData, type Meal, type Recipe, defaultSettings, mealKey } from './model';

const recipe: Recipe = {
  ingredients: [['さば', '2切れ'], ['じゃがいも', '2個'], ['レモン', '1/2個'], ['オリーブ油', '大さじ1']],
  steps: [
    'じゃがいもを薄く切り、油を引いたフライパンで両面を焼く。',
    'さばを皮目から焼き、裏返して中まで火を通す。',
    '皿に盛り、レモンを添える。',
  ],
  minutes: 25,
};

export function sampleItems(today: string, prefix = ''): Pick<DayData, 'routines' | 'versions' | 'bagItems'> {
  const templates: DayData['versions'] = [
    { routineId: 'curtains', startsOn: today, title: 'カーテンを開ける', kind: 'routine', time: { mode: 'exact', minute: 425 } },
    { routineId: 'getting-ready', startsOn: today, title: '出かける支度', kind: 'routine', time: { mode: 'relative', before: 45 }, timer: 15 },
    { routineId: 'water', startsOn: today, title: 'ハーブに水をやる', kind: 'chore', time: { mode: 'band', band: '夜' }, duration: 5 },
    { routineId: 'laundry', startsOn: today, title: 'タオルをたたむ', kind: 'chore', time: { mode: 'band', band: '夜' }, timer: 10 },
  ];
  const versions = templates.map(version => ({ ...version, routineId: prefix + version.routineId }));
  return {
    routines: versions.map(({ routineId }, order) => ({ id: routineId, order, sample: true })),
    versions,
    bagItems: ['鍵', '定期券', '折りたたみ傘', 'ハンカチ', 'イヤホン'].map((title, order) => ({
      id: `${prefix}sample-${order}`, title, order, sample: true,
    })),
  };
}

function emptyData(): DayData {
  return {
    people: [{ id: 'self', name: '自分', self: true, color: '#285b45' }],
    routines: [], versions: [], bagItems: [],
    assignments: [], records: {}, meals: {}, bags: {}, timer: null,
    dayItems: {}, settings: defaultSettings(),
  };
}

export function clearedData(): DayData {
  const data = emptyData();
  data.settings.onboardingComplete = true;
  return data;
}

export function starterData(today: string): DayData {
  return { ...emptyData(), ...sampleItems(today) };
}

export function demoData(today: string): DayData {
  const data = starterData(today);
  const meals: Meal[] = [
    { day: today, slot: '朝食', time: { mode: 'approx', minute: 450 }, dishes: ['りんごのオートミール'] },
    { day: today, slot: '昼食', time: { mode: 'exact', minute: 735 }, dishes: ['きのこのおにぎり'] },
    { day: today, slot: '夕食', time: { mode: 'exact', minute: 1110 }, dishes: ['さばのレモン焼き', '焼きじゃがいも'], prepMinutes: 25, recipe },
    { day: offsetDay(today, 1), slot: '夕食', time: { mode: 'band', band: '夜' }, dishes: ['豆腐のそぼろ丼'] },
  ];
  return {
    ...data,
    people: [
      ...data.people,
      { id: 'mugi', name: 'むぎ', self: false, color: '#688375' },
    ],
    meals: Object.fromEntries(meals.map(meal => [mealKey(meal.day, meal.slot), meal])),
  };
}

export function sampleEvents(day: string, today: string): CalendarEvent[] {
  function event(id: string, personId: string, title: string, start: number, end: number): CalendarEvent {
    function stamp(minute: number) {
      const date = localDate(day);
      date.setHours(0, minute);
      return date.getTime();
    }
    return { id: `${day}/${id}`, personId, title, start: stamp(start), end: stamp(end), allDay: false };
  }
  if (day === today) {
    return [
      event('library', 'self', '図書館で本を返す', 570, 600),
      event('market', 'self', '青空市へ行く', 870, 930),
      event('ceramics', 'mugi', '陶芸教室', 645, 720),
    ];
  }
  if (day === offsetDay(today, 1)) return [event('bread', 'self', 'パン屋で受け取る', 660, 690)];
  if (day === offsetDay(today, 3)) return [event('station', 'mugi', '駅で待ち合わせ', 960, 980)];
  return [];
}
