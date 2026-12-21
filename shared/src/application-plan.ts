export type PlanChannel = "telegram" | "email" | "hh" | "site";
export type PlanInput = {
  mode: "manual" | "auto";
  market: "ru" | "international";
  language: "ru" | "en";
  cvId?: string;
  items: {
    id: string;
    cvId?: string;
    channels: PlanChannel[];
    draft: string;
  }[];
};
export type PlanRow = {
  saved?: DeliveryRow;
  id: string;
  title: string;
  company: string;
  draft: string;
  channels: Partial<Record<PlanChannel, string>>;
  market: PlanInput["market"];
  warning: string;
  description?: string;
  summary?: string;
  project?: string;
  requiredStack?: string;
  optionalStack?: string;
};
export type PlanResult = {
  review: string;
  rows: (Pick<PlanRow, "id" | "title" | "company" | "draft" | "channels"> & {
    cv: { id: string; title: string; version: number } | null;
    issues: string[];
  })[];
};

export type DeliveryRow = Pick<
  PlanRow,
  "id" | "title" | "company" | "draft" | "channels"
> & {
  cv: { id: string; title: string; version: number };
  status: Partial<
    Record<PlanChannel, "manual" | "sent" | "unknown" | "failed" | "pending">
  >;
  note: string;
  createdAt?: string;
  sentAt?: Partial<Record<PlanChannel, string>>;
};
