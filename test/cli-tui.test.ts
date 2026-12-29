import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import test from "node:test";
import {
  stripTerminalSequences,
  visibleWidth,
  type TUI,
  type TuiInputListener,
} from "@earendil-works/pi-tui";
import type { ChatAgent, ChatAgentHandlers } from "../src/core/agent.js";
import { loadIndex, type BerufenetIndex } from "../src/core/berufenet/index.js";
import type { UiLanguage } from "../src/core/config.js";
import { catalogs, t } from "../src/core/i18n.js";
import { Footer } from "../src/tui/footer.js";
import { tuiT } from "../src/tui/i18n.js";
import { startRepl } from "../src/tui/repl.js";
import { createChatTheme } from "../src/tui/theme.js";
import { AssistantMessage, Transcript } from "../src/tui/transcript.js";
import {
  ChatTui,
  createAutocompleteProvider,
  createSlashCommands,
  type ChatTuiAgent,
} from "../src/tui/tui-app.js";

const PFLEGE_MARKDOWN = `# Pflegefachmann/Pflegefachfrau

- **Berufstyp:** Duale Ausbildung
- **Berufsgruppe:** Ausbildungsberufe
- **ID:** 2001
- **Bezeichnung:** Pflegefachmann/Pflegefachfrau
- **Quelle:** https://example.test/2001

## Aufgaben und Tätigkeiten kompakt

Pflege und Betreuung von Patienten.
`;

const IT_MARKDOWN = `# IT-Manager/in

- **Berufstyp:** Tätigkeiten nach Studium
- **Berufsgruppe:** Hochschulberufe, Bachelor und Master Professionals
- **ID:** 100508
- **Bezeichnung:** IT-Manager/IT-Managerin
- **Quelle:** https://example.test/100508

## Aufgaben und Tätigkeiten kompakt

IT-Manager planen IT-Projekte und koordinieren Teams.
`;

const COMMAND_NAMES = ["help", "new", "facets", "search", "job", "quit"];

class StubTui {
  readonly terminal = { rows: 24, columns: 80 };
  renderRequests = 0;
  startCalls = 0;
  stopCalls = 0;
  focused: unknown[] = [];
  listeners: TuiInputListener[] = [];

  requestRender(): void {
    this.renderRequests += 1;
  }

  addInputListener(listener: TuiInputListener): () => void {
    this.listeners.push(listener);
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index >= 0) {
        this.listeners.splice(index, 1);
      }
    };
  }

  setFocus(component: unknown): void {
    this.focused.push(component);
  }

  start(): void {
    this.startCalls += 1;
  }

  stop(): void {
    this.stopCalls += 1;
  }

  sendInput(data: string): ReturnType<TuiInputListener> {
    for (const listener of [...this.listeners]) {
      const result = listener(data);
      if (result?.consume) {
        return result;
      }
    }
    return undefined;
  }
}

class FakeAgent implements ChatTuiAgent {
  clearCalls = 0;
  sent: string[] = [];
  behavior: "text" | "pending" = "text";
  private pending?: {
    resolve: () => void;
    reject: (error: Error) => void;
    handlers?: ChatAgentHandlers;
  };

  async send(message: string, handlers?: ChatAgentHandlers): Promise<void> {
    this.sent.push(message);
    if (this.behavior === "pending") {
      return new Promise<void>((resolve, reject) => {
        this.pending = { resolve, reject, handlers };
      });
    }
    handlers?.onText?.("Antworttext");
  }

  clear(): void {
    this.clearCalls += 1;
  }

  emitToolCall(toolName: string, args: unknown): void {
    this.pending?.handlers?.onToolCall?.({ toolCallId: "call-1", toolName, args });
  }

  emitText(delta: string): void {
    this.pending?.handlers?.onText?.(delta);
  }

  finish(): void {
    const pending = this.pending;
    this.pending = undefined;
    pending?.resolve();
  }
}

