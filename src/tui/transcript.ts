import {
  Container,
  Markdown,
  ScrollView,
  Spacer,
  Text,
  type Component,
} from "@earendil-works/pi-tui";
import type { ChatTheme } from "./theme.js";

export type SystemLineStyle = "plain" | "dim" | "accent" | "error" | "success";

export class UserMessage implements Component {
  private readonly markdown: Markdown;

  constructor(text: string, theme: ChatTheme) {
    this.markdown = new Markdown(text, 1, 1, theme.markdown, theme.userMessageStyle);
  }

  render(width: number): readonly string[] {
    return this.markdown.render(width);
  }

  invalidate(): void {
    this.markdown.invalidate();
  }
}

export class AssistantMessage implements Component {
  private text = "";
  private readonly markdown: Markdown;
  private readonly requestRender: () => void;

  constructor(theme: ChatTheme, requestRender: () => void = () => undefined) {
    this.requestRender = requestRender;
    this.markdown = new Markdown("", 1, 1, theme.markdown, { color: (text) => theme.assistant(text) });
  }

  getText(): string {
    return this.text;
  }

  setText(text: string): void {
    if (text === this.text) {
      return;
    }
    this.text = text;
    this.markdown.setText(text);
    this.requestRender();
  }

  appendText(delta: string): void {
    this.setText(this.text + delta);
  }

  render(width: number): readonly string[] {
    return this.markdown.render(width);
  }

  invalidate(): void {
    this.markdown.invalidate();
  }
}

export class NoticeLine implements Component {
  private readonly text: Text;

  constructor(message: string, style: (text: string) => string) {
    this.text = new Text(style(message), 1, 0);
  }

  render(width: number): readonly string[] {
    return this.text.render(width);
  }

  invalidate(): void {
    this.text.invalidate();
  }
}

export interface TranscriptOptions {
  theme: ChatTheme;
  requestRender?: () => void;
}

export class Transcript implements Component {
  readonly document = new Container();
  readonly scrollView: ScrollView;
  private readonly theme: ChatTheme;
  private readonly requestRender: () => void;
  private activeAssistant?: AssistantMessage;
  private loading?: Component;

  constructor(options: TranscriptOptions) {
    this.theme = options.theme;
    this.requestRender = options.requestRender ?? (() => undefined);
    this.scrollView = new ScrollView(this.document, {
      follow: "end",
      primary: true,
      overscroll: "chain",
    });
  }

  render(width: number): readonly string[] {
    return this.document.render(width);
  }

  invalidate(): void {
    this.document.invalidate();
    this.scrollView.invalidate();
  }

  private changed(): void {
    this.invalidate();
    this.requestRender();
  }

  clear(): void {
    this.document.clear();
    this.activeAssistant = undefined;
    this.loading = undefined;
    this.changed();
  }

  addUserMessage(text: string): UserMessage {
    this.activeAssistant = undefined;
    const message = new UserMessage(text, this.theme);
    this.document.addChild(message);
    this.changed();
    return message;
  }

  appendAssistantText(delta: string): AssistantMessage {
    if (!this.activeAssistant) {
      this.activeAssistant = new AssistantMessage(this.theme, () => this.requestRender());
      this.document.addChild(this.activeAssistant);
    }
    this.activeAssistant.appendText(delta);
    this.changed();
    return this.activeAssistant;
  }

  finishAssistantMessage(): void {
    this.activeAssistant = undefined;
  }

  addSystemLine(message: string, style: SystemLineStyle = "plain"): NoticeLine {
    const line = new NoticeLine(message, this.styleFor(style));
    this.document.addChild(line);
    this.changed();
    return line;
  }

  addSpacer(): Spacer {
    const spacer = new Spacer();
    this.document.addChild(spacer);
    this.changed();
    return spacer;
  }

  addError(message: string): NoticeLine {
    return this.addSystemLine(message, "error");
  }

  addNotice(message: string): NoticeLine {
    return this.addSystemLine(message, "dim");
  }

  showLoading(component: Component): void {
    if (this.loading) {
      this.document.removeChild(this.loading);
    }
    this.loading = component;
    this.document.addChild(component);
    this.changed();
  }

  hideLoading(): void {
    if (!this.loading) {
      return;
    }
    this.document.removeChild(this.loading);
    this.loading = undefined;
    this.changed();
  }

  private styleFor(style: SystemLineStyle): (text: string) => string {
    switch (style) {
      case "dim":
        return (text) => this.theme.dim(text);
      case "accent":
        return (text) => this.theme.accent(text);
      case "error":
        return (text) => this.theme.error(text);
      case "success":
        return (text) => this.theme.success(text);
      default:
        return (text) => this.theme.assistant(text);
    }
  }
}
