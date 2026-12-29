import { createInterface } from "node:readline/promises";
import type { ChatAgent } from "../core/agent.js";
import type { BerufenetIndex } from "../core/berufenet/index.js";
import { EXIT_SENTINEL, handleCommand, parseCommand } from "../core/commands.js";
import type { UiLanguage } from "../core/config.js";
import { formatApiError } from "../core/format.js";
import { t } from "../core/i18n.js";
import { tuiT } from "./i18n.js";

export interface ReplOptions {
  agent: ChatAgent;
  index: BerufenetIndex;
  uiLanguage: UiLanguage;
  openingMessage?: string;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
}

async function sendUserMessage(
  agent: ChatAgent,
  message: string,
  language: UiLanguage,
  output: NodeJS.WritableStream,
  state: { lineOpen: boolean },
  exitSignal: Promise<void>,
  isTerminal: boolean,
): Promise<void> {
  const writeNewline = (): void => {
    if (!state.lineOpen) {
      return;
    }
    output.write("\n");
    state.lineOpen = false;
  };

  let loadingVisible = false;
  const showLoading = (): void => {
    if (!isTerminal || loadingVisible) {
      return;
    }
    output.write(`\r\x1b[2K${tuiT(language, "loading")}`);
    loadingVisible = true;
  };
  const hideLoading = (): void => {
    if (!loadingVisible) {
      return;
    }
    output.write("\r\x1b[2K");
    loadingVisible = false;
  };

  let wroteText = false;
  showLoading();
  const sendPromise = agent
    .send(message, {
      onText: (delta) => {
        if (!delta) {
          return;
        }
        hideLoading();
        wroteText = true;
        output.write(delta);
        state.lineOpen = !delta.endsWith("\n");
      },
      onToolCall: () => {
        if (wroteText) {
          writeNewline();
          output.write("\n");
          wroteText = false;
        }
        showLoading();
      },
    })
    .catch((error: unknown) => {
      hideLoading();
      writeNewline();
      output.write(`${formatApiError(language, error)}\n`);
    });

  await Promise.race([sendPromise, exitSignal]);
  hideLoading();
  writeNewline();
}

export async function startRepl(options: ReplOptions): Promise<void> {
  const { agent, index, uiLanguage: language } = options;
  const openingMessage = options.openingMessage ?? t(language, "firstAssistantMessage");
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const isTerminal = Boolean(
    (input as NodeJS.ReadStream).isTTY && (output as NodeJS.WriteStream).isTTY,
  );
  const rl = createInterface({ input, output, terminal: isTerminal });
  const lines = rl[Symbol.asyncIterator]();

  let exitRequested = false;
  let resolveExit: (() => void) | undefined;
  const exitSignal = new Promise<void>((resolve) => {
    resolveExit = resolve;
  });

  const markExit = (): void => {
    if (exitRequested) {
      return;
    }
    exitRequested = true;
    resolveExit?.();
  };

  const requestExit = (): void => {
    markExit();
    rl.close();
  };

  rl.on("SIGINT", requestExit);

  const state = { lineOpen: false };
  const writeLine = (line: string): void => {
    output.write(`${line}\n`);
  };

  writeLine(openingMessage);
  writeLine(tuiT(language, "bannerHint"));

  const dependencies = {
    index,
    uiLanguage: language,
    clearHistory: () => agent.clear(),
  };

  try {
    while (!exitRequested) {
      output.write(tuiT(language, "prompt"));
      state.lineOpen = true;
      const outcome = await Promise.race([
        lines.next().then((result) =>
          result.done ? { kind: "closed" as const } : { kind: "line" as const, text: result.value },
        ),
        exitSignal.then(() => ({ kind: "closed" as const })),
      ]);
      if (outcome.kind === "closed" || exitRequested) {
        break;
      }
      if (state.lineOpen) {
        if (!isTerminal) {
          output.write("\n");
        }
        state.lineOpen = false;
      }

      const answer = outcome.text.trim();
      if (!answer) {
        continue;
      }

      const command = parseCommand(answer);
      if (command) {
        const result = handleCommand(command, dependencies);
        if (result === EXIT_SENTINEL) {
          break;
        }
        for (const line of result) {
          writeLine(line);
        }
        if (command.name === "new") {
          writeLine(openingMessage);
        }
        continue;
      }

      await sendUserMessage(agent, answer, language, output, state, exitSignal, isTerminal);
    }
  } finally {
    if (state.lineOpen) {
      output.write("\n");
      state.lineOpen = false;
    }
    writeLine(tuiT(language, "exitMessage"));
    rl.close();
  }
}
