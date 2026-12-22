export type PlanChannel = "telegram" | "email" | "hh" | "site";
export type PlanInput = {
  mode: "manual" | "auto";
  market: "ru" | "international";
  language: "ru" | "en";
  cvId?: string;
  items: {
    id: string;
    cvId?: string;
    editKey?: string;
    addresses?: Partial<Record<PlanChannel, string>>;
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
  revision?: string;
  history?: Omit<DeliveryRow, "history">[];
  status: Partial<
    Record<PlanChannel, "manual" | "sent" | "unknown" | "failed" | "pending">
  >;
  note: string;
  createdAt?: string;
  sentAt?: Partial<Record<PlanChannel, string>>;
};

export function deliveryKey(row: DeliveryRow) {
  return [
    row.revision ?? row.createdAt ?? "initial",
    ...Object.values(row.status),
  ].join(":");
}
export function deliveredChannels(row: DeliveryRow) {
  const sent = new Set<PlanChannel>();
  for (const attempt of [...(row.history ?? []), row]) {
    for (const [channel, status] of Object.entries(attempt.status))
      if (status === "sent") sent.add(channel as PlanChannel);
  }
  return sent;
}
export function canRevise(row: DeliveryRow) {
  return !Object.values(row.status).some(
    (status) => status === "pending" || status === "unknown",
  );
}