async function withIndex(run: (index: BerufenetIndex) => Promise<void>): Promise<void> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-tui-data-"));
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-tui-cache-"));
  try {
    await writeFile(path.join(dataDir, "2001.md"), PFLEGE_MARKDOWN, "utf8");
    await writeFile(path.join(dataDir, "100508.md"), IT_MARKDOWN, "utf8");
    const index = await loadIndex({ dataDir, cachePath: path.join(cacheDir, "index.json") });
    await run(index);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
}

function assertHintFollowedByBlankLine(lines: readonly string[], width: number, hint: string): void {
  assertLinesFit(lines, width);
  const stripped = lines.map((line) => stripTerminalSequences(line));
  const hintStart = stripped.findIndex((line) => line.includes(hint.split(" · ")[0]));
  assert.ok(hintStart >= 0, `missing hint line at width ${width}`);
  let hintEnd = hintStart;
  while (hintEnd < stripped.length && stripped[hintEnd].trim().length > 0) {
    hintEnd += 1;
  }
  const hintText = stripped
    .slice(hintStart, hintEnd)
    .map((line) => line.trim())
    .join(" ");
  assert.equal(hintText, hint);
  assert.ok(hintEnd < stripped.length, `missing blank line after hint at width ${width}`);
  assert.equal(stripped[hintEnd].trim(), "");
  assert.equal(visibleWidth(lines[hintEnd]), 0);
  assert.equal(hintEnd, stripped.length - 1);
}

function renderedText(lines: readonly string[]): string {
  return stripTerminalSequences(lines.join("\n"));
}

function assertLinesFit(lines: readonly string[], width: number): void {
  for (const line of lines) {
    assert.ok(visibleWidth(line) <= width, `line exceeds width ${width}: ${JSON.stringify(line)}`);
  }
}

test("transcript renders user and assistant markdown within width", () => {
  const theme = createChatTheme();
  const transcript = new Transcript({ theme });
  transcript.addUserMessage("Ich suche **Pflege**");
  transcript.appendAssistantText("Empfehlung: [Pflegefachmann](https://example.test/2001)");
  transcript.appendAssistantText("Weitere **Details**");
  transcript.addError("Fehler beim Test");

  for (const width of [40, 120]) {
    const lines = transcript.render(width);
    assert.ok(lines.length > 0);
    assertLinesFit(lines, width);
    const text = renderedText(lines);
    assert.ok(text.includes("Ich suche"));
    assert.ok(text.includes("Pflegefachmann"));
    assert.ok(text.includes("Weitere"));
    assert.ok(text.includes("Fehler beim Test"));
    const userMessage = text.indexOf("Ich suche");
    const assistant = text.indexOf("Empfehlung");
    const secondAssistant = text.indexOf("Weitere");
    assert.ok(userMessage >= 0 && assistant > userMessage && secondAssistant > assistant);
  }
});

test("streaming updates replace assistant component text", () => {
  const theme = createChatTheme();
  let renderRequests = 0;
  const message = new AssistantMessage(theme, () => {
    renderRequests += 1;
  });

  message.setText("Erste Antwort");
  const firstLines = message.render(80);
  assertLinesFit(firstLines, 80);
  assert.ok(renderedText(firstLines).includes("Erste Antwort"));

  message.appendText(" mit Zusatz");
  assert.equal(renderRequests, 2);
  const secondLines = message.render(80);
  assertLinesFit(secondLines, 80);
  const secondText = renderedText(secondLines);
  assert.ok(secondText.includes("Erste Antwort mit Zusatz"));
  assert.equal(secondText.split("Erste Antwort").length - 1, 1);

  const transcript = new Transcript({ theme });
  transcript.appendAssistantText("Teil eins");
  transcript.appendAssistantText(" Teil zwei");
  const transcriptText = renderedText(transcript.render(80));
  assert.ok(transcriptText.includes("Teil eins Teil zwei"));
  assert.equal(transcriptText.split("Teil eins").length - 1, 1);
});

