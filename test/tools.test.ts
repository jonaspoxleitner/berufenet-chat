import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { compile } from "@earendil-works/pi-schema";
import { loadIndex, type BerufenetIndex } from "../src/core/berufenet/index.js";
import { listFacets } from "../src/core/berufenet/search.js";
import { createTools, MAX_SECTION_CHARS } from "../src/core/tools.js";

const PFLEGE_MARKDOWN = `# Pflegefachmann/Pflegefachfrau

- **Berufstyp:** Duale Ausbildung
- **Berufsgruppe:** Ausbildungsberufe
- **ID:** 2001
- **Bezeichnung:** Pflegefachmann/Pflegefachfrau
- **Quelle:** https://example.test/2001

## Aufgaben und Tätigkeiten kompakt

Pflege und Betreuung von Patienten.

## Weitere Informationen

Tarifliche Einordnung.
`;

const GESUNDHEIT_MARKDOWN = `# Gesundheitsassistent/in

- **Berufstyp:** Duale Ausbildung
- **Berufsgruppe:** Ausbildungsberufe
- **ID:** 2002
- **Bezeichnung:** Gesundheitsassistent/Assistentin
- **Quelle:** https://example.test/2002

## Aufgaben und Tätigkeiten kompakt

Unterstützung bei Pflege, Pflegeplanung und Pflegedokumentation.
`;

const IT_MARKDOWN = `# IT-Manager/in

- **Berufstyp:** Tätigkeiten nach Studium
- **Berufsgruppe:** Hochschulberufe, Bachelor und Master Professionals
- **ID:** 100508
- **Bezeichnung:** IT-Manager/IT-Managerin
- **Quelle:** https://example.test/100508

## Aufgaben und Tätigkeiten kompakt

IT-Manager planen IT-Projekte und koordinieren Teams.

## Langabschnitt

${"Wort ".repeat(1000)}
`;

const NO_QUELLE_MARKDOWN = `# Ohne Quelle

- **Berufstyp:** Sonstiges
- **Berufsgruppe:** Sonstige Berufe
- **ID:** 3001

## Aufgaben und Tätigkeiten kompakt

Beschreibung ohne Quellenangabe.
`;

async function withIndex(run: (index: BerufenetIndex) => Promise<void>): Promise<void> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-tools-data-"));
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-tools-cache-"));
  try {
    await writeFile(path.join(dataDir, "2001.md"), PFLEGE_MARKDOWN, "utf8");
    await writeFile(path.join(dataDir, "2002.md"), GESUNDHEIT_MARKDOWN, "utf8");
    await writeFile(path.join(dataDir, "100508.md"), IT_MARKDOWN, "utf8");
    await writeFile(path.join(dataDir, "3001.md"), NO_QUELLE_MARKDOWN, "utf8");
    const index = await loadIndex({ dataDir, cachePath: path.join(cacheDir, "index.json") });
    await run(index);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
}

function findTool(tools: AgentTool<any>[], name: string): AgentTool<any> {
  const tool = tools.find((candidate) => candidate.name === name);
  assert.ok(tool, `tool ${name} not found`);
  return tool;
}

function parseText(result: { content: { type: string; text?: string }[] }): unknown {
  assert.equal(result.content.length, 1);
  const block = result.content[0];
  assert.equal(block.type, "text");
  assert.equal(typeof block.text, "string");
  return JSON.parse(block.text as string);
}

test("createTools advertises four tools with valid JSON schemas", async () => {
  await withIndex(async (index) => {
    const tools = createTools(index);
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ["search_jobs", "list_jobs", "get_job", "list_facets"],
    );

    for (const tool of tools) {
      assert.ok(tool.label.length > 0);
      assert.ok(tool.description.length > 0);
      assert.doesNotThrow(() => compile(tool.parameters as object));
      assert.equal((tool.parameters as { type?: string }).type, "object");
    }
  });
});

test("search_jobs returns compact results and applies filters", async () => {
  await withIndex(async (index) => {
    const tool = findTool(createTools(index), "search_jobs");

    const payload = parseText(await tool.execute("call-1", { query: "pflege" })) as {
      results: Record<string, unknown>[];
    };
    assert.ok(payload.results.length >= 2);
    assert.deepEqual(Object.keys(payload.results[0]).sort(), [
      "berufsgruppe",
      "berufstyp",
      "id",
      "snippet",
      "title",
      "url",
    ]);
    assert.ok(payload.results.some((result) => result.id === "2001"));
    assert.ok(payload.results.every((result) => typeof result.url === "string"));

    const filtered = parseText(
      await tool.execute("call-2", { query: "pflege", berufstyp: "Duale Ausbildung" }),
    ) as { results: Record<string, unknown>[] };
    assert.ok(filtered.results.every((result) => result.berufstyp === "Duale Ausbildung"));

    const excluded = parseText(
      await tool.execute("call-3", { query: "pflege", berufstyp: "Tätigkeiten nach Studium" }),
    ) as { results: Record<string, unknown>[] };
    assert.deepEqual(excluded.results, []);

    const itResult = parseText(await tool.execute("call-4", { query: "it manager", limit: 1 })) as {
      results: Record<string, unknown>[];
    };
    assert.equal(itResult.results.length, 1);
    assert.equal(itResult.results[0].id, "100508");
    assert.equal(itResult.results[0].url, "https://example.test/100508");

    const noQuelle = parseText(await tool.execute("call-5", { query: "beschreibung quellenangabe" })) as {
      results: Record<string, unknown>[];
    };
    assert.equal(noQuelle.results[0].id, "3001");
    assert.equal(noQuelle.results[0].url, "https://web.arbeitsagentur.de/berufenet/beruf/3001");
  });
});

