import { config as loadDotenv } from "dotenv";

export type UiLanguage = "de" | "en";

export interface AppConfig {
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
  uiLanguage: UiLanguage;
  contextWindow?: number;
  maxTokens?: number;
}

export class ConfigError extends Error {
  readonly variable?: string;

  constructor(message: string, variable?: string) {
    super(message);
    this.name = "ConfigError";
    this.variable = variable;
  }
}

const ALLOWED_LANGUAGES: readonly UiLanguage[] = ["de", "en"];

function requireVariable(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new ConfigError(`Missing required environment variable: ${name}`, name);
  }
  return value;
}

function parseUiLanguage(env: NodeJS.ProcessEnv): UiLanguage {
  const raw = env.UI_LANGUAGE?.trim().toLowerCase();
  if (!raw) {
    return "de";
  }
  if ((ALLOWED_LANGUAGES as readonly string[]).includes(raw)) {
    return raw as UiLanguage;
  }
  throw new ConfigError(
    `Invalid UI_LANGUAGE: "${env.UI_LANGUAGE}" (allowed: ${ALLOWED_LANGUAGES.join(", ")})`,
    "UI_LANGUAGE",
  );
}

function parsePositiveInteger(env: NodeJS.ProcessEnv, name: string): number | undefined {
  const raw = env[name]?.trim();
  if (!raw) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new ConfigError(`Invalid ${name}: "${raw}" (expected a positive integer)`, name);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  loadDotenv({ quiet: true });

  return {
    openaiBaseUrl: requireVariable(env, "OPENAI_BASE_URL"),
    openaiApiKey: requireVariable(env, "OPENAI_API_KEY"),
    openaiModel: requireVariable(env, "OPENAI_MODEL"),
    uiLanguage: parseUiLanguage(env),
    contextWindow: parsePositiveInteger(env, "MODEL_CONTEXT_WINDOW"),
    maxTokens: parsePositiveInteger(env, "MODEL_MAX_TOKENS"),
  };
}
