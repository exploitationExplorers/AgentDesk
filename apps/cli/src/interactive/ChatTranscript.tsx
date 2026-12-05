import { Static, Text } from "ink";
import ApprovalCard from "./ApprovalCard.js";
import { renderMarkdown } from "./markdown.js";
import StepRow from "./StepRow.js";
import { transcriptItems } from "./transcript.js";
import type { Turn } from "./types.js";
import Welcome, { type WelcomeProps } from "./Welcome.js";

interface ChatTranscriptProps {
  turns: Turn[];
  live: Turn | null;
  expanded: boolean;
  theme: NonNullable<WelcomeProps["theme"]>;
  welcome: Omit<WelcomeProps, "theme">;
}

export function ChatTranscript({ turns, live, expanded, theme, welcome }: ChatTranscriptProps) {
  return (
    <Static items={transcriptItems(turns, live)}>
      {(item, index) => {
        if (item.kind === "welcome") return <Welcome key="welcome" {...welcome} theme={theme} />;
        if (item.kind === "user")
          return (
            <Text key={index} color="blue">
              {"› "}
              {item.text}
            </Text>
          );
        if (item.kind === "step")
          return <StepRow key={index} step={item.step} expanded={expanded} theme={theme} />;
        if (item.kind === "approval")
          return <ApprovalCard key={index} {...item.step} theme={theme} />;
        if (item.kind === "note")
          return (
            <Text key={index} dimColor>
              {item.step.source === "classifier" ? "✦ " : "· "}
              {item.step.text}
            </Text>
          );
        if (item.kind === "answer")
          return <Text key={index}>{renderMarkdown(item.text, theme)}</Text>;
        return (
          <Text key={index} color="red">
            {item.text}
          </Text>
        );
      }}
    </Static>
  );
}
