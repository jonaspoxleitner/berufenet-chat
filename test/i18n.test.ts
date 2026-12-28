import assert from "node:assert/strict";
import test from "node:test";
import { catalogs, t, type MessageKey } from "../src/i18n.js";

const deKeys = Object.keys(catalogs.de).sort();
const enKeys = Object.keys(catalogs.en).sort();
const PLACEHOLDER_PATTERN = /\{(\w+)\}/g;

function placeholders(template: string): string[] {
  return [...template.matchAll(PLACEHOLDER_PATTERN)].map((match) => match[1]).sort();
}

test("de and en catalogs have identical key sets and non-empty values", () => {
  assert.deepEqual(enKeys, deKeys);

  for (const language of ["de", "en"] as const) {
    for (const key of Object.keys(catalogs[language])) {
      const value = catalogs[language][key as MessageKey];
      assert.equal(typeof value, "string");
      assert.ok(value.trim().length > 0, `${language}.${key} must not be empty`);
    }
  }
});

test("de and en entries use matching placeholders", () => {
  for (const key of deKeys as MessageKey[]) {
    assert.deepEqual(
      placeholders(catalogs.en[key]),
      placeholders(catalogs.de[key]),
      `placeholders differ for ${key}`,
    );
  }
});

test("t defaults to German when uiLanguage is omitted", () => {
  const key: MessageKey = "exitMessage";
  assert.equal(t(undefined, key), catalogs.de[key]);
  assert.notEqual(catalogs.de[key], catalogs.en[key]);
  assert.equal(t("en", key), catalogs.en[key]);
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
