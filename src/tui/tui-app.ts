import {
  CombinedAutocompleteProvider,
  Editor,
  isViewportTUI,
  Loader,
  ProcessTerminal,
  TuiAltScreen,
  VStack,
  type SlashCommand as PiSlashCommand,
  type Terminal,
  type TUI,
} from "@earendil-works/pi-tui";
import type { ChatAgent } from "../core/agent.js";
import type { BerufenetIndex } from "../core/berufenet/index.js";
import { EXIT_SENTINEL, handleCommand, parseCommand, type SlashCommand } from "../core/commands.js";
import type { UiLanguage } from "../core/config.js";
import { formatApiError } from "../core/format.js";
import { t } from "../core/i18n.js";
import { Footer } from "./footer.js";
import { tuiT } from "./i18n.js";
import { createChatTheme, type ChatTheme } from "./theme.js";
import { Transcript } from "./transcript.js";

export type ChatTuiAgent = Pick<ChatAgent, "send" | "clear">;

export interface ChatTuiOptions {
  agent: ChatTuiAgent;
  index: BerufenetIndex;
  uiLanguage: UiLanguage;
  openingMessage?: string;
  cwd?: string;
  theme?: ChatTheme;
  tui?: TUI;
  terminal?: Terminal;
  onExit?: () => void;
}

export function createSlashCommands(language: UiLanguage): PiSlashCommand[] {
  return [
    { name: "help", description: t(language, "commandHelpDescription") },
    { name: "new", description: t(language, "commandNewDescription") },
    { name: "facets", description: t(language, "commandFacetsDescription") },
    {
      name: "search",
      description: t(language, "commandSearchDescription"),
      argumentHint: t(language, "commandSearchArgumentHint"),
    },
    {
      name: "job",
      description: t(language, "commandJobDescription"),
      argumentHint: t(language, "commandJobArgumentHint"),
    },
    { name: "quit", description: t(language, "commandQuitDescription") },
  ];
}

export function createAutocompleteProvider(language: UiLanguage, cwd: string): CombinedAutocompleteProvider {
  return new CombinedAutocompleteProvider(createSlashCommands(language), cwd);
}

export class ChatTui {
  readonly tui: TUI;
  readonly transcript: Transcript;
  readonly footer: Footer;
  readonly editor: Editor;
  readonly autocompleteProvider: CombinedAutocompleteProvider;

  private readonly agent: ChatTuiAgent;
  private readonly index: BerufenetIndex;
  private readonly uiLanguage: UiLanguage;
  private readonly openingMessage: string;
  private readonly theme: ChatTheme;
  private readonly onExit?: () => void;
  private streaming = false;
  private loader?: Loader;
  private resolveExit?: () => void;
  private tuiStarted = false;
  private disposed = false;
  private exited = false;

  constructor(options: ChatTuiOptions) {
    this.agent = options.agent;
    this.index = options.index;
    this.uiLanguage = options.uiLanguage;
    this.openingMessage = options.openingMessage ?? t(this.uiLanguage, "firstAssistantMessage");
    this.theme = options.theme ?? createChatTheme();
    this.onExit = options.onExit;

    const terminal = options.terminal ?? new ProcessTerminal();
    this.tui = options.tui ?? new TuiAltScreen(terminal);

    this.transcript = new Transcript({
      theme: this.theme,
      requestRender: () => {
        if (this.tuiStarted) {
          this.tui.requestRender();
        }
      },
    });
    this.footer = new Footer({
      hint: tuiT(this.uiLanguage, "footerHint"),
      theme: this.theme,
    });
    this.editor = new Editor(this.tui, this.theme.editor, { paddingX: 1, autocompleteMaxVisible: 6 });
    this.autocompleteProvider = createAutocompleteProvider(this.uiLanguage, options.cwd ?? process.cwd());
    this.editor.setAutocompleteProvider(this.autocompleteProvider);
    this.editor.onSubmit = (text) => {
      void this.handleSubmit(text);
    };

    const dock = new VStack([
      { component: this.editor, shrink: 1, minSize: 3 },
      { component: this.footer, shrink: 1, minSize: 0 },
    ]);
    const layoutRoot = new VStack([
      { component: this.transcript.scrollView, basis: 0, grow: 1, shrink: 1, minSize: 1 },
      { component: dock, basis: "auto", grow: 0, shrink: 1, minSize: 1 },
    ]);
    if (isViewportTUI(this.tui)) {
      this.tui.setLayoutRoot(layoutRoot);
    }

    this.tui.setFocus(this.editor);

    this.seedTranscript();
  }

