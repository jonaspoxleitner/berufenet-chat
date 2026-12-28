import type { UiLanguage } from "./config.js";

const de = {
  firstAssistantMessage:
    "Guten Tag! Ich helfe Ihnen gern bei der Berufssuche. " +
    "Sagen Sie mir einfach, was Sie beruflich suchen oder erreichen möchten – " +
    "ich schlage Ihnen passende Berufe vor.",
  bannerHint: "Tippe /help für eine Übersicht der Befehle.",
  autocompleteHint: "Tippe / für Befehle",
  editorHint: "Enter sendet · Umschalt+Enter fügt eine neue Zeile ein",
  footerHint: "Enter senden · Umschalt+Enter neue Zeile",
  loading: "Antwort wird geladen …",
  commandHelpDescription: "Diese Hilfe anzeigen",
  commandNewDescription: "Neuen Chat starten",
  commandFacetsDescription: "Berufstypen und Berufsgruppen mit Anzahlen anzeigen",
  commandSearchDescription: "Berufe direkt durchsuchen",
  commandSearchArgumentHint: "<Begriff>",
  commandJobDescription: "Berufsdetails direkt anzeigen",
  commandJobArgumentHint: "<ID> [Abschnitt]",
  commandQuitDescription: "Chat beenden",
  prompt: "Du> ",
  exitMessage: "Auf Wiedersehen!",
  unknownCommand: "Unbekannter Befehl: {command}. Tippe /help für eine Übersicht.",
  helpTitle: "Verfügbare Befehle:",
  helpHelp: "/help – diese Hilfe anzeigen",
  helpNew: "/new – neuen Chat starten",
  helpFacets: "/facets – Berufstypen und Berufsgruppen mit Anzahlen anzeigen",
  helpSearch: "/search <Begriff> – Berufe direkt durchsuchen",
  helpJob: "/job <ID> [Abschnitt] – Berufsdetails direkt anzeigen",
  helpQuit: "/quit – Chat beenden",
  historyCleared: "Neuer Chat gestartet.",
  facetsHeadingBerufstyp: "Berufstypen:",
  facetsHeadingBerufsgruppe: "Berufsgruppen:",
  facetsEmpty: "(keine)",
  facetLine: "- {value}: {count}",
  searchUsage: "Verwendung: /search <Begriff>",
  searchHeading: "Suchergebnisse für \"{query}\":",
  searchNoResults: "Keine Treffer für \"{query}\".",
  searchResult: "- {id}: {title} ({berufstyp}) – {url}",
  searchSnippet: "  {snippet}",
  jobUsage: "Verwendung: /job <ID> [Abschnitt]",
  jobNotFound: "Kein Beruf mit ID {id} gefunden.",
  jobSectionNotFound: "Kein Abschnitt \"{section}\" bei Beruf {id} gefunden.",
  jobTitle: "{title} (ID {id})",
  jobMeta: "Berufstyp: {berufstyp} | Berufsgruppe: {berufsgruppe}",
  jobBezeichnung: "Bezeichnung: {bezeichnung}",
  jobQuelle: "Quelle: {quelle}",
  apiError: "Fehler bei der Modellanfrage: {message}",
  configError: "Konfigurationsfehler: {message}",
  configHint: "Bitte die .env-Datei prüfen (Vorlage: .env.example).",
  fatalError: "Unerwarteter Fehler: {message}",
} as const;

export type MessageKey = keyof typeof de;

const en: Record<MessageKey, string> = {
  firstAssistantMessage:
    "Hello! I'm happy to help you find a suitable occupation. " +
    "Just tell me what you're looking for or what you'd like to achieve – " +
    "I'll suggest suitable occupations.",
  bannerHint: "Type /help for an overview of commands.",
  autocompleteHint: "Type / for commands",
  editorHint: "Enter sends · Shift+Enter adds a new line",
  footerHint: "Enter send · Shift+Enter new line",
  loading: "Waiting for response…",
  commandHelpDescription: "Show this help",
  commandNewDescription: "Start a new chat",
  commandFacetsDescription: "List job types and occupational groups with counts",
  commandSearchDescription: "Search occupations directly",
  commandSearchArgumentHint: "<query>",
  commandJobDescription: "Show occupation details directly",
  commandJobArgumentHint: "<ID> [section]",
  commandQuitDescription: "Quit the chat",
  prompt: "You> ",
  exitMessage: "Goodbye!",
  unknownCommand: "Unknown command: {command}. Type /help for an overview.",
  helpTitle: "Available commands:",
  helpHelp: "/help – show this help",
  helpNew: "/new – start a new chat",
  helpFacets: "/facets – list job types and occupational groups with counts",
  helpSearch: "/search <query> – search occupations directly",
  helpJob: "/job <ID> [section] – show occupation details directly",
  helpQuit: "/quit – quit the chat",
  historyCleared: "New chat started.",
  facetsHeadingBerufstyp: "Job types:",
  facetsHeadingBerufsgruppe: "Occupational groups:",
  facetsEmpty: "(none)",
  facetLine: "- {value}: {count}",
  searchUsage: "Usage: /search <query>",
  searchHeading: "Search results for \"{query}\":",
  searchNoResults: "No results for \"{query}\".",
  searchResult: "- {id}: {title} ({berufstyp}) – {url}",
  searchSnippet: "  {snippet}",
  jobUsage: "Usage: /job <ID> [section]",
  jobNotFound: "No occupation found with ID {id}.",
  jobSectionNotFound: "No section \"{section}\" found for occupation {id}.",
  jobTitle: "{title} (ID {id})",
  jobMeta: "Job type: {berufstyp} | Occupational group: {berufsgruppe}",
  jobBezeichnung: "Title: {bezeichnung}",
  jobQuelle: "Source: {quelle}",
  apiError: "Model request failed: {message}",
  configError: "Configuration error: {message}",
  configHint: "Please check the .env file (template: .env.example).",
  fatalError: "Unexpected error: {message}",
};

export const catalogs: Record<UiLanguage, Record<MessageKey, string>> = { de, en };

export type MessageParams = Record<string, string | number>;

export function t(language: UiLanguage | undefined, key: MessageKey, params?: MessageParams): string {
  const template = catalogs[language ?? "de"][key];
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}