test("user messages render as a full-width background band", () => {
  const theme = createChatTheme();
  assert.ok(theme.userMessageBg("text").includes("\x1b[48;"));
  const transcript = new Transcript({ theme });
  const message = transcript.addUserMessage("Ich suche **Pflege**");

  for (const width of [40, 120]) {
    const lines = message.render(width);
    assert.ok(lines.length > 0);
    assertLinesFit(lines, width);
    for (const line of lines) {
      assert.ok(line.includes("\x1b[48;"), `expected background SGR in ${JSON.stringify(line)}`);
      assert.equal(visibleWidth(line), width);
    }
    const text = renderedText(lines);
    assert.ok(text.includes("Ich suche"));
    assert.ok(text.includes("Pflege"));
  }
});

test("footer shows only the hint text without the language line or model name", () => {
  assert.equal("footerModel" in catalogs.de, false);
  assert.equal("footerModel" in catalogs.en, false);
  assert.equal("footerLanguage" in catalogs.de, false);
  assert.equal("footerLanguage" in catalogs.en, false);

  for (const language of ["de", "en"] as const satisfies readonly UiLanguage[]) {
    const hint = tuiT(language, "footerHint");
    const footer = new Footer({ hint, theme: createChatTheme() });
    for (const width of [40, 120]) {
      const lines = footer.render(width);
      assertLinesFit(lines, width);
      const text = renderedText(lines);
      assert.ok(!text.includes("Sprache"));
      assert.ok(!text.includes("Language"));
      assert.ok(text.includes("Enter"));
      assert.ok(!text.includes("Ctrl"));
      assert.ok(!text.includes("Strg"));
      assert.ok(!text.includes("test-model"));
      assert.ok(lines.length > 0);
      for (const line of lines) {
        assert.ok(
          stripTerminalSequences(line).trim().length > 0,
          `unexpected blank footer line: ${JSON.stringify(line)}`,
        );
      }
      assert.equal(text.replace(/\s+/g, " ").trim(), hint);
    }
    const wideLines = footer.render(120);
    assert.equal(wideLines.length, 1);
    assert.equal(stripTerminalSequences(wideLines[0]).trim(), hint);
  }
  assert.equal("interrupted" in catalogs.de, false);
  assert.equal("interrupted" in catalogs.en, false);
});

test("autocomplete exposes all six commands with localized descriptions", async () => {
  for (const language of ["de", "en"] as const satisfies readonly UiLanguage[]) {
    const commands = createSlashCommands(language);
    assert.deepEqual(
      commands.map((command) => command.name),
      COMMAND_NAMES,
    );

    const provider = createAutocompleteProvider(language, process.cwd());
    const suggestions = await provider.getSuggestions(["/"], 0, 1, {
      signal: new AbortController().signal,
    });
    assert.ok(suggestions);
    assert.deepEqual(
      suggestions.items.map((item) => item.value),
      COMMAND_NAMES,
    );

    const descriptions = new Map(suggestions.items.map((item) => [item.value, item.description ?? ""]));
    assert.equal(descriptions.get("help"), t(language, "commandHelpDescription"));
    assert.equal(descriptions.get("new"), t(language, "commandNewDescription"));
    assert.equal(descriptions.get("facets"), t(language, "commandFacetsDescription"));
    assert.equal(descriptions.get("quit"), t(language, "commandQuitDescription"));
    assert.equal(descriptions.has("exit"), false);
    assert.equal(descriptions.has("clear"), false);
    assert.ok(descriptions.get("search")?.includes(t(language, "commandSearchDescription")));
    assert.ok(descriptions.get("search")?.includes(t(language, "commandSearchArgumentHint")));
    assert.ok(descriptions.get("job")?.includes(t(language, "commandJobDescription")));
    assert.ok(descriptions.get("job")?.includes(t(language, "commandJobArgumentHint")));
  }
});

