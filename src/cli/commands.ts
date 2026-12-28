import type { BerufenetIndex } from "../berufenet/index.js";
import { getJob, listFacets, searchJobs, toJobUrl } from "../berufenet/search.js";
import type { UiLanguage } from "../config.js";
import { t } from "../i18n.js";

export const EXIT_SENTINEL = Symbol("exit");
export type CommandResult = string[] | typeof EXIT_SENTINEL;

export type SlashCommand =
  | { name: "help" }
  | { name: "new" }
  | { name: "facets" }
  | { name: "search"; query: string }
  | { name: "job"; id: string; section?: string }
  | { name: "quit" }
  | { name: "unknown"; command: string };

export interface CommandDependencies {
  index: BerufenetIndex;
  uiLanguage: UiLanguage;
  clearHistory: () => void;
}

const DEFAULT_SEARCH_LIMIT = 10;
const COMMAND_PATTERN = /^\/(\S*)(?:\s+([\s\S]*))?$/;

export function parseCommand(input: string): SlashCommand | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) {
    return null;
  }
  const match = COMMAND_PATTERN.exec(trimmed);
  const rawName = (match?.[1] ?? "").toLowerCase();
  const rest = (match?.[2] ?? "").trim();

  switch (rawName) {
    case "help":
      return { name: "help" };
    case "new":
      return { name: "new" };
    case "facets":
      return { name: "facets" };
    case "search":
      return { name: "search", query: rest };
    case "job": {
      const [id = "", ...sectionParts] = rest.split(/\s+/);
      const section = sectionParts.join(" ").trim();
      return section ? { name: "job", id, section } : { name: "job", id };
    }
    case "quit":
      return { name: "quit" };
    default:
      return { name: "unknown", command: `/${rawName}` };
  }
}

function helpLines(language: UiLanguage): string[] {
  return [
    t(language, "helpTitle"),
    t(language, "helpHelp"),
    t(language, "helpNew"),
    t(language, "helpFacets"),
    t(language, "helpSearch"),
    t(language, "helpJob"),
    t(language, "helpQuit"),
  ];
}

function facetLines(language: UiLanguage, values: { value: string; count: number }[]): string[] {
  if (values.length === 0) {
    return [t(language, "facetsEmpty")];
  }
  return values.map(({ value, count }) => t(language, "facetLine", { value, count }));
}

function facetsOutput(language: UiLanguage, index: BerufenetIndex): string[] {
  const facets = listFacets(index);
  return [
    t(language, "facetsHeadingBerufstyp"),
    ...facetLines(language, facets.berufstyp),
    "",
    t(language, "facetsHeadingBerufsgruppe"),
    ...facetLines(language, facets.berufsgruppe),
  ];
}

function searchOutput(language: UiLanguage, index: BerufenetIndex, query: string): string[] {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) {
    return [t(language, "searchUsage")];
  }
  const results = searchJobs(index, trimmedQuery, { limit: DEFAULT_SEARCH_LIMIT });
  if (results.length === 0) {
    return [t(language, "searchNoResults", { query: trimmedQuery })];
  }
  const lines = [t(language, "searchHeading", { query: trimmedQuery })];
  for (const result of results) {
    lines.push(
      t(language, "searchResult", {
        id: result.id,
        title: result.title,
        berufstyp: result.berufstyp,
        url: result.url,
      }),
    );
    if (result.snippet) {
      lines.push(t(language, "searchSnippet", { snippet: result.snippet }));
    }
  }
  return lines;
}

function jobOutput(language: UiLanguage, index: BerufenetIndex, id: string, sectionQuery?: string): string[] {
  const trimmedId = id.trim();
  if (!trimmedId) {
    return [t(language, "jobUsage")];
  }
  const doc = getJob(index, trimmedId);
  if (!doc) {
    return [t(language, "jobNotFound", { id: trimmedId })];
  }
  const trimmedSection = sectionQuery?.trim() ?? "";
  const sectionFilter = trimmedSection.toLowerCase();
  const sections = sectionFilter
    ? doc.sections.filter((section) => section.heading.toLowerCase().includes(sectionFilter))
    : doc.sections;
  if (sectionFilter && sections.length === 0) {
    return [t(language, "jobSectionNotFound", { section: trimmedSection, id: doc.id })];
  }

  const lines = [
    t(language, "jobTitle", { title: doc.title, id: doc.id }),
    t(language, "jobMeta", { berufstyp: doc.berufstyp, berufsgruppe: doc.berufsgruppe }),
  ];
  if (doc.bezeichnung) {
    lines.push(t(language, "jobBezeichnung", { bezeichnung: doc.bezeichnung }));
  }
  lines.push(t(language, "jobQuelle", { quelle: toJobUrl(doc) }));
  for (const section of sections) {
    lines.push("", section.heading, section.text);
  }
  return lines;
}

export function handleCommand(command: SlashCommand, deps: CommandDependencies): CommandResult {
  const { index, uiLanguage: language } = deps;

  switch (command.name) {
    case "help":
      return helpLines(language);
    case "new":
      deps.clearHistory();
      return [t(language, "historyCleared")];
    case "facets":
      return facetsOutput(language, index);
    case "search":
      return searchOutput(language, index, command.query);
    case "job":
      return jobOutput(language, index, command.id, command.section);
    case "quit":
      return EXIT_SENTINEL;
    case "unknown":
      return [t(language, "unknownCommand", { command: command.command })];
  }
}
