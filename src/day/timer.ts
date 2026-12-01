import { pad } from './dates';
import type { Minutes, Timer } from './model';

export function timerMs(timer: Timer | null, now: number, minutes: Minutes): number {
  if (!timer) return minutes * 60_000;
  if (timer.status === 'finished') return 0;
  if (timer.status === 'paused') return timer.remainingMs;
  if (timer.mode === 'stopwatch') return Math.max(0, now - timer.updatedAt);
  return Math.max(0, timer.endsAt - now);
}

export function timerText(ms: number, stopwatch: boolean): string {
  const seconds = stopwatch ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

export function reconcileTimer(timer: Timer | null, now: number): Timer | null {
  if (!timer || timer.status === 'finished') return timer;
  if (timer.status === 'running' && timer.mode === 'countdown') {
    if (timer.endsAt > now) return timer;
    const { day, rowId, minutes } = timer;
    return { day, rowId, minutes, mode: 'countdown', status: 'finished', updatedAt: now };
  }
  return now - timer.updatedAt >= 12 * 60 * 60_000 ? null : timer;
}

export function startTimer(day: string, rowId: string, minutes: Minutes, mode: Timer['mode'], now: number): Timer {
  const base = { day, rowId, minutes, updatedAt: now, status: 'running' as const };
  if (mode === 'stopwatch') return { ...base, mode };
  return { ...base, mode, endsAt: now + minutes * 60_000, notificationId: `ichinichi-timer-${now}` };
}

export function pauseOrResume(timer: Timer | null, now: number): Timer | null {
  if (!timer || timer.mode !== 'countdown') return timer;
  const { day, rowId, minutes, mode } = timer;
  const base = { day, rowId, minutes, mode, updatedAt: now };
  if (timer.status === 'paused') {
    return { ...base, status: 'running', endsAt: now + timer.remainingMs, notificationId: `ichinichi-timer-${now}` };
  }
  if (timer.status !== 'running' || timer.endsAt <= now) return reconcileTimer(timer, now);
  return { ...base, status: 'paused', remainingMs: timer.endsAt - now };
}
