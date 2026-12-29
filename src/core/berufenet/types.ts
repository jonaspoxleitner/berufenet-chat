export interface JobSection {
  heading: string;
  level: number;
  text: string;
}

export interface JobDocument {
  id: string;
  title: string;
  berufstyp: string;
  berufsgruppe: string;
  bezeichnung: string;
  quelle: string;
  sections: JobSection[];
  raw: string;
}

export interface JobSummary {
  id: string;
  title: string;
  berufstyp: string;
  berufsgruppe: string;
  bezeichnung: string;
  url: string;
}

export interface Facets {
  berufstyp: Record<string, number>;
  berufsgruppe: Record<string, number>;
}
