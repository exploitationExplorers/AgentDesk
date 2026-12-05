import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { getLocales } from "expo-localization";
import { Platform } from "react-native";
import { teamTranslation } from "../i18n/team-translation";
import { parseTeamApprovalTarget } from "./team-approval-target";
import type { TeamConnection } from "./team-client";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

export function approvalFromNotification(actionIdentifier: string, data: unknown) {
  if (actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
    return parseTeamApprovalTarget(data);
  }
  return undefined;
}

async function requestTeamNotificationAccess(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

function expoProjectId(): string | undefined {
  const projectId: unknown =
    Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  return typeof projectId === "string" && projectId.trim() ? projectId.trim() : undefined;
}

export async function registerTeamNotifications(
  connection: TeamConnection,
  register: (input: { token: string; platform: "ios" | "android" | "web" }) => Promise<void>,
): Promise<void> {
  const platform = Platform.OS;
  if (!connection.deviceId || (platform !== "ios" && platform !== "android")) return;
  const projectId = expoProjectId();
  if (!projectId) return;
  if (platform === "android") {
    // Android 13 requires a notification channel before it can prompt for permission.
    const labels = teamTranslation(getLocales()[0]?.languageCode);
    await Notifications.setNotificationChannelAsync("operations-approvals", {
      name: labels.approvalNotificationChannel,
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  if (!(await requestTeamNotificationAccess())) return;
  const pushToken = await Notifications.getExpoPushTokenAsync({ projectId });
  await register({ token: pushToken.data, platform });
}
