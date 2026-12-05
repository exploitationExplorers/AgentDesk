import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { Conversation } from "@agentdesk/shared";
import { Box, Text, useApp, useInput, useStdout } from "ink";
import {
  apiRequest as defaultApiRequest,
  consumeSse as defaultConsumeSse,
  type ApiState,
} from "../client.js";
import { cliTranslation } from "../i18n/i18n.js";
import { ChatTranscript } from "./ChatTranscript.js";
import ConversationPicker from "./ConversationPicker.js";
import { createInitialSession, sessionReducer } from "./chat-reducer.js";
import InputBar from "./InputBar.js";
import LiveTurnView from "./LiveTurnView.js";
import StatusBar from "./StatusBar.js";
import { visibleLiveTurn } from "./transcript.js";
import type { WelcomeProps } from "./Welcome.js";
import { useApprovalInput } from "./useApprovalInput.js";
import { useLiveStepFocus } from "./useLiveStepFocus.js";
import { useInputHistory } from "./useInputHistory.js";
import type { HistoryMessage } from "./types.js";
import { useChatTurn, type ChatEventReader } from "./useChatTurn.js";
import CommandPanel from "./CommandPanel.js";
import SuggestionPanels from "./SuggestionPanels.js";
import {
  applyMention,
  mentionQuery,
  mentionSuggestions,
  type MentionableSkill,
} from "./mentions.js";
import { commandSuggestions } from "./slash-commands.js";
import { useSlashCommands } from "./useSlashCommands.js";

export interface AppProps extends WelcomeProps {
  state: ApiState;
  /** CLI data directory used to persist theme preferences. */
  home: string;
  conversationId?: string;
  initialMessages?: HistoryMessage[];
  workspace?: string;
  theme: NonNullable<WelcomeProps["theme"]>;
  apiRequest?: typeof defaultApiRequest;
  consumeSse?: ChatEventReader;
}

function terminalRows(stdout: NodeJS.WritableStream): number {
  return "rows" in stdout && typeof stdout.rows === "number" ? stdout.rows : 24;
}

function initSession({
  conversationId,
  initialMessages,
}: Pick<AppProps, "conversationId" | "initialMessages">) {
  const base = createInitialSession();
  if (!initialMessages) return { ...base, conversationId: conversationId ?? null };
  return sessionReducer(base, {
    type: "RESUME",
    conversationId: conversationId ?? null,
    messages: initialMessages,
  });
}

