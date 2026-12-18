export const sourceIds = ["hh", "habr", "ashby", "greenhouse"] as const;
export type SourceId = (typeof sourceIds)[number];
export type SearchInput = {
  sources: SourceId[];
  query: string;
  ashby: string[];
  greenhouse: string[];
};
export type VacancyHit = {
  source: SourceId;
  title: string;
  company: string;
  url: string;
  description: string;
  posted: string;
  salary: string;
  location: string;
  duplicate: boolean;
  knownCompany: boolean;
};
export type VacancySearch = {
  hits: VacancyHit[];
  reports: { name: string; count: number; error?: string }[];
};