test("TUI handles slash commands, chat messages, clear, and exit", async () => {
  await withIndex(async (index) => {
    const stub = new StubTui();
    const agent = new FakeAgent();
    let exits = 0;
    const app = new ChatTui({
      agent,
      index,
      uiLanguage: "de",
      tui: stub as unknown as TUI,
      onExit: () => {
        exits += 1;
      },
    });

    const welcomeText = renderedText(app.transcript.render(400));
    assert.ok(welcomeText.includes(t("de", "firstAssistantMessage")));

    for (const width of [40, 120]) {
      assertLinesFit(app.editor.render(width), width);
    }

    await app.handleSubmit("/help");
    const helpText = renderedText(app.transcript.render(80));
    assert.ok(helpText.includes(t("de", "helpTitle")));
    assert.ok(helpText.includes("/quit"));

    await app.handleSubmit("/facets");
    assert.ok(renderedText(app.transcript.render(80)).includes(t("de", "facetsHeadingBerufstyp")));

    await app.handleSubmit("/search pflege");
    assert.ok(renderedText(app.transcript.render(80)).includes("https://example.test/2001"));

    await app.handleSubmit("/job 100508");
    assert.ok(renderedText(app.transcript.render(80)).includes("IT-Manager/in"));

    await app.handleSubmit("Hallo");
    assert.deepEqual(agent.sent, ["Hallo"]);
    const chatText = renderedText(app.transcript.render(80));
    assert.ok(chatText.includes("Hallo"));
    assert.ok(chatText.includes("Antworttext"));

    await app.handleSubmit("/clear");
    assert.equal(agent.clearCalls, 0);
    const afterClearText = renderedText(app.transcript.render(400));
    assert.ok(afterClearText.includes("Hallo"));
    assert.ok(afterClearText.includes("Antworttext"));
    assert.ok(afterClearText.includes(t("de", "unknownCommand", { command: "/clear" })));

    await app.handleSubmit("/new");
    assert.equal(agent.clearCalls, 1);
    const clearedText = renderedText(app.transcript.render(400));
    assert.ok(!clearedText.includes("Hallo"));
    assert.ok(!clearedText.includes("Antworttext"));
    assert.ok(clearedText.includes(t("de", "historyCleared")));
    assert.ok(clearedText.includes(t("de", "firstAssistantMessage")));

    await app.handleSubmit("/exit");
    assert.equal(app.hasExited, false);
    assert.equal(exits, 0);
    assert.ok(renderedText(app.transcript.render(80)).includes(t("de", "unknownCommand", { command: "/exit" })));

    await app.handleSubmit("/quit");
    assert.equal(app.hasExited, true);
    assert.equal(exits, 1);
  });
});

test("opening assistant message is shown at start and after clear in both languages", async () => {
  await withIndex(async (index) => {
    for (const language of ["de", "en"] as const satisfies readonly UiLanguage[]) {
      const stub = new StubTui();
      const agent = new FakeAgent();
      const openingMessage = t(language, "firstAssistantMessage");
      const app = new ChatTui({
        agent,
        index,
        uiLanguage: language,
        openingMessage,
        tui: stub as unknown as TUI,
      });

      try {
        for (const width of [40, 120]) {
          assertLinesFit(app.transcript.render(width), width);
        }
        assert.ok(renderedText(app.transcript.render(400)).includes(openingMessage));

        await app.handleSubmit("/new");
        const clearedText = renderedText(app.transcript.render(400));
        assert.ok(clearedText.includes(t(language, "historyCleared")));
        assert.ok(clearedText.includes(openingMessage));
      } finally {
        app.dispose();
      }
    }
  });
});

