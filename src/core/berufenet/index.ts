import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseJobMarkdown } from "./parse.js";
import { buildSearchIndex, type SearchIndex } from "./search.js";
import type { Facets, JobDocument } from "./types.js";

const CACHE_VERSION = 1;
const READ_CONCURRENCY = 64;
export const DEFAULT_DATA_DIR = "berufenet";
export const DEFAULT_CACHE_PATH = ".cache/index.json";

export interface BerufenetIndex {
  documents: JobDocument[];
  byId: Map<string, JobDocument>;
  facets: Facets;
  searchIndex: SearchIndex;
  fingerprint: string;
  cacheHit: boolean;
}

export interface LoadIndexOptions {
  dataDir?: string;
  cachePath?: string;
}

interface CachePayload {
  fingerprint: string;
  documents: JobDocument[];
  facets: Facets;
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await fn(items[current]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function computeDataFingerprint(dataDir: string): Promise<{ files: string[]; fingerprint: string }> {
  const entries = await readdir(dataDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort();

  const stats = await mapWithConcurrency(files, READ_CONCURRENCY, (file) =>
    stat(path.join(dataDir, file)),
  );

  let maxMtimeMs = 0;
  let totalSize = 0;
  for (const fileStat of stats) {
    if (fileStat.mtimeMs > maxMtimeMs) {
      maxMtimeMs = fileStat.mtimeMs;
    }
    totalSize += fileStat.size;
  }

  return {
    files,
    fingerprint: `${CACHE_VERSION}:${files.length}:${maxMtimeMs}:${totalSize}`,
  };
}

function buildFacets(documents: JobDocument[]): Facets {
  const berufstyp: Record<string, number> = {};
  const berufsgruppe: Record<string, number> = {};
  for (const doc of documents) {
    if (doc.berufstyp) {
      berufstyp[doc.berufstyp] = (berufstyp[doc.berufstyp] ?? 0) + 1;
    }
    if (doc.berufsgruppe) {
      berufsgruppe[doc.berufsgruppe] = (berufsgruppe[doc.berufsgruppe] ?? 0) + 1;
    }
  }
  return { berufstyp, berufsgruppe };
}

function createIndex(
  documents: JobDocument[],
  facets: Facets,
  fingerprint: string,
  cacheHit: boolean,
): BerufenetIndex {
  const byId = new Map<string, JobDocument>();
  for (const doc of documents) {
    byId.set(doc.id, doc);
  }
  return {
    documents,
    byId,
    facets,
    searchIndex: buildSearchIndex(documents),
    fingerprint,
    cacheHit,
  };
}

async function readCache(cachePath: string, fingerprint: string): Promise<CachePayload | null> {
  try {
    const raw = await readFile(cachePath, "utf8");
    const payload = JSON.parse(raw) as Partial<CachePayload>;
    if (payload.fingerprint !== fingerprint || !Array.isArray(payload.documents) || !payload.facets) {
      return null;
    }
    return payload as CachePayload;
  } catch {
    return null;
  }
}

async function writeCache(cachePath: string, payload: CachePayload): Promise<void> {
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(payload), "utf8");
}

async function buildDocuments(dataDir: string, files: string[]): Promise<JobDocument[]> {
  const documents = await mapWithConcurrency(files, READ_CONCURRENCY, async (file) => {
    const raw = await readFile(path.join(dataDir, file), "utf8");
    return parseJobMarkdown(raw, path.basename(file, ".md"));
  });
  return documents.sort((a, b) => a.id.localeCompare(b.id));
}

export async function loadIndex(options: LoadIndexOptions = {}): Promise<BerufenetIndex> {
  const dataDir = options.dataDir ?? DEFAULT_DATA_DIR;
  const cachePath = options.cachePath ?? DEFAULT_CACHE_PATH;

  const { files, fingerprint } = await computeDataFingerprint(dataDir);

  const cached = await readCache(cachePath, fingerprint);
  if (cached) {
    return createIndex(cached.documents, cached.facets, fingerprint, true);
  }

  const documents = await buildDocuments(dataDir, files);
  const facets = buildFacets(documents);
  await writeCache(cachePath, { fingerprint, documents, facets });
  return createIndex(documents, facets, fingerprint, false);
}
