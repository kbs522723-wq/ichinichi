import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { TimerNotifications } from './timerSync';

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
  if (!allowsNotifications(permission) && permission.canAskAgain) await Notifications.requestPermissionsAsync();
}

function allowsNotifications(permission: Notifications.NotificationPermissionsStatus) {
  return permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

export async function cancelAllReservations() {
  if (Platform.OS === 'ios') await Notifications.cancelAllScheduledNotificationsAsync();
}

export async function dismissDelivered() {
  if (Platform.OS === 'ios') await Notifications.dismissAllNotificationsAsync();
}

export const timerNotifications: TimerNotifications = {
  async allowed() {
    return Platform.OS === 'ios' && allowsNotifications(await Notifications.getPermissionsAsync());
  },
  async identifiers() {
    if (Platform.OS !== 'ios') return [];
    return (await Notifications.getAllScheduledNotificationsAsync()).map(item => item.identifier);
  },
  cancel: id => Notifications.cancelScheduledNotificationAsync(id),
  async schedule({ notificationId, endsAt }, title) {
    await Notifications.scheduleNotificationAsync({
      identifier: notificationId,
      content: { title: 'タイマー終了', body: title, sound: true },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: endsAt },
    });
  },
};
