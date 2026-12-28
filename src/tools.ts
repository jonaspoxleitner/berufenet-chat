import type { AgentTool } from "@earendil-works/pi-agent-core";
import { compile, int, obj, opt, str, type ParseResult } from "@earendil-works/pi-schema";
import type { BerufenetIndex } from "./berufenet/index.js";
import { getJob, listFacets, listJobs, searchJobs, toJobUrl } from "./berufenet/search.js";
import type { JobSummary } from "./berufenet/types.js";

export const MAX_SECTION_CHARS = 3000;

const TRUNCATION_SUFFIX = "... [gekürzt]";

const searchJobsParameters = obj({
  query: str({ description: "Suchbegriff oder Stichworte zum Beruf", minLength: 1 }),
  berufstyp: opt(str({ description: "Optionaler Berufstyp-Filter (exakter Wert aus list_facets)" })),
  berufsgruppe: opt(str({ description: "Optionaler Berufsgruppe-Filter (exakter Wert aus list_facets)" })),
  limit: opt(int({ description: "Maximale Anzahl Treffer (1-50)", minimum: 1, maximum: 50 })),
  offset: opt(int({ description: "Anzahl zu überspringender Treffer", minimum: 0 })),
});

const listJobsParameters = obj({
  berufstyp: opt(str({ description: "Optionaler Berufstyp-Filter (exakter Wert aus list_facets)" })),
  berufsgruppe: opt(str({ description: "Optionaler Berufsgruppe-Filter (exakter Wert aus list_facets)" })),
  limit: opt(int({ description: "Maximale Anzahl Berufe (1-100)", minimum: 1, maximum: 100 })),
  offset: opt(int({ description: "Anzahl zu überspringender Berufe", minimum: 0 })),
});

const getJobParameters = obj({
  id: str({ description: "ID des Berufs", minLength: 1 }),
  section: opt(
    str({
      description: "Optionaler Abschnittstitel oder Teilstring, um nur passende Abschnitte zurückzugeben",
      minLength: 1,
    }),
  ),
});

const listFacetsParameters = obj({});

const searchJobsValidator = compile(searchJobsParameters, { coerce: true });
const listJobsValidator = compile(listJobsParameters, { coerce: true });
const getJobValidator = compile(getJobParameters, { coerce: true });
const listFacetsValidator = compile(listFacetsParameters, { coerce: true });

function validateInput<T>(validator: { parse(value: unknown): ParseResult<T> }, toolName: string, value: unknown): T {
  const result = validator.parse(value);
  if (result.ok) {
    return result.value;
  }
  const detail = result.errors.map((error) => `${error.path || "/"}: ${error.message}`).join("; ");
  throw new Error(`Invalid arguments for ${toolName}: ${detail}`);
}

function textResult(value: unknown): { content: { type: "text"; text: string }[]; details: Record<string, never> } {
  return { content: [{ type: "text", text: JSON.stringify(value) }], details: {} };
}

function compactJob(job: JobSummary): Pick<JobSummary, "id" | "title" | "berufstyp" | "berufsgruppe" | "url"> {
  return {
    id: job.id,
    title: job.title,
    berufstyp: job.berufstyp,
    berufsgruppe: job.berufsgruppe,
    url: job.url,
  };
}

function capSectionText(text: string): string {
  if (text.length <= MAX_SECTION_CHARS) {
    return text;
  }
  const cut = text.slice(0, MAX_SECTION_CHARS - TRUNCATION_SUFFIX.length).trimEnd();
  return `${cut}${TRUNCATION_SUFFIX}`;
}

export function createTools(index: BerufenetIndex): AgentTool<any>[] {
  const searchJobsTool: AgentTool<typeof searchJobsParameters> = {
    name: "search_jobs",
    label: "Search Jobs",
    description:
      "Sucht Berufe in BERUFENET nach Stichworten. Liefert kompakte Treffer mit ID, Titel, Berufstyp, " +
      "Berufsgruppe, BERUFENET-URL und Textausschnitt. Optional nach Berufstyp und Berufsgruppe filterbar.",
    parameters: searchJobsParameters,
    execute: async (_toolCallId, params) => {
      const input = validateInput(searchJobsValidator, "search_jobs", params);
      const results = searchJobs(index, input.query, {
        berufstyp: input.berufstyp,
        berufsgruppe: input.berufsgruppe,
        limit: input.limit,
        offset: input.offset,
      }).map((result) => ({
        id: result.id,
        title: result.title,
        berufstyp: result.berufstyp,
        berufsgruppe: result.berufsgruppe,
        url: result.url,
        snippet: result.snippet,
      }));
      return textResult({ results });
    },
  };

  const listJobsTool: AgentTool<typeof listJobsParameters> = {
    name: "list_jobs",
    label: "List Jobs",
    description:
      "Listet Berufe auf, optional gefiltert nach Berufstyp und Berufsgruppe. Liefert die Gesamtzahl und " +
      "kompakte Berufsangaben inklusive BERUFENET-URL.",
    parameters: listJobsParameters,
    execute: async (_toolCallId, params) => {
      const input = validateInput(listJobsValidator, "list_jobs", params);
      const listed = listJobs(index, {
        berufstyp: input.berufstyp,
        berufsgruppe: input.berufsgruppe,
        limit: input.limit,
        offset: input.offset,
      });
      return textResult({ total: listed.total, jobs: listed.jobs.map(compactJob) });
    },
  };

  const getJobTool: AgentTool<typeof getJobParameters> = {
    name: "get_job",
    label: "Get Job",
    description:
      "Ruft einen Beruf anhand seiner ID ab und liefert seine BERUFENET-URL. Optional kann ein Abschnitt " +
      "über einen Teilstring des Titels ausgewählt werden; sehr lange Abschnitte werden gekürzt.",
    parameters: getJobParameters,
    execute: async (_toolCallId, params) => {
      const input = validateInput(getJobValidator, "get_job", params);
      const doc = getJob(index, input.id);
      if (!doc) {
        throw new Error(`Unknown job id: ${input.id}`);
      }
      const sectionFilter = input.section?.trim().toLowerCase();
      const sections = sectionFilter
        ? doc.sections.filter((section) => section.heading.toLowerCase().includes(sectionFilter))
        : doc.sections;
      if (sectionFilter && sections.length === 0) {
        throw new Error(`Unknown section "${input.section}" for job ${doc.id}`);
      }
      return textResult({
        id: doc.id,
        title: doc.title,
        berufstyp: doc.berufstyp,
        berufsgruppe: doc.berufsgruppe,
        bezeichnung: doc.bezeichnung,
        quelle: doc.quelle,
        url: toJobUrl(doc),
        sections: sections.map((section) => ({
          heading: section.heading,
          level: section.level,
          text: capSectionText(section.text),
        })),
      });
    },
  };

  const listFacetsTool: AgentTool<typeof listFacetsParameters> = {
    name: "list_facets",
    label: "List Facets",
    description: "Listet alle Berufstyp- und Berufsgruppe-Werte mit ihren aktuellen Anzahlen auf.",
    parameters: listFacetsParameters,
    execute: async (_toolCallId, params) => {
      validateInput(listFacetsValidator, "list_facets", params);
      return textResult(listFacets(index));
    },
  };

  return [searchJobsTool, listJobsTool, getJobTool, listFacetsTool];
}
