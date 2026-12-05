import { Stack, useRootNavigationState, useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import { useEffect } from "react";
import { approvalFromNotification } from "../src/team/team-notifications";

export default function RootLayout() {
  const router = useRouter();
  const navigationKey = useRootNavigationState()?.key;
  const notification = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!navigationKey || !notification) return;
    const target = approvalFromNotification(
      notification.actionIdentifier,
      notification.notification.request.content.data,
    );
    Notifications.clearLastNotificationResponse();
    if (target) router.navigate({ pathname: "/approval", params: target });
  }, [navigationKey, notification, router]);
  return <Stack screenOptions={{ headerShown: false }} />;
}
