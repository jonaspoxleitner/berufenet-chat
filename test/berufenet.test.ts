import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadIndex } from "../src/core/berufenet/index.js";
import { parseJobMarkdown } from "../src/core/berufenet/parse.js";
import {
  getJob,
  listFacets,
  listJobs,
  normalizeGerman,
  searchJobs,
  toJobSummary,
  tokenize,
} from "../src/core/berufenet/search.js";

const SAMPLE_MARKDOWN = `# IT-Manager/in

- **Berufstyp:** Tätigkeiten nach Studium
- **Berufsgruppe:** Hochschulberufe, Bachelor und Master Professionals
- **ID:** 100508
- **Bezeichnung:** IT-Manager/IT-Managerin
- **Quelle:** https://example.test/100508

## Aufgaben und Tätigkeiten kompakt

IT-Manager planen IT-Projekte und koordinieren Teams.

##### Teilaspekt

Budgetierung und Durchführung.

## Weitere Informationen
`;

const DOK_TITLE_MATCH = `# Pflege

- **Berufstyp:** Ausbildung
- **Berufsgruppe:** Gesundheitsberufe
- **ID:** 2001
- **Bezeichnung:** Pflegefachmann/Pflegefachfrau
- **Quelle:** https://example.test/2001

## Aufgaben und Tätigkeiten kompakt

Pflege und Betreuung von Patienten.
`;

const DOK_BODY_MATCH = `# Gesundheitsassistent/in

- **Berufstyp:** Ausbildung
- **Berufsgruppe:** Gesundheitsberufe
- **ID:** 2002
- **Bezeichnung:** Gesundheitsassistent/Assistentin
- **Quelle:** https://example.test/2002

## Aufgaben und Tätigkeiten kompakt

Unterstützung bei Pflege, Pflegeplanung, Pflegedokumentation und Pflegeberatung. Pflege steht hier im Mittelpunkt.
`;

const DOK_UMLAUT = `# Mediziner/in

- **Berufstyp:** Tätigkeiten nach Studium
- **Berufsgruppe:** Hochschulberufe
- **ID:** 2003
- **Bezeichnung:** Mediziner/Medizinerin
- **Quelle:** https://example.test/2003

## Aufgaben und Tätigkeiten kompakt

Ärzte und Ärztinnen behandeln Patienten in der Straße.
`;

async function createFixtureDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "berufenet-fixture-"));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(dir, name), content, "utf8");
  }
  return dir;
}

test("parseJobMarkdown parses title, header fields, and sections", () => {
  const doc = parseJobMarkdown(SAMPLE_MARKDOWN, "fallback");

  assert.equal(doc.id, "100508");
  assert.equal(doc.title, "IT-Manager/in");
  assert.equal(doc.berufstyp, "Tätigkeiten nach Studium");
  assert.equal(doc.berufsgruppe, "Hochschulberufe, Bachelor und Master Professionals");
  assert.equal(doc.bezeichnung, "IT-Manager/IT-Managerin");
  assert.equal(doc.quelle, "https://example.test/100508");
  assert.equal(doc.raw, SAMPLE_MARKDOWN);
  assert.equal(doc.sections.length, 3);
  assert.deepEqual(doc.sections[0], {
    heading: "Aufgaben und Tätigkeiten kompakt",
    level: 2,
    text: "IT-Manager planen IT-Projekte und koordinieren Teams.",
  });
  assert.deepEqual(doc.sections[1], {
    heading: "Teilaspekt",
    level: 5,
    text: "Budgetierung und Durchführung.",
  });
});

test("parseJobMarkdown tolerates missing fields", () => {
  const doc = parseJobMarkdown("# Nur Titel\n\n## Abschnitt\n\nInhalt", "9999");

  assert.equal(doc.id, "9999");
  assert.equal(doc.title, "Nur Titel");
  assert.equal(doc.berufstyp, "");
  assert.equal(doc.berufsgruppe, "");
  assert.equal(doc.bezeichnung, "");
  assert.equal(doc.quelle, "");
  assert.equal(doc.sections.length, 1);
});

test("toJobSummary derives url from quelle and falls back to the BERUFENET path", () => {
  const withQuelle = parseJobMarkdown(SAMPLE_MARKDOWN, "fallback");
  assert.equal(toJobSummary(withQuelle).url, "https://example.test/100508");

  const withoutQuelle = parseJobMarkdown("# Ohne Quelle\n\n## Abschnitt\n\nInhalt", "9999");
  assert.equal(toJobSummary(withoutQuelle).url, "https://web.arbeitsagentur.de/berufenet/beruf/9999");

  const invalidQuelle = parseJobMarkdown("# Ungültig\n\n- **Quelle:** not-a-url\n", "8888");
  assert.equal(toJobSummary(invalidQuelle).url, "https://web.arbeitsagentur.de/berufenet/beruf/8888");
});

test("tokenizer normalizes German umlauts and ß", () => {
  assert.equal(normalizeGerman("Ärzte Straße"), "aerzte strasse");
  assert.deepEqual(tokenize("Ärzte, Übungen & Straße!"), ["aerzte", "uebungen", "strasse"]);
});

