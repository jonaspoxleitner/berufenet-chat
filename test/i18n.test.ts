import assert from "node:assert/strict";
import test from "node:test";
import { catalogs, t, type MessageKey } from "../src/core/i18n.js";
import { tuiCatalogs, tuiT, type TuiMessageKey } from "../src/tui/i18n.js";

const PLACEHOLDER_PATTERN = /\{(\w+)\}/g;
const TUI_ONLY_KEYS = [
  "autocompleteHint",
  "bannerHint",
  "editorHint",
  "exitMessage",
  "footerHint",
  "loading",
  "prompt",
];

interface CatalogPair {
  name: string;
  de: Record<string, string>;
  en: Record<string, string>;
}

const pairs: CatalogPair[] = [
  { name: "core", de: catalogs.de, en: catalogs.en },
  { name: "tui", de: tuiCatalogs.de, en: tuiCatalogs.en },
];

function placeholders(template: string): string[] {
  return [...template.matchAll(PLACEHOLDER_PATTERN)].map((match) => match[1]).sort();
}

test("de and en catalogs have identical key sets and non-empty values", () => {
  for (const pair of pairs) {
    assert.deepEqual(Object.keys(pair.en).sort(), Object.keys(pair.de).sort(), `${pair.name} keys differ`);

    for (const language of ["de", "en"] as const) {
      for (const [key, value] of Object.entries(pair[language])) {
        assert.equal(typeof value, "string");
        assert.ok(value.trim().length > 0, `${pair.name}.${language}.${key} must not be empty`);
      }
    }
  }
});

test("core catalog has no TUI-only keys and tui catalog has exactly the seven TUI-only keys", () => {
  const tuiKeys = Object.keys(tuiCatalogs.de).sort();
  assert.deepEqual(tuiKeys, TUI_ONLY_KEYS);

  for (const key of TUI_ONLY_KEYS) {
    assert.equal(key in catalogs.de, false, `core de catalog must not contain ${key}`);
    assert.equal(key in catalogs.en, false, `core en catalog must not contain ${key}`);
  }
});

test("de and en entries use matching placeholders", () => {
  for (const pair of pairs) {
    for (const key of Object.keys(pair.de)) {
      assert.deepEqual(
        placeholders(pair.en[key]),
        placeholders(pair.de[key]),
        `${pair.name} placeholders differ for ${key}`,
      );
    }
  }
});

test("t and tuiT default to German when uiLanguage is omitted", () => {
  const sharedKey: MessageKey = "historyCleared";
  assert.equal(t(undefined, sharedKey), catalogs.de[sharedKey]);
  assert.notEqual(catalogs.de[sharedKey], catalogs.en[sharedKey]);
  assert.equal(t("en", sharedKey), catalogs.en[sharedKey]);

  const tuiKey: TuiMessageKey = "exitMessage";
  assert.equal(tuiT(undefined, tuiKey), tuiCatalogs.de[tuiKey]);
  assert.notEqual(tuiCatalogs.de[tuiKey], tuiCatalogs.en[tuiKey]);
  assert.equal(tuiT("en", tuiKey), tuiCatalogs.en[tuiKey]);
});

test("t renders parameterized messages", () => {
  assert.equal(t("de", "facetLine", { value: "Duale Ausbildung", count: 3 }), "- Duale Ausbildung: 3");
  assert.equal(t("en", "facetLine", { value: "Duale Ausbildung", count: 3 }), "- Duale Ausbildung: 3");
  assert.equal(t(undefined, "jobTitle", { title: "Test", id: 7 }), "Test (ID 7)");
  assert.equal(t("en", "jobNotFound", { id: "999" }), "No occupation found with ID 999.");

  const heading = t("de", "searchHeading", { query: "pflege" });
  assert.ok(heading.includes("pflege"));
  assert.ok(!heading.includes("{query}"));
});

test("tuiT renders every TUI message without leftover placeholders", () => {
  for (const language of ["de", "en"] as const) {
    for (const key of TUI_ONLY_KEYS as TuiMessageKey[]) {
      const rendered = tuiT(language, key, { unused: "value" });
      assert.equal(rendered, tuiCatalogs[language][key]);
      assert.ok(!/\{\w+\}/.test(rendered), `${language}.${key} contains an unresolved placeholder`);
    }
  }
});