  private seedTranscript(): void {
    this.transcript.appendAssistantText(this.openingMessage);
    this.transcript.finishAssistantMessage();
    this.transcript.addSystemLine(
      `${tuiT(this.uiLanguage, "autocompleteHint")} · ${tuiT(this.uiLanguage, "editorHint")}`,
      "dim",
    );
    this.transcript.addSpacer();
  }

  get isStreaming(): boolean {
    return this.streaming;
  }

  get hasExited(): boolean {
    return this.exited;
  }

  start(): Promise<void> {
    if (this.exited) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.resolveExit = resolve;
      this.tuiStarted = true;
      this.tui.start();
    }).finally(() => {
      this.dispose();
    });
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.stopLoader();
    if (this.tuiStarted) {
      this.tui.stop();
    }
  }

  async handleSubmit(input: string): Promise<void> {
    const message = input.trim();
    if (!message || this.exited || this.streaming) {
      return;
    }
    this.editor.addToHistory(message);

    const command = parseCommand(message);
    if (command) {
      this.runCommand(command);
      return;
    }

    this.transcript.addUserMessage(message);
    await this.sendToAgent(message);
  }

  private runCommand(command: SlashCommand): void {
    let cleared = false;
    const result = handleCommand(command, {
      index: this.index,
      uiLanguage: this.uiLanguage,
      clearHistory: () => {
        this.agent.clear();
        this.transcript.clear();
        cleared = true;
      },
    });
    if (result === EXIT_SENTINEL) {
      this.exit();
      return;
    }
    const style = command.name === "unknown" ? "error" : "plain";
    for (const line of result) {
      this.transcript.addSystemLine(line, style);
    }
    if (cleared) {
      this.seedTranscript();
    }
  }

  private async sendToAgent(message: string): Promise<void> {
    this.streaming = true;
    this.editor.disableSubmit = true;
    this.startLoader();
    try {
      await this.agent.send(message, {
        onText: (delta) => {
          if (!delta) {
            return;
          }
          this.stopLoader();
          this.transcript.appendAssistantText(delta);
        },
        onToolCall: () => {
          this.transcript.finishAssistantMessage();
          this.startLoader();
        },
      });
    } catch (error) {
      this.stopLoader();
      this.transcript.addError(formatApiError(this.uiLanguage, error));
    } finally {
      this.stopLoader();
      this.streaming = false;
      this.editor.disableSubmit = false;
      this.transcript.finishAssistantMessage();
      if (this.tuiStarted) {
        this.tui.requestRender();
      }
    }
  }

  private startLoader(): void {
    this.stopLoader();
    const loader = new Loader(
      this.tui,
      (text) => this.theme.accent(text),
      (text) => this.theme.dim(text),
      tuiT(this.uiLanguage, "loading"),
    );
    this.loader = loader;
    this.transcript.showLoading(loader);
    loader.start();
  }

  private stopLoader(): void {
    const loader = this.loader;
    if (!loader) {
      return;
    }
    this.loader = undefined;
    loader.stop();
    this.transcript.hideLoading();
  }

  private exit(): void {
    if (this.exited) {
      return;
    }
    this.exited = true;
    this.dispose();
    this.onExit?.();
    this.resolveExit?.();
  }
}

export async function startChatTui(options: ChatTuiOptions): Promise<void> {
  const app = new ChatTui(options);
  await app.start();
}
