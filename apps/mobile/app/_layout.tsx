import { Stack } from "expo-router";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { useEffect } from "react";

import "../src/team/team-notifications";

export default function RootLayout() {
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const url = response.notification.request.content.data.url;
      if (typeof url === "string") void Linking.openURL(url);
    });
    return () => subscription.remove();
  }, []);
  return <Stack screenOptions={{ headerShown: false }} />;
}