test("tools reject invalid arguments", async () => {
  await withIndex(async (index) => {
    const tools = createTools(index);
    const searchTool = findTool(tools, "search_jobs");
    const getJobTool = findTool(tools, "get_job");

    await assert.rejects(() => searchTool.execute("call-1", { query: "" }), /Invalid arguments for search_jobs/);
    await assert.rejects(() => searchTool.execute("call-2", {} as never), /Invalid arguments for search_jobs/);
    await assert.rejects(() => searchTool.execute("call-3", { query: "pflege", limit: 0 }), /Invalid arguments/);
    await assert.rejects(
      () => searchTool.execute("call-4", { query: "pflege", extra: true } as never),
      /Invalid arguments for search_jobs/,
    );
    await assert.rejects(() => getJobTool.execute("call-5", {} as never), /Invalid arguments for get_job/);
  });
});

test("list_jobs returns totals and compact jobs; list_facets returns facet counts", async () => {
  await withIndex(async (index) => {
    const tools = createTools(index);
    const listJobsTool = findTool(tools, "list_jobs");
    const listFacetsTool = findTool(tools, "list_facets");

    const listed = parseText(await listJobsTool.execute("call-1", { berufstyp: "Duale Ausbildung" })) as {
      total: number;
      jobs: Record<string, unknown>[];
    };
    assert.equal(listed.total, 2);
    assert.deepEqual(
      listed.jobs.map((job) => job.id),
      ["2001", "2002"],
    );
    assert.deepEqual(Object.keys(listed.jobs[0]).sort(), ["berufsgruppe", "berufstyp", "id", "title", "url"]);
    assert.ok(listed.jobs.every((job) => job.url === `https://example.test/${job.id}`));

    const listedAll = parseText(await listJobsTool.execute("call-4", {})) as {
      jobs: Record<string, unknown>[];
    };
    const fallbackJob = listedAll.jobs.find((job) => job.id === "3001");
    assert.ok(fallbackJob);
    assert.equal(fallbackJob.url, "https://web.arbeitsagentur.de/berufenet/beruf/3001");

    const paged = parseText(
      await listJobsTool.execute("call-2", { berufstyp: "Duale Ausbildung", limit: 1, offset: 1 }),
    ) as {
      total: number;
      jobs: Record<string, unknown>[];
    };
    assert.equal(paged.total, 2);
    assert.deepEqual(
      paged.jobs.map((job) => job.id),
      ["2002"],
    );

    const facets = parseText(await listFacetsTool.execute("call-3", {}));
    assert.deepEqual(facets, listFacets(index));
  });
});

test("get_job returns details, filters sections, caps long sections, and rejects unknown ids", async () => {
  await withIndex(async (index) => {
    const tool = findTool(createTools(index), "get_job");

    const full = parseText(await tool.execute("call-1", { id: "100508" })) as {
      id: string;
      title: string;
      berufstyp: string;
      berufsgruppe: string;
      bezeichnung: string;
      quelle: string;
      url: string;
      sections: { heading: string; level: number; text: string }[];
    };
    assert.equal(full.id, "100508");
    assert.equal(full.title, "IT-Manager/in");
    assert.equal(full.berufstyp, "Tätigkeiten nach Studium");
    assert.equal(full.berufsgruppe, "Hochschulberufe, Bachelor und Master Professionals");
    assert.equal(full.bezeichnung, "IT-Manager/IT-Managerin");
    assert.equal(full.url, "https://example.test/100508");
    assert.equal(full.sections.length, 2);
    const longSection = full.sections.find((section) => section.heading === "Langabschnitt");
    assert.ok(longSection);
    assert.ok(longSection.text.length <= MAX_SECTION_CHARS);
    assert.ok(longSection.text.includes("gekürzt"));

    const filtered = parseText(await tool.execute("call-2", { id: "2001", section: "aufgaben" })) as {
      url: string;
      sections: { heading: string }[];
    };
    assert.equal(filtered.sections.length, 1);
    assert.equal(filtered.sections[0].heading, "Aufgaben und Tätigkeiten kompakt");
    assert.equal(filtered.url, "https://example.test/2001");

    const fallback = parseText(await tool.execute("call-6", { id: "3001" })) as { url: string };
    assert.equal(fallback.url, "https://web.arbeitsagentur.de/berufenet/beruf/3001");

    await assert.rejects(() => tool.execute("call-3", { id: "999999" }), /Unknown job id: 999999/);
    await assert.rejects(() => tool.execute("call-4", { id: "2001", section: "gibtesnicht" }), /Unknown section/);
  });
});
