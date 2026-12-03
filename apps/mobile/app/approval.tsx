import { Redirect, useLocalSearchParams } from "expo-router";
import { parseTeamApprovalTarget } from "../src/team/team-approval-target";

export default function ApprovalLink() {
  const target = parseTeamApprovalTarget(useLocalSearchParams());
  return <Redirect href={target ? { pathname: "/", params: target } : "/"} />;
}
