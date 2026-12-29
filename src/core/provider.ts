import {
  createAssistantMessageEventStream,
  createModels,
  createProvider,
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Model,
  type Models,
  type ProviderStreams,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { ConfigError, type AppConfig } from "./config.js";

export const CHAT_PROVIDER_ID = "openai-compatible";

const DEFAULT_CONTEXT_WINDOW = 128000;
const DEFAULT_MAX_TOKENS = 8192;

const EMPTY_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

export interface ChatProvider {
  providerId: string;
  models: Models;
  model: Model<"openai-completions">;
}

function isAuthFailure(message: string): boolean {
  return /^(401|403)\b/.test(message) || / \((401|403)\):/.test(message);
}

function appendBaseUrl(message: string | undefined, baseUrl: string): string {
  const text = message ?? "";
  const withUrl = text.includes(baseUrl)
    ? text
    : text
      ? `${text} (base URL: ${baseUrl})`
      : `Request failed for base URL: ${baseUrl}`;
  if (isAuthFailure(text)) {
    return `${withUrl} (check OPENAI_API_KEY)`;
  }
  return withUrl;
}

function createErrorAssistantMessage(model: Model<Api>, baseUrl: string, error: unknown): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: EMPTY_USAGE,
    stopReason: "error",
    errorMessage: appendBaseUrl(error instanceof Error ? error.message : String(error), baseUrl),
    timestamp: Date.now(),
  };
}

function decorateStream(
  stream: AssistantMessageEventStream,
  model: Model<Api>,
  baseUrl: string,
): AssistantMessageEventStream {
  const output = createAssistantMessageEventStream();
  void (async () => {
    try {
      for await (const event of stream) {
        if (event.type === "error") {
          output.push({
            type: "error",
            reason: event.reason,
            error: { ...event.error, errorMessage: appendBaseUrl(event.error.errorMessage, baseUrl) },
          });
          continue;
        }
        output.push(event);
      }
      output.end();
    } catch (error) {
      output.push({ type: "error", reason: "error", error: createErrorAssistantMessage(model, baseUrl, error) });
      output.end();
    }
  })();
  return output;
}

function withBaseUrlErrors(streams: ProviderStreams, baseUrl: string): ProviderStreams {
  return {
    stream: (model, context, options) => decorateStream(streams.stream(model, context, options), model, baseUrl),
    streamSimple: (model, context, options) =>
      decorateStream(streams.streamSimple(model, context, options), model, baseUrl),
  };
}

export function createChatProvider(config: AppConfig): ChatProvider {
  const apiKey = config.openaiApiKey.trim();
  if (!apiKey) {
    throw new ConfigError("Missing required environment variable: OPENAI_API_KEY", "OPENAI_API_KEY");
  }

  const model: Model<"openai-completions"> = {
    id: config.openaiModel,
    name: config.openaiModel,
    api: "openai-completions",
    provider: CHAT_PROVIDER_ID,
    baseUrl: config.openaiBaseUrl,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: config.contextWindow ?? DEFAULT_CONTEXT_WINDOW,
    maxTokens: config.maxTokens ?? DEFAULT_MAX_TOKENS,
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      supportsUsageInStreaming: false,
      supportsFinishReason: false,
      supportsStrictMode: false,
      maxTokensField: "max_tokens",
    },
  };

  const provider = createProvider({
    id: CHAT_PROVIDER_ID,
    name: "OpenAI-compatible",
    baseUrl: config.openaiBaseUrl,
    auth: {
      apiKey: {
        name: "OpenAI-compatible API key",
        resolve: async () => ({ auth: { apiKey }, source: "OPENAI_API_KEY" }),
      },
    },
    models: [model],
    api: withBaseUrlErrors(openAICompletionsApi(), config.openaiBaseUrl),
  });

  const models = createModels();
  models.setProvider(provider);

  return { providerId: CHAT_PROVIDER_ID, models, model };
}
