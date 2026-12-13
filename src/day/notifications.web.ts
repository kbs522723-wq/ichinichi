import type { TimerNotifications } from './timerSync';

export function installNotificationHandler() {}
export async function askForTimerNotifications() {}
export async function cancelAllReservations() {}
export async function dismissDelivered() {}
export const timerNotifications: TimerNotifications = {
  allowed: async () => false,
  identifiers: async () => [],
  cancel: async () => {},
  schedule: async () => {},
};
