import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { Platform } from "react-native";
import type { TeamConnection } from "./team-client";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

export async function requestTeamNotificationAccess(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

export function expoProjectId(): string | undefined {
  return Constants.expoConfig?.extra?.eas?.projectId;
}

export async function registerTeamNotifications(
  connection: TeamConnection,
  register: (input: { token: string; platform: "ios" | "android" | "web" }) => Promise<void>,
): Promise<void> {
  if (!connection.deviceId || !(await requestTeamNotificationAccess())) return;
  const pushToken = await Notifications.getExpoPushTokenAsync(
    expoProjectId() ? { projectId: expoProjectId() } : undefined,
  );
  await register({
    token: pushToken.data,
    platform: Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web",
  });
}
