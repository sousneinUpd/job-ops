export type AgentTask = "discovery" | "dry-run" | "freezes";
export type AgentMode = "ready" | "paused" | "stopped";
export type AgentSchedule = {
  enabled: boolean;
  hour: number;
  tasks: AgentTask[];
};
export type AgentRun = {
  id: number;
  task: string;
  trigger: "manual" | "schedule";
  status:
    | "queued"
    | "running"
    | "waiting-network"
    | "cancelled"
    | "done"
    | "failed";
  attempts: number;
  acceptedAt: number;
  updatedAt: number;
  summary: string | null;
};
export type AgentState = {
  mode: AgentMode;
  schedule: AgentSchedule;
  runs: AgentRun[];
};
export type AgentAction =
  | { action: "run"; task: AgentTask }
  | { action: "mode"; mode: AgentMode }
  | { action: "schedule"; schedule: AgentSchedule }
  | { action: "resume-network" };
