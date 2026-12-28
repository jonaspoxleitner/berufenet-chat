#!/usr/bin/env node
import { ChatAgent } from "./agent.js";
import { loadIndex } from "./berufenet/index.js";
import { formatErrorMessage } from "./cli/format.js";
import { startRepl } from "./cli/repl.js";
import { startChatTui } from "./cli/tui-app.js";
import { ConfigError, loadConfig, type UiLanguage } from "./config.js";
import { t } from "./i18n.js";
import { buildSystemPrompt } from "./prompt.js";
import { createChatProvider } from "./provider.js";
import { createTools } from "./tools.js";

function fallbackLanguage(env: NodeJS.ProcessEnv): UiLanguage {
  return env.UI_LANGUAGE?.trim().toLowerCase() === "en" ? "en" : "de";
}

function reportError(language: UiLanguage, error: unknown): number {
  process.stderr.write(`${t(language, "configError", { message: formatErrorMessage(error) })}\n`);
  process.stderr.write(`${t(language, "configHint")}\n`);
  return 1;
}

function reportFatal(language: UiLanguage, error: unknown): number {
  process.stderr.write(`${t(language, "fatalError", { message: formatErrorMessage(error) })}\n`);
  return 1;
}

function isTerminalSession(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

export async function main(): Promise<number> {
  let configuredLanguage: UiLanguage | undefined;

  try {
    const config = loadConfig();
    configuredLanguage = config.uiLanguage;

    const { models, model } = createChatProvider(config);
    const index = await loadIndex();
    const systemPrompt = buildSystemPrompt(index);
    const openingMessage = t(config.uiLanguage, "firstAssistantMessage");
    const tools = createTools(index);
    const agent = new ChatAgent({ models, model, systemPrompt, tools, openingMessage });

    try {
      if (isTerminalSession()) {
        await startChatTui({
          agent,
          index,
          uiLanguage: config.uiLanguage,
          openingMessage,
        });
      } else {
        await startRepl({ agent, index, uiLanguage: config.uiLanguage, openingMessage });
      }
    } finally {
      agent.dispose();
    }
    return 0;
  } catch (error) {
    const language = configuredLanguage ?? fallbackLanguage(process.env);
    if (error instanceof ConfigError) {
      return reportError(language, error);
    }
    return reportFatal(language, error);
  }
}

const exitCode = await main();
process.exitCode = exitCode;
