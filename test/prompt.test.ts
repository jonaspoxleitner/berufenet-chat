import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadIndex, type BerufenetIndex } from "../src/core/berufenet/index.js";
import { listFacets } from "../src/core/berufenet/search.js";
import { buildSystemPrompt } from "../src/core/prompt.js";

const MAX_PROMPT_LENGTH = 4000;
const REALISTIC_BERUFSTYP_COUNT = 23;
const REALISTIC_BERUFSGRUPPE_COUNT = 8;

interface FixtureDoc {
  id: string;
  berufstyp: string;
  berufsgruppe: string;
}

function jobMarkdown(doc: FixtureDoc): string {
  return `# Beruf ${doc.id}

- **Berufstyp:** ${doc.berufstyp}
- **Berufsgruppe:** ${doc.berufsgruppe}
- **ID:** ${doc.id}

## Aufgaben und Tätigkeiten kompakt

Beschreibung ${doc.id}.
`;
}

async function withFixtureIndex<T>(
  docs: FixtureDoc[],
  run: (index: BerufenetIndex) => T | Promise<T>,
): Promise<T> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-prompt-data-"));
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-prompt-cache-"));
  try {
    for (const doc of docs) {
      await writeFile(path.join(dataDir, `${doc.id}.md`), jobMarkdown(doc), "utf8");
    }
    const index = await loadIndex({ dataDir, cachePath: path.join(cacheDir, "index.json") });
    return await run(index);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
}

test("buildSystemPrompt includes the total count and every facet value with its count", async () => {
  const docs: FixtureDoc[] = [
    { id: "1", berufstyp: "Spezialtyp Alpha", berufsgruppe: "Spezialgruppe Beta" },
    { id: "2", berufstyp: "Spezialtyp Alpha", berufsgruppe: "Spezialgruppe Gamma" },
    { id: "3", berufstyp: "Spezialtyp Delta", berufsgruppe: "Spezialgruppe Beta" },
  ];

  await withFixtureIndex(docs, (index) => {
    const prompt = buildSystemPrompt(index);
    const facets = listFacets(index);

    assert.ok(prompt.includes(String(index.documents.length)));
    for (const facet of facets.berufstyp) {
      assert.ok(prompt.includes(`${facet.value}: ${facet.count}`), `missing Berufstyp ${facet.value}`);
    }
    for (const facet of facets.berufsgruppe) {
      assert.ok(prompt.includes(`${facet.value}: ${facet.count}`), `missing Berufsgruppe ${facet.value}`);
    }
    assert.ok(prompt.includes("Spezialtyp Alpha: 2"));
    assert.ok(prompt.includes("Spezialgruppe Beta: 2"));
    assert.ok(!prompt.includes("Duale Ausbildung"));
    assert.ok(!prompt.includes("Ausbildungsberufe"));
    assert.ok(!prompt.includes("3569"));
    assert.ok(prompt.includes("[Titel](URL)"));
    assert.ok(prompt.toLowerCase().includes("markdown-link"));
    assert.ok(!prompt.includes("Nenne bei jeder Empfehlung die ID"));
    assert.ok(prompt.includes("Siezen"));
    assert.ok(prompt.includes("Ziel der nutzenden Person"));
    assert.ok(prompt.includes("sofort"));
    assert.ok(prompt.includes("Fragebogen"));
    assert.ok(prompt.includes("höchstens eine kurze Rückfrage"));
    assert.ok(!prompt.includes("Schulabschluss"));
    assert.ok(!prompt.includes("Interessen"));
    assert.ok(!prompt.includes("gewünschtem Bereich"));
    assert.ok(!prompt.includes("aktueller Situation"));
  });
});

test("buildSystemPrompt changes when facet counts change", async () => {
  const baseDocs: FixtureDoc[] = [
    { id: "1", berufstyp: "Ausbildungstyp X", berufsgruppe: "Gruppe A" },
    { id: "2", berufstyp: "Ausbildungstyp X", berufsgruppe: "Gruppe A" },
  ];

  const firstPrompt = await withFixtureIndex(baseDocs, (index) => buildSystemPrompt(index));
  const secondPrompt = await withFixtureIndex(
    [...baseDocs, { id: "3", berufstyp: "Ausbildungstyp X", berufsgruppe: "Gruppe A" }],
    (index) => buildSystemPrompt(index),
  );

  assert.ok(firstPrompt.includes("Ausbildungstyp X: 2"));
  assert.ok(firstPrompt.includes("Gruppe A: 2"));
  assert.ok(!firstPrompt.includes("Ausbildungstyp X: 3"));
  assert.ok(secondPrompt.includes("Ausbildungstyp X: 3"));
  assert.ok(secondPrompt.includes("Gruppe A: 3"));
  assert.ok(!secondPrompt.includes("Ausbildungstyp X: 2"));
  assert.notEqual(secondPrompt, firstPrompt);
});

test("buildSystemPrompt stays bounded with realistic facet counts", async () => {
  const docs: FixtureDoc[] = Array.from({ length: REALISTIC_BERUFSTYP_COUNT }, (_, i) => ({
    id: String(1000 + i),
    berufstyp: `Berufstyp mit ausführlicher Bezeichnung ${i + 1}`,
    berufsgruppe: `Berufsgruppe mit ausführlicher Bezeichnung ${(i % REALISTIC_BERUFSGRUPPE_COUNT) + 1}`,
  }));

  await withFixtureIndex(docs, (index) => {
    assert.equal(Object.keys(index.facets.berufstyp).length, REALISTIC_BERUFSTYP_COUNT);
    assert.equal(Object.keys(index.facets.berufsgruppe).length, REALISTIC_BERUFSGRUPPE_COUNT);

    const prompt = buildSystemPrompt(index);
    assert.ok(prompt.length <= MAX_PROMPT_LENGTH, `prompt length ${prompt.length} exceeds ${MAX_PROMPT_LENGTH}`);
    for (const facet of [...listFacets(index).berufstyp, ...listFacets(index).berufsgruppe]) {
      assert.ok(prompt.includes(`${facet.value}: ${facet.count}`));
    }
  });
});
