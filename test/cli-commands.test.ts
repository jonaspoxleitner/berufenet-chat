import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadIndex, type BerufenetIndex } from "../src/core/berufenet/index.js";
import { EXIT_SENTINEL, handleCommand, parseCommand, type CommandDependencies } from "../src/core/commands.js";
import type { UiLanguage } from "../src/core/config.js";
import { t } from "../src/core/i18n.js";

const PFLEGE_MARKDOWN = `# Pflegefachmann/Pflegefachfrau

- **Berufstyp:** Duale Ausbildung
- **Berufsgruppe:** Ausbildungsberufe
- **ID:** 2001
- **Bezeichnung:** Pflegefachmann/Pflegefachfrau
- **Quelle:** https://example.test/2001

## Aufgaben und Tätigkeiten kompakt

Pflege und Betreuung von Patienten.
`;

const IT_MARKDOWN = `# IT-Manager/in

- **Berufstyp:** Tätigkeiten nach Studium
- **Berufsgruppe:** Hochschulberufe, Bachelor und Master Professionals
- **ID:** 100508
- **Bezeichnung:** IT-Manager/IT-Managerin
- **Quelle:** https://example.test/100508

## Aufgaben und Tätigkeiten kompakt

IT-Manager planen IT-Projekte und koordinieren Teams.

## Weitere Informationen

Tarifliche Einordnung und Aufstiegsmöglichkeiten.
`;

async function withIndex(run: (index: BerufenetIndex) => Promise<void>): Promise<void> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-cli-data-"));
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "berufenet-cli-cache-"));
  try {
    await writeFile(path.join(dataDir, "2001.md"), PFLEGE_MARKDOWN, "utf8");
    await writeFile(path.join(dataDir, "100508.md"), IT_MARKDOWN, "utf8");
    const index = await loadIndex({ dataDir, cachePath: path.join(cacheDir, "index.json") });
    await run(index);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
}

function runCommand(input: string, deps: CommandDependencies): string[] {
  const command = parseCommand(input);
  assert.ok(command, `expected slash command for ${input}`);
  const result = handleCommand(command, deps);
  assert.ok(Array.isArray(result), `expected output lines for ${input}`);
  return result;
}

test("parseCommand parses slash commands and ignores plain input", () => {
  assert.equal(parseCommand("Hallo"), null);
  assert.equal(parseCommand("   "), null);

  assert.deepEqual(parseCommand("/search pflege"), { name: "search", query: "pflege" });
  assert.deepEqual(parseCommand("/search it manager"), { name: "search", query: "it manager" });
  assert.deepEqual(parseCommand("/job 100508"), { name: "job", id: "100508" });
  assert.deepEqual(parseCommand("/job 100508 Aufgaben und Tätigkeiten"), {
    name: "job",
    id: "100508",
    section: "Aufgaben und Tätigkeiten",
  });
  assert.deepEqual(parseCommand("/help"), { name: "help" });
  assert.deepEqual(parseCommand("/new"), { name: "new" });
  assert.deepEqual(parseCommand("/facets"), { name: "facets" });
  assert.deepEqual(parseCommand("/quit"), { name: "quit" });
  assert.deepEqual(parseCommand("/exit"), { name: "unknown", command: "/exit" });
  assert.deepEqual(parseCommand("/clear"), { name: "unknown", command: "/clear" });
  assert.deepEqual(parseCommand("/bogus arg"), { name: "unknown", command: "/bogus" });
});

test("/quit returns the exit sentinel and /exit is unknown", async () => {
  await withIndex(async (index) => {
    const deps: CommandDependencies = { index, uiLanguage: "de", clearHistory: () => undefined };
    const quit = parseCommand("/quit");
    assert.ok(quit);
    assert.equal(handleCommand(quit, deps), EXIT_SENTINEL);
    assert.deepEqual(runCommand("/exit", deps), [t("de", "unknownCommand", { command: "/exit" })]);
  });
});

