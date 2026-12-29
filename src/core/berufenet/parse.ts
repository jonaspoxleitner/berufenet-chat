import type { JobDocument, JobSection } from "./types.js";

const SECTION_HEADING = /^(#{2,6})\s+(.+?)\s*$/;
const TITLE_HEADING = /^#\s+(.+?)\s*$/;
const HEADER_ENTRY = /^-\s+\*\*([^*]+):\*\*\s*(.*)$/;

type HeaderField = keyof Pick<JobDocument, "berufstyp" | "berufsgruppe" | "id" | "bezeichnung" | "quelle">;

const HEADER_FIELDS: Record<string, HeaderField> = {
  berufstyp: "berufstyp",
  berufsgruppe: "berufsgruppe",
  id: "id",
  bezeichnung: "bezeichnung",
  quelle: "quelle",
};

export function parseJobMarkdown(raw: string, fallbackId = ""): JobDocument {
  const lines = raw.split(/\r?\n/);

  let title = "";
  const fields: Record<string, string> = {};
  const sections: JobSection[] = [];
  let currentSection: JobSection | null = null;
  let currentLines: string[] = [];

  const finishSection = () => {
    if (!currentSection) {
      return;
    }
    currentSection.text = currentLines.join("\n").trim();
    sections.push(currentSection);
    currentSection = null;
    currentLines = [];
  };

  for (const line of lines) {
    if (!title) {
      const titleMatch = TITLE_HEADING.exec(line);
      if (titleMatch) {
        title = titleMatch[1].trim();
        continue;
      }
    }

    if (!currentSection) {
      const headerMatch = HEADER_ENTRY.exec(line);
      if (headerMatch) {
        const key = HEADER_FIELDS[headerMatch[1].trim().toLowerCase()];
        if (key) {
          fields[key] = headerMatch[2].trim();
        }
        continue;
      }
    }

    const sectionMatch = SECTION_HEADING.exec(line);
    if (sectionMatch) {
      finishSection();
      currentSection = { heading: sectionMatch[2].trim(), level: sectionMatch[1].length, text: "" };
      currentLines = [];
      continue;
    }

    if (currentSection) {
      currentLines.push(line);
    }
  }

  finishSection();

  return {
    id: fields.id || fallbackId,
    title: title || fields.bezeichnung || fields.id || fallbackId,
    berufstyp: fields.berufstyp || "",
    berufsgruppe: fields.berufsgruppe || "",
    bezeichnung: fields.bezeichnung || "",
    quelle: fields.quelle || "",
    sections,
    raw,
  };
}
