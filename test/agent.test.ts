import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
  type AssistantMessage,
  type ToolResultMessage,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { compile } from "@earendil-works/pi-schema";
import { ChatAgent, type ToolCallStart } from "../src/core/agent.js";
import { loadIndex, type BerufenetIndex } from "../src/core/berufenet/index.js";
import { ConfigError, type AppConfig } from "../src/core/config.js";
import { buildSystemPrompt } from "../src/core/prompt.js";
import { createChatProvider } from "../src/core/provider.js";
import { createTools } from "../src/core/tools.js";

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

function messageText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((block) => {
      if (typeof block === "object" && block !== null && "text" in block) {
        const text = (block as { text?: unknown }).text;
        return typeof text === "string" ? text : "";
      }
      return "";
    })
    .join("");
}

async function withAgentFixture(run: (index: BerufenetIndex) => Promise<void>): Promise<void> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-agent-data-"));
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-agent-cache-"));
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

function getUnusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not determine port"));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(port);
      });
    });
  });
}

test("ChatAgent injects the system prompt, runs a tool call, and streams text", async () => {
  await withAgentFixture(async (index) => {
    const tools = createTools(index);
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    const systemPrompt = buildSystemPrompt(index);
    const agent = new ChatAgent({ models, model: faux.getModel(), systemPrompt, tools });
    const requests: TranscriptContext[] = [];

    try {
      const finalText = "Empfehlung: Pflegefachmann/Pflegefachfrau (ID 2001).";
      faux.setResponses([
        (context: TranscriptContext): AssistantMessage => {
          requests.push(context);
          return fauxAssistantMessage(fauxToolCall("search_jobs", { query: "pflege" }, { id: "call-1" }), {
            stopReason: "toolUse",
          });
        },
        (context: TranscriptContext): AssistantMessage => {
          requests.push(context);
          return fauxAssistantMessage(finalText);
        },
      ]);

      const deltas: string[] = [];
      const toolCalls: ToolCallStart[] = [];
      await agent.send("Ich suche einen Pflegeberuf.", {
        onText: (delta) => deltas.push(delta),
        onToolCall: (call) => toolCalls.push(call),
      });

      assert.equal(requests.length, 2);
      assert.equal(getCurrentSystemPrompt(requests[0].messages), systemPrompt);
      assert.ok(systemPrompt.includes("Duale Ausbildung: 1"));
      assert.ok(systemPrompt.includes("2 Berufseinträge"));

      const advertisedTools = getCurrentTools(requests[0].messages);
      assert.deepEqual(
        advertisedTools.map((tool) => tool.name),
        ["search_jobs", "list_jobs", "get_job", "list_facets"],
      );
      for (const tool of advertisedTools) {
        assert.doesNotThrow(() => compile(tool.parameters as object));
      }

      assert.equal(toolCalls.length, 1);
      assert.equal(toolCalls[0].toolCallId, "call-1");
      assert.equal(toolCalls[0].toolName, "search_jobs");
      assert.deepEqual(toolCalls[0].args, { query: "pflege" });

      assert.ok(deltas.length > 0);
      assert.equal(deltas.join(""), finalText);

      assert.equal(getCurrentSystemPrompt(requests[1].messages), systemPrompt);
      const toolResult = requests[1].messages.find(
        (message): message is ToolResultMessage => message.role === "toolResult",
      );
      assert.ok(toolResult);
      assert.equal(toolResult.toolCallId, "call-1");
      assert.equal(toolResult.toolName, "search_jobs");
      assert.equal(toolResult.isError, false);
      assert.ok(messageText(toolResult.content).includes("2001"));
    } finally {
      agent.dispose();
    }
  });
});

test("ChatAgent keeps history across sends and clear resets it", async () => {
  await withAgentFixture(async (index) => {
    const tools = createTools(index);
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    const systemPrompt = "TEST-SYSTEMPROMPT: Verlauf";
    const agent = new ChatAgent({ models, model: faux.getModel(), systemPrompt, tools });
    const requests: TranscriptContext[] = [];

    try {
      faux.setResponses([
        (context: TranscriptContext): AssistantMessage => {
          requests.push(context);
          return fauxAssistantMessage("Erste Antwort.");
        },
        (context: TranscriptContext): AssistantMessage => {
          requests.push(context);
          return fauxAssistantMessage("Zweite Antwort.");
        },
        (context: TranscriptContext): AssistantMessage => {
          requests.push(context);
          return fauxAssistantMessage("Dritte Antwort.");
        },
      ]);

      await agent.send("Erste Frage");
      await agent.send("Zweite Frage");

      assert.equal(requests.length, 2);
      assert.equal(getCurrentSystemPrompt(requests[0].messages), systemPrompt);
      assert.ok(
        requests[1].messages.some(
          (message) => message.role === "user" && messageText(message.content).includes("Erste Frage"),
        ),
      );
      assert.ok(
        requests[1].messages.some(
          (message) => message.role === "assistant" && messageText(message.content).includes("Erste Antwort."),
        ),
      );
      assert.ok(
        requests[1].messages.some(
          (message) => message.role === "user" && messageText(message.content).includes("Zweite Frage"),
        ),
      );

      agent.clear();
      await agent.send("Dritte Frage");

      assert.equal(requests.length, 3);
      const clearedMessages = requests[2].messages;
      assert.equal(clearedMessages.filter((message) => message.role === "user").length, 1);
      assert.equal(clearedMessages.filter((message) => message.role === "assistant").length, 0);
      assert.ok(!clearedMessages.some((message) => messageText(message.content).includes("Erste Frage")));
      assert.ok(!clearedMessages.some((message) => messageText(message.content).includes("Erste Antwort.")));
      assert.ok(
        clearedMessages.some(
          (message) => message.role === "user" && messageText(message.content).includes("Dritte Frage"),
        ),
      );
      assert.equal(getCurrentSystemPrompt(clearedMessages), systemPrompt);
    } finally {
      agent.dispose();
    }
  });
});