for (const language of ["de", "en"] as const satisfies readonly UiLanguage[]) {
  test(`slash command handlers produce localized output in ${language}`, async () => {
    await withIndex(async (index) => {
      let clears = 0;
      const deps: CommandDependencies = {
        index,
        uiLanguage: language,
        clearHistory: () => {
          clears += 1;
        },
      };

      const help = runCommand("/help", deps);
      assert.equal(help[0], t(language, "helpTitle"));
      assert.equal(help.length, 7);
      for (const commandName of ["/help", "/new", "/facets", "/search", "/job", "/quit"]) {
        assert.ok(
          help.some((line) => line.includes(commandName)),
          `help in ${language} must list ${commandName}`,
        );
      }
      assert.ok(!help.some((line) => line.includes("/exit")), `help in ${language} must not list /exit`);
      assert.ok(!help.some((line) => line.includes("/clear")), `help in ${language} must not list /clear`);

      const facets = runCommand("/facets", deps);
      assert.equal(facets[0], t(language, "facetsHeadingBerufstyp"));
      assert.ok(facets.includes(t(language, "facetLine", { value: "Duale Ausbildung", count: 1 })));
      assert.ok(facets.includes(t(language, "facetLine", { value: "Tätigkeiten nach Studium", count: 1 })));
      assert.ok(
        facets.includes(
          t(language, "facetLine", { value: "Hochschulberufe, Bachelor und Master Professionals", count: 1 }),
        ),
      );
      assert.ok(facets.includes(t(language, "facetsHeadingBerufsgruppe")));

      const search = runCommand("/search pflege", deps);
      assert.equal(search[0], t(language, "searchHeading", { query: "pflege" }));
      assert.ok(search.some((line) => line.includes("2001")));
      assert.ok(search.some((line) => line.includes("https://example.test/2001")));

      assert.deepEqual(runCommand("/search xyzzy", deps), [t(language, "searchNoResults", { query: "xyzzy" })]);
      assert.deepEqual(runCommand("/search", deps), [t(language, "searchUsage")]);

      const job = runCommand("/job 100508", deps);
      assert.equal(job[0], t(language, "jobTitle", { title: "IT-Manager/in", id: "100508" }));
      assert.equal(
        job[1],
        t(language, "jobMeta", {
          berufstyp: "Tätigkeiten nach Studium",
          berufsgruppe: "Hochschulberufe, Bachelor und Master Professionals",
        }),
      );
      assert.ok(job.includes("Aufgaben und Tätigkeiten kompakt"));
      assert.ok(job.includes("Weitere Informationen"));
      assert.ok(job.some((line) => line.includes("https://example.test/100508")));

      const filteredJob = runCommand("/job 100508 weitere", deps);
      assert.ok(filteredJob.includes("Weitere Informationen"));
      assert.ok(!filteredJob.includes("Aufgaben und Tätigkeiten kompakt"));

      assert.deepEqual(runCommand("/job", deps), [t(language, "jobUsage")]);
      assert.deepEqual(runCommand("/job 999999", deps), [t(language, "jobNotFound", { id: "999999" })]);
      assert.deepEqual(runCommand("/job 100508 gibtsnicht", deps), [
        t(language, "jobSectionNotFound", { section: "gibtsnicht", id: "100508" }),
      ]);

      assert.deepEqual(runCommand("/bogus", deps), [t(language, "unknownCommand", { command: "/bogus" })]);
      assert.deepEqual(runCommand("/exit", deps), [t(language, "unknownCommand", { command: "/exit" })]);
      assert.deepEqual(runCommand("/clear", deps), [t(language, "unknownCommand", { command: "/clear" })]);
      assert.equal(clears, 0);

      assert.deepEqual(runCommand("/new", deps), [t(language, "historyCleared")]);
      assert.equal(clears, 1);
    });
  });
}
