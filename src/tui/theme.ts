import {
  getTerminalColorMode,
  parseColor,
  styleText,
  type Color,
  type DefaultTextStyle,
  type EditorTheme,
  type MarkdownTheme,
  type SelectListTheme,
  type TextStyle,
} from "@earendil-works/pi-tui";

export interface ChatTheme {
  accent: (text: string) => string;
  dim: (text: string) => string;
  muted: (text: string) => string;
  user: (text: string) => string;
  userMessageBg: (text: string) => string;
  assistant: (text: string) => string;
  error: (text: string) => string;
  success: (text: string) => string;
  bold: (text: string) => string;
  italic: (text: string) => string;
  underline: (text: string) => string;
  strikethrough: (text: string) => string;
  markdown: MarkdownTheme;
  editor: EditorTheme;
  selectList: SelectListTheme;
  userMessageStyle: DefaultTextStyle;
}

export function createChatTheme(): ChatTheme {
  const accentColor = parseColor("okhsl(295 50% 67%)");
  const dimColor = parseColor("okhsl(229 8% 56%)");
  const mutedColor = parseColor("okhsl(229 6% 67%)");
  const textColor = parseColor("okhsl(234 3% 89%)");
  const errorColor = parseColor("okhsl(20 72% 67%)");
  const successColor = parseColor("okhsl(159 59% 67%)");
  const headingColor = parseColor("okhsl(83 88% 67%)");
  const linkColor = parseColor("okhsl(232 54% 67%)");
  const borderColor = parseColor("okhsl(229 8% 53%)");
  const userMessageBgColor = parseColor("okhsl(229 12% 22%)");

  const fg = (color: Color, text: string, attributes: Omit<TextStyle, "fg"> = {}): string =>
    styleText(text, { ...attributes, fg: color }, getTerminalColorMode());
  const userMessageBg = (text: string): string =>
    styleText(text, { bg: userMessageBgColor }, getTerminalColorMode());

  const selectList: SelectListTheme = {
    selectedPrefix: (text) => fg(accentColor, text),
    selectedText: (text) => fg(accentColor, text, { bold: true }),
    description: (text) => fg(mutedColor, text),
    scrollInfo: (text) => fg(dimColor, text),
    noMatch: (text) => fg(dimColor, text),
  };

  const markdown: MarkdownTheme = {
    heading: (text) => fg(headingColor, text, { bold: true }),
    link: (text) => fg(linkColor, text, { underline: true }),
    linkUrl: (text) => fg(mutedColor, text),
    code: (text) => fg(accentColor, text),
    codeBlock: (text) => fg(successColor, text),
    codeBlockBorder: (text) => fg(dimColor, text),
    quote: (text) => fg(mutedColor, text, { italic: true }),
    quoteBorder: (text) => fg(dimColor, text),
    hr: (text) => fg(dimColor, text),
    listBullet: (text) => fg(accentColor, text),
    bold: (text) => styleText(text, { bold: true }, getTerminalColorMode()),
    italic: (text) => styleText(text, { italic: true }, getTerminalColorMode()),
    strikethrough: (text) => styleText(text, { strikethrough: true }, getTerminalColorMode()),
    underline: (text) => styleText(text, { underline: true }, getTerminalColorMode()),
  };

  const editor: EditorTheme = {
    borderColor: (text) => fg(borderColor, text),
    selectList,
  };

  return {
    accent: (text) => fg(accentColor, text),
    dim: (text) => fg(dimColor, text),
    muted: (text) => fg(mutedColor, text),
    user: (text) => fg(accentColor, text),
    userMessageBg,
    assistant: (text) => fg(textColor, text),
    error: (text) => fg(errorColor, text),
    success: (text) => fg(successColor, text),
    bold: (text) => styleText(text, { bold: true }, getTerminalColorMode()),
    italic: (text) => styleText(text, { italic: true }, getTerminalColorMode()),
    underline: (text) => styleText(text, { underline: true }, getTerminalColorMode()),
    strikethrough: (text) => styleText(text, { strikethrough: true }, getTerminalColorMode()),
    markdown,
    editor,
    selectList,
    userMessageStyle: { color: (text) => fg(accentColor, text), bgColor: userMessageBg },
  };
}
