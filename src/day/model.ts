export type Band = '朝' | '昼' | '夜';
export type Time = { mode: 'exact' | 'approx'; minute: number } | { mode: 'band'; band: Band };
export type RoutineTime = Time | { mode: 'relative'; before: number };
export type Minutes = 10 | 15 | 20 | 30;

export type Person = { id: string; name: string; self: boolean; color: string };
export type Assignment = { calendarId: string; name: string; personId: string };
export type CalendarEvent = {
  id: string; personId: string; title: string; start: number; end: number; allDay: boolean;
};

export type Routine = { id: string; order: number; endsOn?: string; sample: boolean };
export type RoutineVersion = {
  routineId: string; startsOn: string; title: string; kind: 'routine' | 'chore'; time: RoutineTime;
  weekdays?: number[]; duration?: number; timer?: Minutes;
};
export type DayChange = { title?: string; time?: Time; note?: string };
export type DayRecord = {
  day: string; routineId: string; fixedTime: Time; fixedBasis?: number;
  change: DayChange; skipped?: boolean; completedAt?: number;
};

export type MealSlot = '朝食' | '昼食' | '夕食';
export type Recipe = {
  ingredients: [string, string][]; steps: string[]; minutes?: number; note?: string; source?: string;
};
export type Meal = {
  day: string; slot: MealSlot; time: Time; dishes: string[]; prepMinutes?: number;
  note?: string; recipe?: Recipe; prepCompletedAt?: number;
};

export type DayItem = {
  id: string; day: string; title: string; kind: RoutineVersion['kind']; time: Time;
  order: number; duration?: number; timer?: Minutes; note?: string; completedAt?: number;
};

export type AppSettings = {
  mealSlots: Record<MealSlot, { enabled: boolean; time: Time }>;
  bagLeadMinutes: number;
  onboardingComplete: boolean;
};

export function defaultSettings(): AppSettings {
  return {
    mealSlots: {
      朝食: { enabled: true, time: { mode: 'exact', minute: 450 } },
      昼食: { enabled: true, time: { mode: 'exact', minute: 720 } },
      夕食: { enabled: true, time: { mode: 'exact', minute: 1110 } },
    },
    bagLeadMinutes: 10,
    onboardingComplete: false,
  };
}

export type BagItem = { id: string; title: string; order: number; sample: boolean };
export type BagRecord = {
  day: string; event: { id: string; title: string; minute: number }; fixedTime: Time;
  items?: BagItem[]; checked: string[]; completedAt?: number; skipped?: boolean;
};

export type Timer = {
  day: string; rowId: string; minutes: Minutes; updatedAt: number; mode: 'countdown' | 'stopwatch';
} & (
  | { status: 'idle' }
  | { status: 'running'; mode: 'countdown'; endsAt: number; notificationId: string }
  | { status: 'running'; mode: 'stopwatch' }
  | { status: 'paused'; mode: 'countdown'; remainingMs: number }
  | { status: 'finished'; mode: 'countdown' }
);

export type DayData = {
  people: Person[]; assignments: Assignment[]; routines: Routine[]; versions: RoutineVersion[];
  records: Record<string, DayRecord>; meals: Record<string, Meal>; bagItems: BagItem[];
  bags: Record<string, BagRecord>; timer: Timer | null;
  dayItems: Record<string, DayItem>; settings: AppSettings;
};

export type TimelineRow = { id: string; title: string; time: Time; order: number; note?: string } & (
  | { kind: 'event'; event: CalendarEvent }
  | { kind: 'routine'; routineId: string; chore: boolean; basis?: number; duration?: number;
      timer?: Minutes; change?: DayChange; completedAt?: number; skipped?: boolean }
  | { kind: 'meal'; meal: Meal; showRecipe: boolean }
  | { kind: 'prep'; meal: Meal; showRecipe: boolean; completedAt?: number }
  | { kind: 'bag'; record: BagRecord; items: BagItem[]; basis?: number; missing: boolean;
      completedAt?: number; skipped?: boolean }
);

export const recordKey = (day: string, id: string) => `${day}/${id}`;
export const mealKey = recordKey;

export function hasChange(change?: DayChange): boolean {
  return !!change && Object.keys(change).length > 0;
}
