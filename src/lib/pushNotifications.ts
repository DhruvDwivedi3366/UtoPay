export interface PushNotificationState {
  permission: NotificationPermission | 'default';
  supported: boolean;
}

export async function requestPushNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return 'denied';
  }
}

export function showWalletPushNotification(title: string, options?: NotificationOptions): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then((reg) => {
        reg.showNotification(title, {
          icon: '/favicon.ico',
          badge: '/favicon.ico',
          tag: 'u2pay-wallet-notification',
          ...options,
        });
      }).catch(() => {
        new Notification(title, {
          icon: '/favicon.ico',
          ...options,
        });
      });
    } else {
      new Notification(title, {
        icon: '/favicon.ico',
        ...options,
      });
    }
  } catch (err) {
    console.warn('Failed to display browser push notification:', err);
  }
}
