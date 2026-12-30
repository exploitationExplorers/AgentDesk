import type { TeamOperation } from "@agentdesk/shared";
import Feather from "@expo/vector-icons/Feather";
import { Pressable, Text, View } from "react-native";
import { useTeamTranslation } from "../i18n/team-translation";
import { colors, teamLayout as layout } from "./team-layout";
import type { useTeamApprovals } from "./use-team-approvals";

type Approvals = ReturnType<typeof useTeamApprovals>;

export function TeamApprovals({
  approvals,
  projectName,
  overview,
  onOpen,
}: {
  approvals: Approvals;
  projectName: string;
  overview: boolean;
  onOpen: (id?: string) => void;
}) {
  const copy = useTeamTranslation();
  const labels = copy.approvals;
  const targetName = (item: TeamOperation) =>
    item.tool === "project.goal.update"
      ? projectName
      : (item.preview.connector?.targetName ?? item.preview.targetId);
  const { snapshot, operationId, decision, setDecision } = approvals;
  const operation =
    snapshot.state === "ready"
      ? snapshot.operations.find((item) => item.id === operationId)
      : undefined;
  if (overview && snapshot.state === "ready" && !snapshot.operations.length) return null;
  return (
    <View style={[layout.section, !overview && layout.flex]}>
      {!overview &&
        (operationId ? (
          <Pressable
            accessibilityRole="button"
            disabled={Boolean(decision)}
            style={layout.actions}
            onPress={() => onOpen()}
          >
            <Feather name="arrow-left" size={18} color={colors.mint} />
            <Text style={layout.link}>{labels.all}</Text>
          </Pressable>
        ) : (
          <Text accessibilityRole="header" style={layout.title}>
            {labels.all}
          </Text>
        ))}
      {snapshot.state === "loading" && <Text style={layout.muted}>{labels.loading}</Text>}
      {snapshot.state === "error" && (
        <>
          <Text accessibilityRole="alert" style={layout.error}>
            {labels.error}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => approvals.open(operationId)}>
            <Text style={layout.link}>{labels.reload}</Text>
          </Pressable>
        </>
      )}
      {snapshot.state === "ready" && !snapshot.operations.length && (
        <Text style={layout.muted}>{labels.empty}</Text>
      )}
      {snapshot.state === "ready" &&
        !operationId &&
        snapshot.operations.slice(0, overview ? 1 : undefined).map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            onPress={() => onOpen(item.id)}
            style={[
              layout.actions,
              {
                padding: 16,
                borderWidth: 1,
                borderColor: "#483a30",
                borderRadius: 10,
                backgroundColor: "#201e1b",
              },
            ]}
          >
            <Feather name="shield" size={26} color={colors.orange} />
            <View style={layout.flex}>
              <Text style={[layout.muted, { color: colors.orange }]}>
                {overview ? copy.waiting : targetName(item)}
              </Text>
              <Text style={layout.heading}>{labels.tool[item.tool]}</Text>
            </View>
            <Feather name="chevron-right" color={colors.orange} size={19} />
          </Pressable>
        ))}
      {operation && (
        <>
          <Feather name="shield" size={42} color={colors.orange} />
          <Text style={layout.muted}>
            {operation.preview.connector?.environment ?? labels.project} · {targetName(operation)}
          </Text>
          <Text accessibilityRole="header" style={layout.title}>
            {labels.tool[operation.tool]}
          </Text>
          <View style={layout.row}>
            <Text style={layout.muted}>{labels.before}</Text>
            <Text selectable style={layout.text}>
              {operation.preview.before.value || labels.noValue}
            </Text>
          </View>
          <View style={layout.notice}>
            <Text style={layout.link}>{labels.after}</Text>
            <Text selectable style={layout.text}>
              {operation.preview.after || labels.noValue}
            </Text>
          </View>
          <View style={layout.flex} />
          {operation.status === "pending" ? (
            <View style={layout.actions}>
              {(["reject", "approve"] as const).map((action) => (
                <Pressable
                  key={action}
                  accessibilityRole="button"
                  disabled={Boolean(decision)}
                  onPress={() => setDecision(action)}
                  style={[
                    layout.button,
                    layout.flex,
                    action === "reject" && layout.secondary,
                    !!decision && layout.disabled,
                  ]}
                >
                  <Feather
                    name={action === "reject" ? "x" : "check"}
                    size={19}
                    color={action === "reject" ? colors.text : colors.ink}
                  />
                  <Text
                    style={[
                      layout.buttonText,
                      { flexShrink: 1 },
                      action === "reject" && { color: colors.text },
                    ]}
                  >
                    {labels[action]}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <Text accessibilityLiveRegion="polite" style={layout.link}>
              {labels.status[operation.status]}
            </Text>
          )}
        </>
      )}
    </View>
  );
}
