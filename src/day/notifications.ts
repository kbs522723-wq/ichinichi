import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { Timer } from './model';

const prefix = 'ichinichi-timer-';

export function installNotificationHandler() {
  if (Platform.OS !== 'ios') return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
    }),
  });
}

export async function askForTimerNotifications(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) await Notifications.requestPermissionsAsync();
}

export async function syncTimerNotification(timer: Timer | null, title: string): Promise<void> {
  if (Platform.OS !== 'ios') return;
  const permission = await Notifications.getPermissionsAsync();
  const granted = permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
  const active = timer?.status === 'running' && timer.mode === 'countdown' && timer.endsAt > Date.now() && granted
    ? timer : null;
  const pending = (await Notifications.getAllScheduledNotificationsAsync()).filter(item => item.identifier.startsWith(prefix));
  if (active && pending.length === 1 && pending[0].identifier === active.notificationId) return;
  for (const notification of pending) await Notifications.cancelScheduledNotificationAsync(notification.identifier);
  if (!active || active.endsAt <= Date.now()) return;
  await Notifications.scheduleNotificationAsync({
    identifier: active.notificationId,
    content: { title: 'タイマー終了', body: title, sound: true },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: active.endsAt },
  });
}