test("transcript shows a blank line after the injected hint at startup and after clear", async () => {
  await withIndex(async (index) => {
    for (const language of ["de", "en"] as const satisfies readonly UiLanguage[]) {
      const stub = new StubTui();
      const agent = new FakeAgent();
      const app = new ChatTui({
        agent,
        index,
        uiLanguage: language,
        tui: stub as unknown as TUI,
      });
      const hint = `${tuiT(language, "autocompleteHint")} · ${tuiT(language, "editorHint")}`;

      try {
        for (const width of [40, 120]) {
          assertHintFollowedByBlankLine(app.transcript.render(width), width, hint);
        }

        await app.handleSubmit("/new");
        for (const width of [40, 120]) {
          assertHintFollowedByBlankLine(app.transcript.render(width), width, hint);
        }
      } finally {
        app.dispose();
      }
    }
  });
});

test("Ctrl-C and Ctrl-D are not bound to any app action", async () => {
  await withIndex(async (index) => {
    const stub = new StubTui();
    const agent = new FakeAgent();
    let exits = 0;
    const app = new ChatTui({
      agent,
      index,
      uiLanguage: "de",
      tui: stub as unknown as TUI,
      onExit: () => {
        exits += 1;
      },
    });

    try {
      await app.handleSubmit("Erste Frage");
      assert.equal(stub.listeners.length, 0);
      assert.equal(stub.sendInput("\x03"), undefined);
      assert.equal(stub.sendInput("\x04"), undefined);
      assert.equal(app.hasExited, false);
      assert.equal(exits, 0);
      assert.equal(app.isStreaming, false);

      agent.behavior = "pending";
      const submit = app.handleSubmit("Zweite Frage");
      assert.equal(app.isStreaming, true);
      assert.equal(stub.sendInput("\x03"), undefined);
      assert.equal(stub.sendInput("\x04"), undefined);
      assert.equal(app.hasExited, false);
      assert.equal(exits, 0);

      agent.finish();
      await submit;
      assert.equal(app.hasExited, false);
      assert.equal(exits, 0);
      const text = renderedText(app.transcript.render(80));
      assert.ok(text.includes("Erste Frage"));
      assert.ok(text.includes("Zweite Frage"));
      assert.ok(text.includes("Antworttext"));
    } finally {
      app.dispose();
    }
  });
});

test("tool calls during streaming are not rendered and assistant text stays ordered", async () => {
  await withIndex(async (index) => {
    assert.equal("toolNotice" in catalogs.de, false);
    assert.equal("toolNotice" in catalogs.en, false);
    const stub = new StubTui();
    const agent = new FakeAgent();
    agent.behavior = "pending";
    const app = new ChatTui({
      agent,
      index,
      uiLanguage: "en",
      tui: stub as unknown as TUI,
    });

    try {
      const submit = app.handleSubmit("Search please");
      agent.emitToolCall("search_jobs", { query: "pflege" });
      const duringToolText = renderedText(app.transcript.render(80));
      assert.ok(!duringToolText.includes("search_jobs"));
      assert.ok(!duringToolText.includes("pflege"));
      assert.ok(duringToolText.includes(tuiT("en", "loading")));

      agent.emitText("Nach dem Werkzeug.");
      const afterText = renderedText(app.transcript.render(80));
      assert.ok(!afterText.includes(tuiT("en", "loading")));

      agent.finish();
      await submit;

      const finalText = renderedText(app.transcript.render(80));
      const userIndex = finalText.indexOf("Search please");
      const assistantIndex = finalText.indexOf("Nach dem Werkzeug.");
      assert.ok(userIndex >= 0 && assistantIndex > userIndex);
      assert.ok(!finalText.includes("search_jobs"));
      assert.ok(!finalText.includes("pflege"));
    } finally {
      app.dispose();
    }
  });
});

