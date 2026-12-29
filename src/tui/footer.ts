import { visibleWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";
import type { ChatTheme } from "./theme.js";

export interface FooterOptions {
  hint: string;
  theme: ChatTheme;
}

export class Footer implements Component {
  private readonly hint: string;
  private readonly theme: ChatTheme;

  constructor(options: FooterOptions) {
    this.hint = options.hint;
    this.theme = options.theme;
  }

  render(width: number): readonly string[] {
    const paddingX = width >= 3 ? 1 : 0;
    const contentWidth = Math.max(1, width - paddingX * 2);
    return wrapTextWithAnsi(this.theme.dim(this.hint), contentWidth).map((wrapped) =>
      this.padLine(wrapped, width, paddingX),
    );
  }

  invalidate(): void {}

  private padLine(line: string, width: number, paddingX: number): string {
    const padding = " ".repeat(paddingX);
    const remaining = Math.max(0, width - paddingX * 2 - visibleWidth(line));
    return `${padding}${line}${" ".repeat(remaining)}${padding}`;
  }
}