test("index builds facets, searches, filters, lists, and gets documents", async () => {
  const dataDir = await createFixtureDir({
    "1001.md": DOK_TITLE_MATCH,
    "1002.md": DOK_BODY_MATCH,
    "1003.md": DOK_UMLAUT,
    "1004.md": SAMPLE_MARKDOWN,
  });
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-cache-"));
  const cachePath = path.join(cacheDir, "index.json");

  try {
    const index = await loadIndex({ dataDir, cachePath });

    assert.equal(index.documents.length, 4);
    assert.equal(index.cacheHit, false);

    const berufstypSum = Object.values(index.facets.berufstyp).reduce((sum, count) => sum + count, 0);
    const berufsgruppeSum = Object.values(index.facets.berufsgruppe).reduce((sum, count) => sum + count, 0);
    assert.equal(berufstypSum, 4);
    assert.equal(berufsgruppeSum, 4);
    assert.equal(index.facets.berufstyp.Ausbildung, 2);

    const facets = listFacets(index);
    assert.equal(facets.berufstyp.length, 2);
    assert.equal(facets.berufsgruppe.length, 3);
    assert.equal(facets.berufstyp[0].value, "Ausbildung");

    const pflegeResults = searchJobs(index, "pflege");
    assert.equal(pflegeResults[0].id, "2001");
    assert.equal(pflegeResults[1].id, "2002");
    assert.ok(pflegeResults[0].snippet.toLowerCase().includes("pflege"));

    const filtered = searchJobs(index, "pflege", { berufstyp: "Ausbildung", berufsgruppe: "Gesundheitsberufe" });
    assert.deepEqual(filtered.map((result) => result.id), ["2001", "2002"]);

    const narrow = searchJobs(index, "pflege", { berufsgruppe: "Hochschulberufe" });
    assert.deepEqual(narrow, []);

    const itResults = searchJobs(index, "it manager");
    assert.equal(itResults[0].id, "100508");

    const umlautResults = searchJobs(index, "aerzte");
    assert.deepEqual(umlautResults.map((result) => result.id), ["2003"]);

    const strasseResults = searchJobs(index, "strasse");
    assert.deepEqual(strasseResults.map((result) => result.id), ["2003"]);

    const limited = searchJobs(index, "pflege", { limit: 1, offset: 1 });
    assert.deepEqual(limited.map((result) => result.id), ["2002"]);

    const listed = listJobs(index, { berufstyp: "Ausbildung" });
    assert.equal(listed.total, 2);
    assert.deepEqual(listed.jobs.map((job) => job.id), ["2001", "2002"]);

    const paged = listJobs(index, { limit: 1, offset: 1 });
    assert.equal(paged.total, 4);
    assert.deepEqual(paged.jobs.map((job) => job.id), ["2001"]);

    assert.equal(getJob(index, "2002")?.title, "Gesundheitsassistent/in");
    assert.equal(getJob(index, "missing"), undefined);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
});

test("cache is reused and invalidates when a file changes", async () => {
  const dataDir = await createFixtureDir({
    "2001.md": DOK_TITLE_MATCH,
    "2002.md": DOK_BODY_MATCH,
  });
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-cache-"));
  const cachePath = path.join(cacheDir, "index.json");

  try {
    const first = await loadIndex({ dataDir, cachePath });
    assert.equal(first.cacheHit, false);

    const second = await loadIndex({ dataDir, cachePath });
    assert.equal(second.cacheHit, true);
    assert.equal(second.documents.length, 2);

    await writeFile(
      path.join(dataDir, "2001.md"),
      DOK_TITLE_MATCH.replace("# Pflege", "# Pflege Neu"),
      "utf8",
    );

    const third = await loadIndex({ dataDir, cachePath });
    assert.equal(third.cacheHit, false);
    assert.equal(getJob(third, "2001")?.title, "Pflege Neu");
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
});

const realDataDir = path.resolve("berufenet");
const hasRealData = existsSync(path.join(realDataDir, "100508.md"));

test("real dataset smoke: parse 100508, index, cache, facets, search", { skip: !hasRealData }, async () => {
  const raw = await readFile(path.join(realDataDir, "100508.md"), "utf8");
  const parsed = parseJobMarkdown(raw, "100508");
  assert.equal(parsed.id, "100508");
  assert.equal(parsed.title, "IT-Manager/in");
  assert.equal(parsed.berufstyp, "Tätigkeiten nach Studium");
  assert.equal(parsed.berufsgruppe, "Hochschulberufe, Bachelor und Master Professionals");

  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-real-cache-"));
  const cachePath = path.join(cacheDir, "index.json");
  try {
    const startedAt = Date.now();
    const index = await loadIndex({ dataDir: realDataDir, cachePath });
    const elapsedMs = Date.now() - startedAt;

    assert.ok(elapsedMs < 30_000, `indexing took ${elapsedMs} ms`);
    assert.equal(index.cacheHit, false);

    const cached = await loadIndex({ dataDir: realDataDir, cachePath });
    assert.equal(cached.cacheHit, true);

    const facetTotal = Object.values(index.facets.berufstyp).reduce((sum, count) => sum + count, 0);
    assert.equal(facetTotal, index.documents.length);
    const berufsgruppeTotal = Object.values(index.facets.berufsgruppe).reduce((sum, count) => sum + count, 0);
    assert.equal(berufsgruppeTotal, index.documents.length);

    const results = searchJobs(index, "it manager", { limit: 3 });
    assert.ok(results.some((result) => result.id === "100508"));
  } finally {
    await rm(cacheDir, { recursive: true, force: true });
  }
});