test("tool calls split assistant text into separate paragraph blocks", async () => {
  await withIndex(async (index) => {
    const stub = new StubTui();
    const agent = new FakeAgent();
    agent.behavior = "pending";
    const app = new ChatTui({
      agent,
      index,
      uiLanguage: "en",
      tui: stub as unknown as TUI,
    });

    try {
      const submit = app.handleSubmit("Search please");
      agent.emitText("Erster Teil.");
      agent.emitToolCall("search_jobs", { query: "pflege" });
      agent.emitToolCall("list_facets", {});
      agent.emitText("Zweiter Teil.");
      agent.emitToolCall("get_job", { id: "2001" });
      agent.emitText("Dritter Teil.");
      agent.finish();
      await submit;

      const lines = app.transcript.render(80);
      assertLinesFit(lines, 80);
      const stripped = lines.map((line) => stripTerminalSequences(line));
      const positions = ["Erster Teil.", "Zweiter Teil.", "Dritter Teil."].map((segment) =>
        stripped.findIndex((line) => line.includes(segment)),
      );
      assert.ok(positions.every((position) => position >= 0));
      for (let i = 0; i < positions.length - 1; i += 1) {
        const between = stripped.slice(positions[i] + 1, positions[i + 1]);
        assert.ok(between.length > 0, `missing blank line after segment ${i + 1}`);
        assert.ok(
          between.every((line) => line.trim().length === 0),
          `expected only blank lines between segments, got ${JSON.stringify(between)}`,
        );
      }
      const finalText = renderedText(lines);
      assert.ok(!finalText.includes("Erster Teil.Zweiter Teil."));
      assert.ok(!finalText.includes("Zweiter Teil.Dritter Teil."));
      assert.ok(!finalText.includes("search_jobs"));
      assert.ok(!finalText.includes("list_facets"));
      assert.ok(!finalText.includes("get_job"));
      assert.ok(!finalText.includes("pflege"));
    } finally {
      app.dispose();
    }
  });
});

test("loader shows before text, after tool calls, and hides when the response ends in both languages", async () => {
  await withIndex(async (index) => {
    for (const language of ["de", "en"] as const satisfies readonly UiLanguage[]) {
      const stub = new StubTui();
      const agent = new FakeAgent();
      agent.behavior = "pending";
      const app = new ChatTui({
        agent,
        index,
        uiLanguage: language,
        tui: stub as unknown as TUI,
      });
      const loading = tuiT(language, "loading");

      try {
        const submit = app.handleSubmit("Frage");
        assert.ok(renderedText(app.transcript.render(120)).includes(loading));

        agent.emitText("Erster Teil.");
        assert.ok(!renderedText(app.transcript.render(120)).includes(loading));

        agent.emitToolCall("search_jobs", { query: "pflege" });
        const toolText = renderedText(app.transcript.render(120));
        assert.ok(toolText.includes(loading));
        assert.ok(!toolText.includes("search_jobs"));
        assert.ok(!toolText.includes("pflege"));

        agent.emitText("Zweiter Teil.");
        assert.ok(!renderedText(app.transcript.render(120)).includes(loading));

        agent.emitToolCall("list_facets", {});
        assert.ok(renderedText(app.transcript.render(120)).includes(loading));

        agent.finish();
        await submit;
        assert.ok(!renderedText(app.transcript.render(120)).includes(loading));
      } finally {
        app.dispose();
      }
    }
  });
});

class FakeReplAgent {
  async send(message: string, handlers?: ChatAgentHandlers): Promise<void> {
    handlers?.onToolCall?.({ toolCallId: "call-1", toolName: "search_jobs", args: { query: "pflege" } });
    handlers?.onText?.(`Antwort zu ${message}`);
  }

  clear(): void {}
}

test("readline fallback renders no tool-call notices", async () => {
  await withIndex(async (index) => {
    const input = new PassThrough();
    const chunks: string[] = [];
    const output = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk.toString("utf8"));
        callback();
      },
    });

    const repl = startRepl({
      agent: new FakeReplAgent() as unknown as ChatAgent,
      index,
      uiLanguage: "en",
      openingMessage: "Opening",
      input,
      output,
    });
    input.end("Hallo\n");
    await repl;

    const printed = chunks.join("");
    assert.ok(printed.includes("Antwort zu Hallo"));
    assert.ok(!printed.includes("search_jobs"));
    assert.ok(!printed.includes("pflege"));
    assert.ok(!printed.includes("Tool:"));
  });
});
