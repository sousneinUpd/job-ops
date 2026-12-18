export const modelTasks = [
  "extract",
  "format",
  "translate",
  "letter",
  "contacts",
] as const;
export type ModelTask = (typeof modelTasks)[number];
export type ModelChoices = Record<ModelTask, string>;
export type ModelState = {
  choices: ModelChoices;
  installed: string[];
  running: boolean;
  loaded: string[];
};
export type PreviewRequest = {
  task: ModelTask;
  model: string;
  text: string;
  language: "ru" | "en";
  facts?: string;
};
export type ModelPreview = {
  text: string;
  model: string;
  elapsedMs: number;
  tokensPerSecond: number;
};
