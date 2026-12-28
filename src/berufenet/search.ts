import type { BerufenetIndex } from "./index.js";
import type { Facets, JobDocument, JobSummary } from "./types.js";

const TITLE_BOOST = 3;
const BEZEICHNUNG_BOOST = 2;
const BM25_K1 = 1.5;
const BM25_B = 0.75;
const TITLE_PHRASE_BOOST = 5;
const DEFAULT_SEARCH_LIMIT = 10;
const DEFAULT_LIST_LIMIT = 20;
const SNIPPET_LENGTH = 200;
const TOKEN_PATTERN = /[\p{L}\p{N}]+/gu;

export interface Posting {
  docIndex: number;
  tf: number;
}

export interface SearchIndex {
  docCount: number;
  avgLength: number;
  docLengths: number[];
  normalizedTitles: string[];
  postings: Map<string, Posting[]>;
}

export interface SearchOptions {
  berufstyp?: string;
  berufsgruppe?: string;
  limit?: number;
  offset?: number;
}

export interface ListJobsOptions {
  berufstyp?: string;
  berufsgruppe?: string;
  limit?: number;
  offset?: number;
}

export interface ListJobsResult {
  total: number;
  jobs: JobSummary[];
}

export interface SearchResult extends JobSummary {
  score: number;
  snippet: string;
}

export interface FacetValue {
  value: string;
  count: number;
}

export interface FacetListing {
  berufstyp: FacetValue[];
  berufsgruppe: FacetValue[];
}

export function normalizeGerman(value: string): string {
  return value
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");
}

export function tokenize(value: string): string[] {
  const normalized = normalizeGerman(value);
  return normalized.match(TOKEN_PATTERN) ?? [];
}

export function toJobUrl(doc: Pick<JobDocument, "id" | "quelle">): string {
  const quelle = doc.quelle.trim();
  if (/^https?:\/\//i.test(quelle)) {
    try {
      new URL(quelle);
      return quelle;
    } catch {
      // Invalid URL falls back to the BERUFENET path.
    }
  }
  return `https://web.arbeitsagentur.de/berufenet/beruf/${doc.id}`;
}

export function toJobSummary(doc: JobDocument): JobSummary {
  return {
    id: doc.id,
    title: doc.title,
    berufstyp: doc.berufstyp,
    berufsgruppe: doc.berufsgruppe,
    bezeichnung: doc.bezeichnung,
    url: toJobUrl(doc),
  };
}

function addWeightedTokens(target: Map<string, number>, text: string, weight: number): number {
  const tokens = tokenize(text);
  for (const token of tokens) {
    target.set(token, (target.get(token) ?? 0) + weight);
  }
  return tokens.length * weight;
}

export function buildSearchIndex(documents: JobDocument[]): SearchIndex {
  const postings = new Map<string, Posting[]>();
  const docLengths: number[] = [];
  const normalizedTitles: string[] = [];
  let totalLength = 0;

  for (let docIndex = 0; docIndex < documents.length; docIndex += 1) {
    const doc = documents[docIndex];
    const termFrequencies = new Map<string, number>();
    let docLength = 0;

    docLength += addWeightedTokens(termFrequencies, doc.title, TITLE_BOOST);
    docLength += addWeightedTokens(termFrequencies, doc.bezeichnung, BEZEICHNUNG_BOOST);
    for (const section of doc.sections) {
      docLength += addWeightedTokens(termFrequencies, `${section.heading}\n${section.text}`, 1);
    }

    docLengths.push(docLength);
    normalizedTitles.push(` ${tokenize(doc.title).join(" ")} `);
    totalLength += docLength;

    for (const [term, tf] of termFrequencies) {
      let list = postings.get(term);
      if (!list) {
        list = [];
        postings.set(term, list);
      }
      list.push({ docIndex, tf });
    }
  }

  const docCount = documents.length;
  return {
    docCount,
    avgLength: docCount > 0 ? totalLength / docCount : 0,
    docLengths,
    normalizedTitles,
    postings,
  };
}

function matchesFilters(doc: JobDocument, options: { berufstyp?: string; berufsgruppe?: string }): boolean {
  if (options.berufstyp !== undefined && doc.berufstyp !== options.berufstyp) {
    return false;
  }
  if (options.berufsgruppe !== undefined && doc.berufsgruppe !== options.berufsgruppe) {
    return false;
  }
  return true;
}

function clampWindow(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.floor(value));
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncateWindow(text: string, start: number, length: number): string {
  const end = Math.min(text.length, start + length);
  let slice = text.slice(start, end);
  if (start > 0) {
    const firstSpace = slice.indexOf(" ");
    if (firstSpace > 0 && firstSpace < 20) {
      slice = slice.slice(firstSpace + 1);
    }
  }
  if (end < text.length) {
    const lastSpace = slice.lastIndexOf(" ");
    if (lastSpace > slice.length - 20 && lastSpace > 0) {
      slice = slice.slice(0, lastSpace);
    }
  }
  return `${start > 0 ? "..." : ""}${slice}${end < text.length ? "..." : ""}`;
}

