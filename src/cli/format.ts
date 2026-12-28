import type { UiLanguage } from "../config.js";
import { t } from "../i18n.js";

export function formatErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error);
}

export function formatApiError(language: UiLanguage, error: unknown): string {
  return t(language, "apiError", { message: formatErrorMessage(error) });
}
