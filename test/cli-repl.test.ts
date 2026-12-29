import assert from "node:assert/strict";
import { PassThrough, Writable } from "node:stream";
import test from "node:test";
import type { ChatAgent, ChatAgentHandlers } from "../src/core/agent.js";
import type { BerufenetIndex } from "../src/core/berufenet/index.js";
import { tuiT } from "../src/tui/i18n.js";
import { startRepl } from "../src/tui/repl.js";

type ReplScript = (handlers: ChatAgentHandlers) => void;

class ScriptedReplAgent {
  private readonly script: ReplScript;

  constructor(script: ReplScript) {
    this.script = script;
  }

  async send(_message: string, handlers?: ChatAgentHandlers): Promise<void> {
    this.script(handlers ?? {});
  }
}

function runRepl(agent: ScriptedReplAgent, inputText: string, options?: { tty?: boolean }): Promise<string> {
  const input = new PassThrough();
  const chunks: string[] = [];
  const output = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk.toString("utf8"));
      callback();
    },
  });
  if (options?.tty) {
    (input as unknown as { isTTY: boolean }).isTTY = true;
    (output as unknown as { isTTY: boolean }).isTTY = true;
  }
  const repl = startRepl({
    agent: agent as unknown as ChatAgent,
    index: {} as BerufenetIndex,
    uiLanguage: "en",
    openingMessage: "Opening",
    input,
    output,
  });
  input.end(inputText);
  return repl.then(() => chunks.join(""));
}

test("readline REPL separates text segments around a tool call with a blank line", async () => {
  const agent = new ScriptedReplAgent((handlers) => {
    handlers.onText?.("Erster Teil.");
    handlers.onToolCall?.({ toolCallId: "call-1", toolName: "search_jobs", args: { query: "pflege" } });
    handlers.onText?.("Zweiter Teil.");
  });

  const printed = await runRepl(agent, "Hallo\n");

  assert.ok(printed.includes("Erster Teil.\n\nZweiter Teil.\n"));
  assert.ok(!printed.includes("search_jobs"));
  assert.ok(!printed.includes("pflege"));
  assert.ok(!printed.includes(tuiT("en", "loading")));
});

test("readline REPL emits no leading blank line when a tool call comes before any text", async () => {
  const agent = new ScriptedReplAgent((handlers) => {
    handlers.onToolCall?.({ toolCallId: "call-1", toolName: "search_jobs", args: { query: "pflege" } });
    handlers.onText?.("Nur Text");
  });

  const printed = await runRepl(agent, "Hallo\n");
  const beforeText = printed.slice(0, printed.indexOf("Nur Text"));

  assert.ok(printed.includes("Nur Text"));
  assert.ok(beforeText.endsWith("\n"));
  assert.equal(beforeText.endsWith("\n\n"), false);
  assert.ok(!printed.includes("search_jobs"));
  assert.ok(!printed.includes("pflege"));
  assert.ok(!printed.includes(tuiT("en", "loading")));
});

test("TTY REPL shows the loading line before text and again after a tool call", async () => {
  const loading = tuiT("en", "loading");
  const clearLine = "\r\x1b[2K";
  const agent = new ScriptedReplAgent((handlers) => {
    handlers.onToolCall?.({ toolCallId: "call-1", toolName: "search_jobs", args: { query: "pflege" } });
    handlers.onText?.("Erster Teil.");
    handlers.onToolCall?.({ toolCallId: "call-2", toolName: "list_facets", args: {} });
    handlers.onText?.("Zweiter Teil.");
  });

  const printed = await runRepl(agent, "Hallo\n", { tty: true });

  assert.equal(printed.split(loading).length - 1, 2);
  const firstLoading = printed.indexOf(loading);
  const firstText = printed.indexOf("Erster Teil.");
  const secondLoading = printed.indexOf(loading, firstLoading + loading.length);
  const secondText = printed.indexOf("Zweiter Teil.");
  assert.ok(firstLoading >= 0 && firstText > firstLoading);
  assert.ok(secondLoading > firstText && secondText > secondLoading);
  assert.ok(printed.slice(firstLoading + loading.length, firstText).includes(clearLine));
  assert.ok(printed.slice(secondLoading + loading.length, secondText).includes(clearLine));
  assert.ok(printed.includes("Erster Teil.\n\n"));
  assert.ok(!printed.includes(`${loading}\r\n`));
  assert.ok(!printed.includes("search_jobs"));
  assert.ok(!printed.includes("list_facets"));
  assert.ok(!printed.includes("pflege"));
});

test("TTY REPL erases the loading line when a response ends without text", async () => {
  const loading = tuiT("en", "loading");
  const clearLine = "\r\x1b[2K";
  const agent = new ScriptedReplAgent(() => undefined);

  const printed = await runRepl(agent, "Hallo\n", { tty: true });

  assert.equal(printed.split(loading).length - 1, 1);
  assert.ok(printed.includes(`${clearLine}${loading}${clearLine}`));
  assert.ok(printed.includes(tuiT("en", "exitMessage")));
});

test("TTY REPL erases the loading line before printing an API error", async () => {
  const loading = tuiT("en", "loading");
  const clearLine = "\r\x1b[2K";
  const agent = new ScriptedReplAgent(() => {
    throw new Error("boom");
  });

  const printed = await runRepl(agent, "Hallo\n", { tty: true });

  assert.equal(printed.split(loading).length - 1, 1);
  assert.ok(printed.includes(`${clearLine}${loading}${clearLine}`));
  assert.ok(printed.includes("Model request failed: boom"));
});