function snippetFromText(text: string, queryTokens: ReadonlySet<string>): string {
  const collapsed = collapseWhitespace(text);
  if (!collapsed) {
    return "";
  }

  let firstMatch = -1;
  for (const match of collapsed.matchAll(TOKEN_PATTERN)) {
    if (queryTokens.has(normalizeGerman(match[0]))) {
      firstMatch = match.index;
      break;
    }
  }
  if (firstMatch < 0) {
    return truncateWindow(collapsed, 0, SNIPPET_LENGTH);
  }
  const start = Math.max(0, firstMatch - Math.floor(SNIPPET_LENGTH / 3));
  return truncateWindow(collapsed, start, SNIPPET_LENGTH);
}

function extractSnippet(doc: JobDocument, queryTokens: ReadonlySet<string>): string {
  let bestText = "";
  let bestScore = -1;

  for (const section of doc.sections) {
    const collapsed = collapseWhitespace(section.text);
    if (!collapsed) {
      continue;
    }
    const found = new Set<string>();
    for (const token of tokenize(collapsed)) {
      if (queryTokens.has(token)) {
        found.add(token);
      }
    }
    const score = found.size;
    if (score > bestScore) {
      bestScore = score;
      bestText = collapsed;
    }
    if (score === queryTokens.size) {
      break;
    }
  }

  if (!bestText) {
    bestText = collapseWhitespace(doc.bezeichnung || doc.title);
  }
  return snippetFromText(bestText, queryTokens);
}

export function searchJobs(index: BerufenetIndex, query: string, options: SearchOptions = {}): SearchResult[] {
  const queryTokens = [...new Set(tokenize(query))];
  if (queryTokens.length === 0 || index.searchIndex.docCount === 0) {
    return [];
  }

  const limit = clampWindow(options.limit, DEFAULT_SEARCH_LIMIT);
  const offset = clampWindow(options.offset, 0);
  if (limit === 0) {
    return [];
  }

  const { docCount, avgLength, docLengths, normalizedTitles, postings } = index.searchIndex;
  const scores = new Map<number, number>();

  for (const term of queryTokens) {
    const postingsList = postings.get(term);
    if (!postingsList) {
      continue;
    }
    const documentFrequency = postingsList.length;
    const idf = Math.log(1 + (docCount - documentFrequency + 0.5) / (documentFrequency + 0.5));

    for (const { docIndex, tf } of postingsList) {
      const doc = index.documents[docIndex];
      if (!matchesFilters(doc, options)) {
        continue;
      }
      const docLength = docLengths[docIndex];
      const normalization = avgLength > 0 ? 1 - BM25_B + BM25_B * (docLength / avgLength) : 1;
      const score = idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * normalization));
      scores.set(docIndex, (scores.get(docIndex) ?? 0) + score);
    }
  }

  const queryPhrase = ` ${queryTokens.join(" ")} `;
  for (const docIndex of scores.keys()) {
    if (normalizedTitles[docIndex].includes(queryPhrase)) {
      scores.set(docIndex, (scores.get(docIndex) ?? 0) + TITLE_PHRASE_BOOST);
    }
  }

  const ranked = [...scores.entries()].sort((a, b) => {
    if (b[1] !== a[1]) {
      return b[1] - a[1];
    }
    return index.documents[a[0]].id.localeCompare(index.documents[b[0]].id);
  });

  const queryTokenSet = new Set(queryTokens);
  return ranked.slice(offset, offset + limit).map(([docIndex, score]) => {
    const doc = index.documents[docIndex];
    return {
      ...toJobSummary(doc),
      score,
      snippet: extractSnippet(doc, queryTokenSet),
    };
  });
}

export function listJobs(index: BerufenetIndex, options: ListJobsOptions = {}): ListJobsResult {
  const limit = clampWindow(options.limit, DEFAULT_LIST_LIMIT);
  const offset = clampWindow(options.offset, 0);
  const filtered = index.documents.filter((doc) => matchesFilters(doc, options));
  return {
    total: filtered.length,
    jobs: limit === 0 ? [] : filtered.slice(offset, offset + limit).map(toJobSummary),
  };
}

export function getJob(index: BerufenetIndex, id: string): JobDocument | undefined {
  return index.byId.get(id.trim());
}

function toFacetValues(counts: Record<string, number>): FacetValue[] {
  return Object.entries(counts)
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.value.localeCompare(b.value)));
}

export function listFacets(index: BerufenetIndex): FacetListing {
  const facets: Facets = index.facets;
  return {
    berufstyp: toFacetValues(facets.berufstyp),
    berufsgruppe: toFacetValues(facets.berufsgruppe),
  };
}
