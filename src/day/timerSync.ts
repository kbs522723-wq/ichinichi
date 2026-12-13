import type { DayData } from './model';
import { desiredReservation, normalizeNotificationId, planReservations, reconcileTimer, type TimerReservation } from './timer';
import { getTimerName } from './timeline';

export type TimerNotifications = {
  allowed(): Promise<boolean>;
  identifiers(): Promise<string[]>;
  cancel(id: string): Promise<void>;
  schedule(reservation: TimerReservation, title: string): Promise<void>;
};

export type TimerSyncIO = {
  now(): number;
  read(): DayData | null;
  write(previous: DayData, next: DayData): Promise<void>;
  notifications: TimerNotifications;
  onError(operation: 'save' | 'schedule' | 'cancel'): void;
};

export function createDayQueue() {
  let tail = Promise.resolve();

  function enqueue<T>(work: (syncTimers: typeof sync) => Promise<T>): Promise<T> {
    const result = tail.then(() => work(sync));
    tail = result.then(() => {}, () => {});
    return result;
  }

  async function sync(io: TimerSyncIO) {
    const now = io.now();
    const previous = io.read();
    if (!previous) return;
    const timer = normalizeNotificationId(reconcileTimer(previous.timer, now));
    const data = timer === previous.timer ? previous : { ...previous, timer };
    if (data !== previous) {
      try {
        await io.write(previous, data);
      } catch {
        io.onError('save');
        return;
      }
    }

    const notifications = io.notifications;
    let desired = desiredReservation(timer, now, true);
    let failure: 'schedule' | 'cancel' | undefined;
    try {
      if (desired && !(await notifications.allowed())) desired = null;
      const plan = planReservations(desired, await notifications.identifiers());
      for (const id of plan.cancel) {
        try {
          await notifications.cancel(id);
        } catch {
          failure = 'cancel';
        }
      }
      if (plan.schedule) {
        const title = getTimerName(data);
        if (plan.schedule.endsAt <= io.now()) {
          void reconcile(io);
        } else {
          await notifications.schedule(plan.schedule, title);
        }
      }
    } catch {
      failure = desired ? 'schedule' : 'cancel';
    }
    if (failure) io.onError(failure);
  }

  function reconcile(io: TimerSyncIO) {
    return enqueue(() => sync(io));
  }

  function update(io: TimerSyncIO, change: (previous: DayData) => DayData, finishPending?: () => void) {
    return enqueue(async () => {
      try {
        const previous = io.read();
        if (!previous) return false;
        const next = change(previous);
        if (previous !== next) await io.write(previous, next);
      } catch {
        io.onError('save');
        return false;
      } finally {
        finishPending?.();
      }
      await sync(io);
      return true;
    });
  }

  return { enqueue, reconcile, update };
}
