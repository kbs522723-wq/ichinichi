import { pad } from './dates';
import type { Minutes, Timer } from './model';

export function timerMs(timer: Timer | null, now: number, minutes: Minutes): number {
  if (!timer) return minutes * 60_000;
  if (timer.status === 'idle') return timer.mode === 'stopwatch' ? 0 : timer.minutes * 60_000;
  if (timer.status === 'finished') return 0;
  if (timer.status === 'paused') return timer.remainingMs;
  if (timer.mode === 'stopwatch') return Math.max(0, now - timer.updatedAt);
  return Math.max(0, timer.endsAt - now);
}

export function timerText(ms: number, stopwatch: boolean): string {
  const seconds = stopwatch ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}

type Target = Pick<Timer, 'day' | 'rowId'>;

function sameTarget(timer: Timer, target: Target) {
  return timer.day === target.day && timer.rowId === target.rowId;
}

function idleTimer({ day, rowId, mode, minutes }: Timer, now: number): Extract<Timer, { status: 'idle' }> {
  return { day, rowId, mode, minutes, status: 'idle', updatedAt: now };
}

export function stopTimer(timer: Timer | null, reason: 'reset' | 'dismiss' | 'clear-data', now: number): Timer | null {
  if (reason === 'clear-data') return null;
  if (reason === 'dismiss' && timer?.status !== 'finished') return timer;
  return timer && timer.status !== 'idle' ? idleTimer(timer, now) : timer;
}

export function changeTimerMode(timer: Timer | null, target: Target, mode: Timer['mode'], now: number): Timer | null {
  if (!timer || timer.status === 'idle' || !sameTarget(timer, target) || timer.mode === mode) return timer;
  return { ...idleTimer(timer, now), mode };
}

export function selectTimerLength(timer: Timer | null, target: Target, minutes: Minutes, now: number): Timer | null {
  if (!timer || !sameTarget(timer, target) || (timer.status !== 'idle' && timer.status !== 'finished')) return timer;
  return { ...idleTimer(timer, now), minutes };
}

export function needsTimerSwitchConfirmation(timer: Timer | null, target: Target): boolean {
  return !!timer && (timer.status === 'running' || timer.status === 'paused') && !sameTarget(timer, target);
}

export function notificationIdFor(rowId: string, endsAt: number): string {
  return `timer-${rowId}-${endsAt}`;
}

export const staleTimerMs = 12 * 60 * 60_000;

export function reconcileTimer(timer: Timer | null, now: number): Timer | null {
  if (!timer || timer.status === 'finished' || timer.status === 'idle') return timer;
  if (timer.status === 'running' && timer.mode === 'countdown') {
    if (timer.endsAt > now) return timer;
    const { day, rowId, minutes } = timer;
    return { day, rowId, minutes, mode: 'countdown', status: 'finished', updatedAt: now };
  }
  return now - timer.updatedAt > staleTimerMs ? idleTimer(timer, now) : timer;
}

export function startTimer(day: string, rowId: string, minutes: Minutes, mode: Timer['mode'], now: number): Timer {
  const base = { day, rowId, minutes, updatedAt: now, status: 'running' as const };
  if (mode === 'stopwatch') return { ...base, mode };
  const endsAt = now + minutes * 60_000;
  return { ...base, mode, endsAt, notificationId: notificationIdFor(rowId, endsAt) };
}

export function pauseTimer(timer: Timer | null, now: number): Timer | null {
  if (timer?.status !== 'running' || timer.mode !== 'countdown') return timer;
  if (timer.endsAt <= now) return reconcileTimer(timer, now);
  const { day, rowId, minutes, mode } = timer;
  return { day, rowId, minutes, mode, updatedAt: now, status: 'paused', remainingMs: timer.endsAt - now };
}

export function resumeTimer(timer: Timer | null, now: number): Timer | null {
  if (timer?.status !== 'paused') return timer;
  const { day, rowId, minutes, mode } = timer;
  const endsAt = now + timer.remainingMs;
  return { day, rowId, minutes, mode, updatedAt: now, status: 'running', endsAt, notificationId: notificationIdFor(rowId, endsAt) };
}

export function pauseOrResume(timer: Timer | null, now: number): Timer | null {
  return timer?.status === 'paused' ? resumeTimer(timer, now) : pauseTimer(timer, now);
}

export function normalizeNotificationId(timer: Timer | null): Timer | null {
  if (timer?.status !== 'running' || timer.mode !== 'countdown') return timer;
  const notificationId = notificationIdFor(timer.rowId, timer.endsAt);
  return timer.notificationId === notificationId ? timer : { ...timer, notificationId };
}

export type TimerReservation = { notificationId: string; endsAt: number };

export function desiredReservation(timer: Timer | null, now: number, allowed: boolean): TimerReservation | null {
  return allowed && timer?.status === 'running' && timer.mode === 'countdown' && timer.endsAt > now
    ? { notificationId: timer.notificationId, endsAt: timer.endsAt } : null;
}

export function planReservations(desired: TimerReservation | null, identifiers: string[]) {
  const owned = identifiers.filter(id => id.startsWith('timer-') || id.startsWith('ichinichi-timer-'));
  if (desired && owned.length === 1 && owned[0] === desired.notificationId) {
    return { cancel: [], schedule: null };
  }
  return { cancel: owned, schedule: desired };
}
