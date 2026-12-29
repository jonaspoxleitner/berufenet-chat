import type { UiLanguage } from "../core/config.js";
import type { MessageParams } from "../core/i18n.js";

const de = {
  bannerHint: "Tippe /help für eine Übersicht der Befehle.",
  autocompleteHint: "Tippe / für Befehle",
  editorHint: "Enter sendet · Umschalt+Enter fügt eine neue Zeile ein",
  footerHint: "Enter senden · Umschalt+Enter neue Zeile",
  loading: "Antwort wird geladen …",
  prompt: "Du> ",
  exitMessage: "Auf Wiedersehen!",
} as const;

export type TuiMessageKey = keyof typeof de;

const en: Record<TuiMessageKey, string> = {
  bannerHint: "Type /help for an overview of commands.",
  autocompleteHint: "Type / for commands",
  editorHint: "Enter sends · Shift+Enter adds a new line",
  footerHint: "Enter send · Shift+Enter new line",
  loading: "Waiting for response…",
  prompt: "You> ",
  exitMessage: "Goodbye!",
};

export const tuiCatalogs: Record<UiLanguage, Record<TuiMessageKey, string>> = { de, en };

export function tuiT(language: UiLanguage | undefined, key: TuiMessageKey, params?: MessageParams): string {
  const template = tuiCatalogs[language ?? "de"][key];
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}
