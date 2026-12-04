import { emitKeypressEvents } from "node:readline";
import type { Key } from "node:readline";
import type { ReadStream, WriteStream } from "node:tty";
import { createInterface } from "node:readline/promises";
import { cliTranslation } from "./i18n/i18n.js";
import { cliLocale } from "./i18n/locale.js";
import { createUi, loadPrompts, TerminalCancelledError } from "./ui.js";

interface TerminalOptions {
  input?: ReadStream;
  output?: WriteStream;
  env?: NodeJS.ProcessEnv;
}
interface QuestionOptions extends TerminalOptions {
  secret?: boolean;
  defaultValue?: string;
  placeholder?: string;
  validate?: (value: string) => string | undefined;
  signal?: AbortSignal;
}
type ResolvedQuestionOptions = QuestionOptions &
  Required<Pick<QuestionOptions, "secret" | "defaultValue" | "input" | "output" | "env">>;

function requireTerminal(input: ReadStream, output: WriteStream, env: NodeJS.ProcessEnv) {
  if (!input.isTTY || !output.isTTY)
    throw new Error(cliTranslation("terminal-ui", cliLocale(env)).catalog.terminalRequired);
}

function unwrap(
  prompts: Awaited<ReturnType<typeof loadPrompts>>,
  value: string | symbol,
  env: NodeJS.ProcessEnv,
): string {
  if (prompts.isCancel(value) || typeof value === "symbol") throw new TerminalCancelledError(env);
  return value;
}

export async function question(
  message: string,
  {
    secret = false,
    defaultValue = "",
    placeholder,
    validate,
    signal,
    input = process.stdin,
    output = process.stderr,
    env = process.env,
  }: QuestionOptions = {},
) {
  signal?.throwIfAborted();
  requireTerminal(input, output, env);
  const ui = createUi({ stream: output, env });
  if (ui.interactive)
    return interactiveQuestion(message, {
      secret,
      defaultValue,
      placeholder,
      validate,
      signal,
      input,
      output,
      env,
    });
  return plainOrSecretQuestion(message, {
    secret,
    defaultValue,
    validate,
    signal,
    input,
    output,
    env,
  });
}

async function interactiveQuestion(
  message: string,
  {
    secret,
    defaultValue,
    placeholder,
    validate,
    signal,
    input,
    output,
    env,
  }: ResolvedQuestionOptions,
) {
  const prompts = await loadPrompts();
  const options = {
    message: message.trim(),
    input,
    output,
    withGuide: true,
    signal,
    validate: validate ? (value: string | undefined) => validate(value ?? "") : undefined,
    placeholder: placeholder ?? defaultValue,
  };
  const value = secret
    ? await prompts.password({ ...options, mask: "▪" })
    : await prompts.text({ ...options, defaultValue });
  return unwrap(prompts, value, env).trim();
}

async function plainOrSecretQuestion(
  message: string,
  { secret, defaultValue, validate, signal, input, output, env }: ResolvedQuestionOptions,
) {
  const { catalog } = cliTranslation("terminal-ui", cliLocale(env));
  while (true) {
    const prompt = `${message.trim()}${defaultValue ? ` [${defaultValue}]` : ""}${catalog.promptSuffix}`;
    const value = secret
      ? await secretQuestion(prompt, input, output, env, signal)
      : (await plainQuestion(prompt, input, output, env, signal)) || defaultValue;
    const error = validate?.(value);
    if (!error) return value;
    output.write(`${error}\n`);
  }
}

async function plainQuestion(
  prompt: string,
  input: ReadStream,
  output: WriteStream,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
) {
  const reader = createInterface({ input, output });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  reader.once("SIGINT", cancel);
  try {
    return (
      await reader.question(prompt, {
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      })
    ).trim();
  } catch (error) {
    if (controller.signal.aborted) throw new TerminalCancelledError(env);
    throw error;
  } finally {
    reader.removeListener("SIGINT", cancel);
    reader.close();
  }
}

async function secretQuestion(
  prompt: string,
  input: ReadStream,
  output: WriteStream,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  output.write(prompt);
  emitKeypressEvents(input);
  const wasRaw = input.isRaw;
  input.setRawMode(true);
  input.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      input.off("keypress", onKey);
      input.off("end", cancel);
      signal?.removeEventListener("abort", cancel);
      input.setRawMode(wasRaw);
      input.pause();
      output.write("\n");
    };
    const cancel = () => {
      cleanup();
      reject(new TerminalCancelledError(env));
    };
    const onKey = (text: string | undefined, key: Key = {}) => {
      if ((key.ctrl && ["c", "d"].includes(key.name ?? "")) || key.name === "escape") cancel();
      else if (["return", "enter"].includes(key.name ?? "")) {
        cleanup();
        resolve(value.trim());
      } else if (key.name === "backspace") value = [...value].slice(0, -1).join("");
      else if (typeof text === "string" && !key.ctrl && !key.meta) value += text;
    };
    input.on("keypress", onKey);
    input.once("end", cancel);
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

export async function select(
  message: string,
  options: Array<{ value: string; label: string; hint?: string }>,
  { input = process.stdin, output = process.stderr, env = process.env }: TerminalOptions = {},
) {
  requireTerminal(input, output, env);
  const ui = createUi({ stream: output, env });
  if (!ui.interactive) {
    const { catalog } = cliTranslation("terminal-ui", cliLocale(env));
    output.write(`${message}\n`);
    options.forEach((option, index) => output.write(`  ${index + 1}. ${option.label}\n`));
    while (true) {
      const answer = await question(catalog.chooseOption, {
        defaultValue: "1",
        input,
        output,
        env,
      });
      const selected = options[Number(answer) - 1];
      if (/^\d+$/.test(answer) && selected) return selected.value;
      output.write(`${catalog.invalidOption}\n`);
    }
  }
  const prompts = await loadPrompts();
  return unwrap(
    prompts,
    await prompts.select({ message, options, input, output, withGuide: true }),
    env,
  );
}
