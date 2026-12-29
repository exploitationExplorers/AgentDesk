import { ErrorCode, FeedRadar, RadarWeekly, type RadarWatch } from "@agentdesk/shared";
import { ApiError, http } from "../../lib/http";

const path = "/feed/radar";
export const radarApi = {
  read: async () => FeedRadar.parse(await http.get<unknown>(path)),
  trending: async () => RadarWeekly.parse(await http.get<unknown>(path + "/trending")),
  weekly: async () => RadarWeekly.parse(await http.get<unknown>(path + "/weekly")),
  refresh: async () => FeedRadar.parse(await http.post<unknown>(path + "/refresh")),
  watch: async (input: RadarWatch) =>
    FeedRadar.parse(await http.put<unknown>(path + "/watch", input)),
};

export function radarError(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.code) {
      case ErrorCode.RateLimited:
        return "issues.rate";
      case ErrorCode.NotFound:
        return "issues.missing";
      case ErrorCode.Conflict:
        return "issues.limit";
      case ErrorCode.IntegrationFailed:
        return "issues.github";
    }
  }
  return "issues.connection";
}
