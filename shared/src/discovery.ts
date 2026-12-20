export type Category = "worldwide" | "contract" | "visa" | "review";
export type Opportunity = {
  source: string;
  region?: Region;
  feedImport?: boolean;
  salary?: string;
  title: string;
  company: string;
  location: string;
  description: string;
  url: string;
  category: Category;
  reason: string;
  duplicate: boolean;
  viewedAt?: number | null;
};
export type DiscoveryState = {
  updatedAt: number | null;
  hits: Opportunity[];
  reports: { name: string; count: number; error?: string }[];
};

export const countries = {
  "40": "Казахстан",
  "16": "Беларусь",
  "97": "Узбекистан",
  "48": "Кыргызстан",
  "13": "Армения",
  "9": "Азербайджан",
  "62": "Молдова",
  "86": "Таджикистан",
  "93": "Туркменистан",
} as const;
export const regions = ["ru", "cis", "world"] as const;
export type Region = (typeof regions)[number];
export type SearchSettings = {
  regions: Region[];
  countries: string[];
  habr: boolean;
  includeLeads: boolean;
  keywords: string;
};
export const defaultSearch: SearchSettings = {
  regions: [...regions],
  countries: Object.keys(countries),
  habr: true,
  includeLeads: true,
  keywords: "",
};

export type VacancyCheck = {
  state: "open" | "closed" | "unknown";
  note: string;
  checked: string;
  region: "restricted" | "review" | "worldwide" | "domestic";
  reason: string;
};
