import assert from "node:assert/strict";
import test from "node:test";
import { ConfigError, loadConfig } from "../src/core/config.js";

const BASE_ENV = {
  OPENAI_BASE_URL: "http://localhost:1234/v1",
  OPENAI_API_KEY: "test-key",
  OPENAI_MODEL: "test-model",
};

test("loadConfig returns typed config and defaults UI_LANGUAGE to de", () => {
  const config = loadConfig({ ...BASE_ENV });

  assert.equal(config.openaiBaseUrl, "http://localhost:1234/v1");
  assert.equal(config.openaiApiKey, "test-key");
  assert.equal(config.openaiModel, "test-model");
  assert.equal(config.uiLanguage, "de");
  assert.equal(config.contextWindow, undefined);
  assert.equal(config.maxTokens, undefined);
});

test("loadConfig resolves UI_LANGUAGE=en", () => {
  assert.equal(loadConfig({ ...BASE_ENV, UI_LANGUAGE: "en" }).uiLanguage, "en");
});

test("loadConfig rejects invalid UI_LANGUAGE naming variable and allowed values", () => {
  assert.throws(
    () => loadConfig({ ...BASE_ENV, UI_LANGUAGE: "fr" }),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.equal(error.variable, "UI_LANGUAGE");
      assert.match(error.message, /UI_LANGUAGE/);
      assert.match(error.message, /de/);
      assert.match(error.message, /en/);
      return true;
    },
  );
});

test("loadConfig names the missing required variable", () => {
  for (const name of ["OPENAI_BASE_URL", "OPENAI_API_KEY", "OPENAI_MODEL"]) {
    const env: Record<string, string> = { ...BASE_ENV };
    delete env[name];
    assert.throws(
      () => loadConfig(env),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.equal(error.variable, name);
        assert.match(error.message, new RegExp(name));
        return true;
      },
    );
  }
});

test("loadConfig parses optional context window and max tokens overrides", () => {
  const config = loadConfig({ ...BASE_ENV, MODEL_CONTEXT_WINDOW: "128000", MODEL_MAX_TOKENS: "4096" });

  assert.equal(config.contextWindow, 128000);
  assert.equal(config.maxTokens, 4096);

  assert.throws(
    () => loadConfig({ ...BASE_ENV, MODEL_MAX_TOKENS: "abc" }),
    (error: unknown) => error instanceof ConfigError && error.variable === "MODEL_MAX_TOKENS",
  );
});