export default function App({
  state,
  home,
  agent: initialAgent,
  conversationId,
  initialMessages,
  theme: initialTheme,
  model,
  version = "0.1.0",
  cwd = process.cwd(),
  workspace,
  workbenchCommand,
  apiRequest = defaultApiRequest,
  consumeSse = defaultConsumeSse,
}: AppProps) {
  const { translate } = cliTranslation("terminal-ui");
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [rows, setRows] = useState(() => terminalRows(stdout));
  useEffect(() => {
    const resize = () => setRows(terminalRows(stdout));
    stdout.on("resize", resize);
    return () => {
      stdout.off("resize", resize);
    };
  }, [stdout]);
  const [session, dispatch] = useReducer(
    sessionReducer,
    { conversationId, initialMessages },
    initSession,
  );
  const [input, setInput] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [transcriptVersion, setTranscriptVersion] = useState(0);
  const [menuIndex, setMenuIndex] = useState(0);
  const [dismissedInput, setDismissedInput] = useState<string | null>(null);
  const inputHistory = useInputHistory();
  const [skills, setSkills] = useState<MentionableSkill[]>([]);
  const inputTouched = useRef(false);
  // An explicit conversation bypasses the startup picker.
  const explicitConversation = conversationId != null;
  const [uiMode, setUiMode] = useState("chat");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [pickerIndex, setPickerIndex] = useState(0);

  function resetConversation(id?: string, messages?: HistoryMessage[]) {
    cancelRequest();
    dispatch({ type: "RESET", conversationId: id, messages });
    setTranscriptVersion((value) => value + 1);
    setUiMode("chat");
    if ("isTTY" in stdout && stdout.isTTY) stdout.write("\x1b[2J\x1b[H");
  }
  const commands = useSlashCommands({
    state,
    home,
    apiRequest,
    initialAgent,
    initialModel: model,
    initialTheme,
    conversationId: session.conversationId,
    cwd,
    version,
    expanded,
    setExpanded,
    onNew: () => resetConversation(),
    onResume: resetConversation,
    onResult: (command, text) => dispatch({ type: "LOCAL_RESULT", command, text }),
    onExit: exit,
  });
  const { agent, theme } = commands;
  const showSuggestions = !commands.panel && !commands.loading && dismissedInput !== input;
  const slashSuggestions = showSuggestions ? commandSuggestions(input) : [];
  const skillSuggestions =
    showSuggestions && slashSuggestions.length === 0
      ? mentionSuggestions(input, skills, agent)
      : [];
  const filteredItems = commands.panel?.items?.filter((item) =>
    `${item.label} ${item.detail ?? ""}`.toLowerCase().includes(input.toLowerCase()),
  );
  const menuCount = commands.panel
    ? (filteredItems?.length ?? commands.panel.lines?.length ?? 0)
    : slashSuggestions.length || skillSuggestions.length;
  const activeMenuIndex = Math.min(menuIndex, Math.max(0, menuCount - 1));
  const insertSkillMention = (skill: MentionableSkill) => {
    const active = mentionQuery(input);
    if (!active) return;
    changeInput(applyMention(input, active.start, skill.name));
  };
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await (await apiRequest<MentionableSkill[]>(state, "/skills")).json();
        if (active) setSkills(list);
      } catch {
        if (active) setSkills([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [state, apiRequest]);
  const changeInput = (value: string) => {
    inputTouched.current = true;
    setInput(value);
    setMenuIndex(0);
    setDismissedInput(null);
    inputHistory.reset();
  };
  const closePanel = () => {
    commands.cancel();
    setInput("");
    setMenuIndex(0);
  };
  useEffect(() => {
    setMenuIndex(0);
  }, [commands.panel]);

  const { busy, submit, abortTurn, cancelRequest, pendingCount, answerLocally } = useChatTurn({
    state,
    agent,
    modelSelection: commands.selection,
    workspace,
    session,
    dispatch,
    apiRequest,
    consumeSse,
  });
  const live = session.live ? visibleLiveTurn(session.live) : null;
  const stepFocus = useLiveStepFocus(live);
  const approval = useApprovalInput(session.live, answerLocally, abortTurn);

  // Load recent conversations without blocking startup when the list is empty or unavailable.
  useEffect(() => {
    if (explicitConversation) return;
    let active = true;
    (async () => {
      try {
        const list = await (await apiRequest<Conversation[]>(state, "/conversations")).json();
        if (!active || !list.length || inputTouched.current) return;
        setConversations(list);
        setUiMode("picker");
      } catch (error) {
        if (!active) return;
        process.stderr.write(
          `${cliTranslation("terminal-ui").translate("historyLoadFailed", {
            error: error instanceof Error ? error.message : String(error),
          })}\n`,
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [explicitConversation, state, apiRequest]);

  const selectNewConversation = useCallback(() => setUiMode("chat"), []);

  const selectExistingConversation = useCallback(
    async (id: string) => {
      try {
        const response = await apiRequest<HistoryMessage[]>(
          state,
          `/conversations/${encodeURIComponent(id)}/messages`,
        );
        const messages = await response.json();
        dispatch({ type: "RESUME", conversationId: id, messages });
      } catch (error) {
        process.stderr.write(
          `${cliTranslation("terminal-ui").translate("historyLoadFailed", {
            error: error instanceof Error ? error.message : String(error),
          })}\n`,
        );
      } finally {
        setUiMode("chat");
      }
    },
    [state, apiRequest],
  );

  // Keep keyboard subscriptions stable across focus changes so input is never dropped.
  useInput((character, key) => {
    if (commands.panel || commands.loading) {
      if (key.escape || (key.ctrl && character === "c")) closePanel();
      else if (!commands.loading && key.upArrow) setMenuIndex(Math.max(0, activeMenuIndex - 1));
      else if (!commands.loading && key.downArrow)
        setMenuIndex(Math.min(menuCount - 1, activeMenuIndex + 1));
      else if (!commands.loading && key.return && !commands.panel?.items) closePanel();
      return;
    }
    if (uiMode === "picker") {
      const itemCount = conversations.length + 1;
      if (key.upArrow || character === "k") setPickerIndex((index) => Math.max(0, index - 1));
      else if (key.downArrow || character === "j")
        setPickerIndex((index) => Math.min(itemCount - 1, index + 1));
      else if (key.return) {
        if (pickerIndex === 0) selectNewConversation();
        else {
          const selected = conversations[pickerIndex - 1];
          if (selected) void selectExistingConversation(selected.id);
        }
      } else if (key.escape || (key.ctrl && character === "c")) exit();
      return;
    }
    if (approval.handleInput(character, key)) return;
    if (key.ctrl && character === "c") {
      if (busy) abortTurn();
      else if (input) changeInput("");
      else exit();
      return;
    }
    if (key.escape && !stepFocus.active) {
      if (busy) abortTurn();
      else if (slashSuggestions.length || skillSuggestions.length) setDismissedInput(input);
      return;
    }
    if (key.ctrl && character === "o") {
      setExpanded((value) => !value);
      stepFocus.resetOverrides();
      return;
    }
    if (key.tab) {
      if (slashSuggestions.length && !busy) {
        const selected = slashSuggestions[activeMenuIndex];
        if (selected) changeInput(`/${selected.name} `);
        return;
      }
      if (skillSuggestions.length && !busy) {
        const selected = skillSuggestions[activeMenuIndex];
        if (selected) insertSkillMention(selected);
        return;
      }
      stepFocus.toggle();
      return;
    }
    if (!busy && !stepFocus.active && (key.upArrow || key.downArrow)) {
      const pickerCount = slashSuggestions.length || skillSuggestions.length;
      if (pickerCount) {
        setMenuIndex((activeMenuIndex + (key.upArrow ? -1 : 1) + pickerCount) % pickerCount);
      } else {
        const recalled = inputHistory.recall(key.upArrow ? -1 : 1, input);
        if (recalled !== null) {
          setInput(recalled);
          setDismissedInput(recalled);
        }
      }
      return;
    }
    stepFocus.handleInput(character, key);
  });

  return (
    <Box flexDirection="column">
      <ChatTranscript
        key={transcriptVersion}
        turns={session.turns}
        live={session.live}
        expanded={expanded}
        theme={theme}
        welcome={{ agent, version, cwd, workbenchCommand, model: commands.modelLabel }}
      />
      {uiMode === "picker" ? (
        <ConversationPicker
          conversations={conversations}
          selectedIndex={pickerIndex}
          theme={theme}
        />
      ) : (
        <Box
          flexDirection="column"
          minHeight={
            !session.live && session.turns.length === 0 ? Math.max(6, rows - 8) : undefined
          }
        >
          {!session.live && session.turns.length === 0 ? <Box flexGrow={1} /> : null}
          {live ? (
            <LiveTurnView
              live={live}
              expanded={expanded}
              theme={theme}
              stepFocusActive={stepFocus.active}
              focusedStepId={stepFocus.focusedStepId}
              focusOverrides={stepFocus.overrides}
              maxRows={Math.max(6, rows - 7)}
              approvalFocusedIndex={approval.focusedIndex}
              approvalDebugExpanded={approval.debugExpanded}
            />
          ) : null}
          {commands.panel ? (
            <CommandPanel
              panel={{ ...commands.panel, items: filteredItems }}
              index={activeMenuIndex}
              limit={Math.max(3, rows - 12)}
              theme={theme}
            />
          ) : null}
          {!busy ? (
            <SuggestionPanels
              slashSuggestions={slashSuggestions}
              skillSuggestions={skillSuggestions}
              index={activeMenuIndex}
              limit={Math.max(3, Math.min(7, rows - 12))}
              theme={theme}
            />
          ) : null}
          {commands.loading ? <Text dimColor>{translate("commandLoading")}</Text> : null}
          <InputBar
            value={input}
            onChange={changeInput}
            onSubmit={(value) => {
              if (commands.loading || busy) return;
              if (commands.panel) {
                const item = filteredItems?.[activeMenuIndex];
                if (item) {
                  setInput("");
                  void commands.panel.onSelect?.(item.id);
                }
                return;
              }
              if (skillSuggestions.length) {
                const selected = skillSuggestions[activeMenuIndex];
                if (selected) insertSkillMention(selected);
                return;
              }
              const selected = slashSuggestions[activeMenuIndex];
              const message = selected ? `/${selected.name}` : value;
              if (!message.trim()) return;
              inputTouched.current = true;
              setInput("");
              setMenuIndex(0);
              inputHistory.record(message);
              if (message.trim().startsWith("/")) void commands.execute(message);
              else void submit(message);
            }}
            disabled={busy || commands.loading}
            focused={!stepFocus.active && (!commands.panel || Boolean(commands.panel.items))}
            placeholder={translate(commands.panel?.items ? "filterPrompt" : "chatPrompt")}
            color={theme.color}
          />
          <StatusBar
            conversationId={session.conversationId}
            pendingApprovals={pendingCount}
            busy={busy}
            stepFocusActive={stepFocus.active}
            model={commands.modelLabel}
            agent={commands.agent}
          />
        </Box>
      )}
    </Box>
  );
}
