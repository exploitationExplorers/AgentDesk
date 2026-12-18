import { beforeEach, expect, it, vi } from "vite-plus/test";
import config from "../app.json";
import type { TeamConnection } from "../src/team/team-client";
import {
  approvalFromNotification,
  registerTeamNotifications,
} from "../src/team/team-notifications";

const native = vi.hoisted(() => ({
  platform: { OS: "android" },
  constants: { easConfig: { projectId: "test-project" } },
  createChannel: vi.fn(),
  getPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getToken: vi.fn(),
}));

vi.mock("react-native", () => ({ Platform: native.platform }));
vi.mock("expo-constants", () => ({ default: native.constants }));
vi.mock("expo-localization", () => ({ getLocales: () => [{ languageCode: "zh" }] }));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  DEFAULT_ACTION_IDENTIFIER: "default-action",
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: native.createChannel,
  getPermissionsAsync: native.getPermissions,
  requestPermissionsAsync: native.requestPermissions,
  getExpoPushTokenAsync: native.getToken,
}));

const connection: TeamConnection = {
  origin: "https://team.example.com",
  token: "test-credential",
  roomId: "room-1",
  memberId: "member-1",
  roomName: "Example project",
  deviceId: "device-1",
};

beforeEach(() => {
  vi.resetAllMocks();
  native.platform.OS = "android";
  native.constants.easConfig.projectId = "test-project";
  native.getPermissions.mockResolvedValue({ granted: false });
  native.requestPermissions.mockResolvedValue({ granted: true });
  native.getToken.mockResolvedValue({ data: "test-push-token" });
});

it("creates the configured Android channel before requesting permission or registering a token", async () => {
  const register = vi.fn();
  await registerTeamNotifications(connection, register);

  expect(native.createChannel).toHaveBeenCalledWith("operations-approvals", {
    name: "运营审批",
    importance: 3,
  });
  expect(config.expo.plugins).toContainEqual([
    "expo-notifications",
    { defaultChannel: native.createChannel.mock.calls[0]?.[0] },
  ]);
  expect(native.createChannel).toHaveBeenCalledBefore(native.getPermissions);
  expect(native.requestPermissions).toHaveBeenCalledBefore(native.getToken);
  expect(native.getToken).toHaveBeenCalledWith({ projectId: "test-project" });
  expect(register).toHaveBeenCalledWith({ token: "test-push-token", platform: "android" });
});

it("does not request a token when iOS denies notification permission", async () => {
  native.platform.OS = "ios";
  native.requestPermissions.mockResolvedValue({ granted: false });
  const register = vi.fn();
  await registerTeamNotifications(connection, register);

  expect(native.createChannel).not.toHaveBeenCalled();
  expect(native.requestPermissions).toHaveBeenCalledOnce();
  expect(native.getToken).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
});

it("does not prompt when the build has no Expo project ID", async () => {
  native.constants.easConfig.projectId = "";
  const register = vi.fn();
  await registerTeamNotifications(connection, register);

  expect(native.getPermissions).not.toHaveBeenCalled();
  expect(register).not.toHaveBeenCalled();
});

it("uses only validated approval IDs from a default notification tap", () => {
  const target = {
    roomId: "00000000-0000-4000-8000-000000000001",
    approvalId: "00000000-0000-4000-8000-000000000002",
  };
  const data = { ...target, url: "https://example.com/unrelated" };
  expect(approvalFromNotification("default-action", data)).toEqual(target);
  expect(approvalFromNotification("default-action", { url: data.url })).toBeUndefined();
  expect(
    approvalFromNotification("default-action", { ...data, approvalId: "other" }),
  ).toBeUndefined();
  expect(approvalFromNotification("dismiss", data)).toBeUndefined();
});
