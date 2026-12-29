import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, Model, Models } from "@earendil-works/pi-ai";

const EMPTY_USAGE: AssistantMessage["usage"] = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function createOpeningAssistantMessage(text: string, model: Model<any>): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: EMPTY_USAGE,
    stopReason: "stop",
    timestamp: Date.now(),
  };
}

export interface ToolCallStart {
  toolCallId: string;
  toolName: string;
  args: unknown;
}

export interface ChatAgentHandlers {
  onText?: (delta: string) => void;
  onToolCall?: (call: ToolCallStart) => void;
}

export interface ChatAgentOptions {
  models: Models;
  model: Model<any>;
  systemPrompt: string;
  tools: AgentTool<any>[];
  openingMessage?: string;
}

export class ChatAgent {
  private readonly agent: Agent;
  private readonly unsubscribe: () => void;
  private readonly openingMessage?: AssistantMessage;
  private handlers: ChatAgentHandlers = {};
  private resolveEnd?: () => void;

  constructor(options: ChatAgentOptions) {
    this.openingMessage = options.openingMessage
      ? createOpeningAssistantMessage(options.openingMessage, options.model)
      : undefined;
    this.agent = new Agent({
      initialState: {
        systemPrompt: options.systemPrompt,
        model: options.model,
        tools: options.tools,
        ...(this.openingMessage ? { messages: [this.openingMessage] } : {}),
      },
      streamFn: options.models.streamSimple.bind(options.models),
    });
    this.unsubscribe = this.agent.subscribe((event) => {
      if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
        this.handlers.onText?.(event.assistantMessageEvent.delta);
        return;
      }
      if (event.type === "tool_execution_start") {
        this.handlers.onToolCall?.({
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          args: event.args,
        });
        return;
      }
      if (event.type === "agent_end") {
        this.resolveEnd?.();
      }
    });
  }

  async send(userMessage: string, handlers: ChatAgentHandlers = {}): Promise<void> {
    this.handlers = handlers;
    const ended = new Promise<void>((resolve) => {
      this.resolveEnd = resolve;
    });
    try {
      await Promise.all([this.agent.prompt(userMessage), ended]);
    } finally {
      this.handlers = {};
      this.resolveEnd = undefined;
    }
    const errorMessage = this.agent.state.errorMessage;
    if (errorMessage) {
      throw new Error(errorMessage);
    }
  }

  clear(): void {
    this.agent.reset();
    if (this.openingMessage) {
      this.agent.state.messages = [...this.agent.state.messages, this.openingMessage];
    }
  }

  dispose(): void {
    this.unsubscribe();
    this.agent.abort();
  }
}