test("ChatAgent seeds the opening assistant message and re-seeds it on clear", async () => {
  await withAgentFixture(async (index) => {
    const tools = createTools(index);
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);
    const systemPrompt = "TEST-SYSTEMPROMPT: Begrüßung";
    const openingMessage = "Guten Tag! Wie ist Ihre aktuelle Situation?";
    const agent = new ChatAgent({ models, model: faux.getModel(), systemPrompt, tools, openingMessage });
    const requests: TranscriptContext[] = [];

    try {
      faux.setResponses([
        (context: TranscriptContext): AssistantMessage => {
          requests.push(context);
          return fauxAssistantMessage("Erste Antwort.");
        },
        (context: TranscriptContext): AssistantMessage => {
          requests.push(context);
          return fauxAssistantMessage("Zweite Antwort.");
        },
        (context: TranscriptContext): AssistantMessage => {
          requests.push(context);
          return fauxAssistantMessage("Dritte Antwort.");
        },
      ]);

      await agent.send("Erste Frage");
      const firstNonSystem = requests[0].messages.find((message) => message.role !== "system");
      assert.ok(firstNonSystem);
      assert.equal(firstNonSystem.role, "assistant");
      assert.equal(messageText(firstNonSystem.content), openingMessage);

      await agent.send("Zweite Frage");
      const history = requests[1].messages;
      const historyOpening = history.find((message) => message.role !== "system");
      assert.ok(historyOpening);
      assert.equal(historyOpening.role, "assistant");
      assert.equal(messageText(historyOpening.content), openingMessage);
      assert.ok(
        history.some(
          (message) => message.role === "user" && messageText(message.content).includes("Erste Frage"),
        ),
      );

      agent.clear();
      await agent.send("Dritte Frage");
      const cleared = requests[2].messages;
      const clearedNonSystem = cleared.filter((message) => message.role !== "system");
      assert.equal(clearedNonSystem.length, 2);
      assert.equal(clearedNonSystem[0].role, "assistant");
      assert.equal(messageText(clearedNonSystem[0].content), openingMessage);
      assert.equal(clearedNonSystem[1].role, "user");
      assert.ok(messageText(clearedNonSystem[1].content).includes("Dritte Frage"));
      assert.ok(!cleared.some((message) => messageText(message.content).includes("Erste Frage")));
      assert.ok(!cleared.some((message) => messageText(message.content).includes("Erste Antwort.")));
    } finally {
      agent.dispose();
    }
  });
});

test("createChatProvider builds a configured openai-completions model", () => {
  const config: AppConfig = {
    openaiBaseUrl: "http://localhost:1234/v1",
    openaiApiKey: "test-key",
    openaiModel: "test-model",
    uiLanguage: "de",
    contextWindow: 64000,
    maxTokens: 2048,
  };

  const { providerId, models, model } = createChatProvider(config);
  assert.equal(model.provider, providerId);
  assert.equal(model.id, "test-model");
  assert.equal(model.baseUrl, "http://localhost:1234/v1");
  assert.equal(model.api, "openai-completions");
  assert.equal(model.contextWindow, 64000);
  assert.equal(model.maxTokens, 2048);
  assert.equal(models.getModel(providerId, "test-model")?.id, "test-model");
});

test("createChatProvider rejects a missing API key naming OPENAI_API_KEY", () => {
  const config: AppConfig = {
    openaiBaseUrl: "http://localhost:1234/v1",
    openaiApiKey: "   ",
    openaiModel: "test-model",
    uiLanguage: "de",
  };

  assert.throws(
    () => createChatProvider(config),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /OPENAI_API_KEY/);
      return true;
    },
  );
});

test("createChatProvider reports a rejected API key naming OPENAI_API_KEY", async () => {
  const server = createHttpServer((_request, response) => {
    response.writeHead(401, { "content-type": "application/json", connection: "close" });
    response.end(JSON.stringify({ error: { message: "Invalid API key provided", type: "invalid_request_error" } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}/v1`;
    const config: AppConfig = {
      openaiBaseUrl: baseUrl,
      openaiApiKey: "wrong-key",
      openaiModel: "test-model",
      uiLanguage: "de",
    };

    const { models, model } = createChatProvider(config);
    const stream = models.streamSimple(model, {
      systemPrompt: "Test",
      messages: [{ role: "user", content: "Hallo", timestamp: Date.now() }],
    });
    const result = await stream.result();

    assert.equal(result.stopReason, "error");
    assert.ok(
      result.errorMessage?.includes("OPENAI_API_KEY"),
      `error did not mention OPENAI_API_KEY: ${result.errorMessage}`,
    );
    assert.ok(result.errorMessage?.includes(baseUrl), `error did not mention ${baseUrl}: ${result.errorMessage}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("unreachable base URL surfaces an error mentioning the URL", async () => {
  const port = await getUnusedPort();
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const config: AppConfig = {
    openaiBaseUrl: baseUrl,
    openaiApiKey: "test-key",
    openaiModel: "test-model",
    uiLanguage: "de",
  };

  const { models, model } = createChatProvider(config);
  const stream = models.streamSimple(model, {
    systemPrompt: "Test",
    messages: [{ role: "user", content: "Hallo", timestamp: Date.now() }],
  });
  const result = await stream.result();

  assert.equal(result.stopReason, "error");
  assert.ok(result.errorMessage?.includes(baseUrl), `error did not mention ${baseUrl}: ${result.errorMessage}`);
});
