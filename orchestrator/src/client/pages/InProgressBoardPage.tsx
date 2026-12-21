import { PageHeader } from "@client/components/layout";
import { companyCases } from "@shared/availability";
import {
  type ApplicationStage,
  type JobListItem,
  STAGE_LABELS,
} from "@shared/types.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownAZ, Bot, Columns3, Plus, Search } from "lucide-react";
import React from "react";
import { useLocation } from "react-router-dom";
import { toast } from "sonner";
import { useQueryErrorToast } from "@/client/hooks/useQueryErrorToast";
import { celebrateOffer } from "@/client/lib/celebrate";
import { showErrorToast } from "@/client/lib/error-toast";
import { queryKeys } from "@/client/lib/queryKeys";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import * as api from "../api";
import { AgentsPanel } from "./AgentsPanel";
import { ApplicationPlanDialog } from "./ApplicationPlanDialog";
import { companyMatches, employerTerms } from "./company-search";
import { FollowUps, followKey } from "./FollowUps";
import { InProgressBoardCard } from "./InProgressBoardCard";
import {
  boardStages as BOARD_STAGES,
  boardLabels,
  InterviewDialog,
} from "./InterviewDialog";
import {
  RejectionEditor,
  RejectionReport,
  type RejectionTarget,
} from "./RejectionDialog";
import {
  CompanyAttempts,
  holdText,
  useWatch,
  WatchMenu,
  WatchNav,
  WatchTable,
} from "./WatchPanel";

type BoardCard = {
  companyUpdatedAt?: number;
  job: JobListItem;
  stage: ApplicationStage;
  pending?: boolean;
  contact?: import("./VacancySections").RecruiterContact;
  pay?: string;
  latestEventAt: number | null;
};

const sortByRecent = (a: BoardCard, b: BoardCard) =>
  (b.companyUpdatedAt ?? 0) - (a.companyUpdatedAt ?? 0);

const sortByTitle = (a: BoardCard, b: BoardCard) =>
  a.job.title.localeCompare(b.job.title);

const sortByCompany = (a: BoardCard, b: BoardCard) =>
  a.job.employer.localeCompare(b.job.employer);

const getCardLeftAccentClass = (stage: ApplicationStage) => {
  if (stage === "technical_interview") {
    return "border-l-2 border-l-amber-400/45";
  }
  if (stage === "onsite") {
    return "border-l-2 border-l-amber-400/65";
  }
  if (stage === "offer") {
    return "border-2 border-amber-300/50 shadow-[0_4px_12px_-4px_rgba(251,191,36,0.7)]";
  }
  return "";
};

export const InProgressBoardPage: React.FC = () => {
  const queryClient = useQueryClient();
  const location = useLocation();
  const [rejection, setRejection] = React.useState<RejectionTarget | null>(
    null,
  );
  const [agentTab, setAgentTab] = React.useState<"search" | "tasks" | null>(
    null,
  );
  const [report, setReport] = React.useState(false);
  const [detail, setDetail] = React.useState<string | null>(null);
  const refresh = React.useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["job-watch"] });
    void queryClient.invalidateQueries({ queryKey: followKey });
    return queryClient.invalidateQueries({
      queryKey: queryKeys.jobs.inProgressBoard(),
    });
  }, [queryClient]);
  const jobPageLinkState = React.useMemo(
    () => ({ jobPageBackTo: `${location.pathname}${location.search}` }),
    [location.pathname, location.search],
  );

  const [dragging, setDragging] = React.useState<{
    jobId: string;
    fromStage: ApplicationStage;
  } | null>(null);
  const [dropTargetStage, setDropTargetStage] =
    React.useState<ApplicationStage | null>(null);
  const [movingJobId, setMovingJobId] = React.useState<string | null>(null);
  const [sortMode, setSortMode] = React.useState<
    "updated" | "title" | "company"
  >("updated");
  const boardQuery = useQuery({
    queryKey: queryKeys.jobs.inProgressBoard(),
    queryFn: async () => {
      const [response, states] = await Promise.all([
        api.getJobs({ statuses: ["applied", "in_progress"], view: "list" }),
        api.getBoardStages(),
      ]);
      return response.jobs.map(
        (job): BoardCard => ({
          job,
          ...(states[job.id] ?? { stage: "applied", latestEventAt: null }),
        }),
      );
    },
    refetchInterval: (q) =>
      q.state.data?.some((card) => card.pending) ? 3500 : false,
  });

  const transitionMutation = useMutation({
    mutationFn: ({
      jobId,
      toStage,
    }: {
      jobId: string;
      toStage: ApplicationStage;
    }) =>
      api.transitionJobStage(jobId, {
        toStage,
        ...(toStage === "closed" ? { outcome: "rejected" as const } : {}),
        metadata: {
          actor: "user",
          eventType: "status_update",
          eventLabel: `Moved to ${STAGE_LABELS[toStage]}`,
          reasonCode: "in_progress_board_drag",
        },
      }),
  });

  useQueryErrorToast(boardQuery.error, "Failed to load in-progress board");

  const allCards = boardQuery.data ?? [];
  const watch = useWatch(boardQuery.dataUpdatedAt);
  const { primary, cases } = companyCases(
    allCards,
    watch.section,
    (c) => watch.rows.get(c.job.id)?.position?.state === "open",
    (c) => watch.rows.get(c.job.id)?.companyId,
  );
  // Prefer the rejection that triggered the hold over unrelated old applications.
  const companies = primary
    .map((c) => {
      const hold = watch.rows.get(c.job.id)?.hold;
      if (!hold) return c;
      const active = cases
        .get(c.job.id)
        ?.find(
          (item) =>
            watch.section(item) === "board" &&
            item.stage !== "closed" &&
            item.stage !== "created" &&
            (item.latestEventAt ?? 0) >= hold.at,
        );
      if (active) return active;
      return (
        cases
          .get(c.job.id)
          ?.find(
            (item) =>
              item.job.id === hold.job &&
              ((item.stage === "closed" && watch.section(item) === "board") ||
                (watch.section(c) !== "board" &&
                  watch.section(item) === "freeze")),
          ) ?? c
      );
    })
    .map((c) => ({
      ...c,
      companyUpdatedAt: Math.max(
        ...(cases.get(c.job.id) ?? [c]).map((item) =>
          Math.max(
            Date.parse(item.job.updatedAt || item.job.discoveredAt) || 0,
            Date.parse(watch.rows.get(item.job.id)?.updatedAt || "") || 0,
            (item.latestEventAt ?? 0) * 1000,
          ),
        ),
      ),
    }));
  const searchIndex = React.useMemo(
    () =>
      new Map(
        (boardQuery.data ?? []).map(({ job }) => [
          job.id,
          employerTerms(job.employer),
        ]),
      ),
    [boardQuery.data],
  );
  const matches = companyMatches(watch.search);
  const cards = watch.search.trim()
    ? companies.filter((c) =>
        (cases.get(c.job.id) ?? [c]).some((item) =>
          matches(searchIndex.get(item.job.id)),
        ),
      )
    : companies;
  const [planIds, setPlanIds] = React.useState<string[] | null>(null);
  function planFor(id: string) {
    const ids = (cases.get(id) ?? [])
      .filter((c) => c.stage === "created" && !c.job.appliedAt)
      .map((c) => c.job.id);
    return ids.length ? () => setPlanIds(ids) : undefined;
  }
  const planHold = planIds && watch.rows.get(planIds[0])?.hold;
  const [attemptId, showAttempts] = React.useState<string | null>(null);
  const isLoading = boardQuery.isPending;

  const lanes = React.useMemo(() => {
    const sortFn =
      sortMode === "title"
        ? sortByTitle
        : sortMode === "company"
          ? sortByCompany
          : sortByRecent;

    const grouped: Record<ApplicationStage, BoardCard[]> = {
      created: [],
      applied: [],
      recruiter_screen: [],
      assessment: [],
      hiring_manager_screen: [],
      technical_interview: [],
      onsite: [],
      offer: [],
      closed: [],
    };

    for (const card of cards) {
      if (watch.section(card) !== "board") continue;
      const stage =
        card.stage === "assessment"
          ? "technical_interview"
          : card.stage === "hiring_manager_screen"
            ? "recruiter_screen"
            : card.stage;
      grouped[stage].push({ ...card, stage });
    }

    for (const stage of BOARD_STAGES) {
      grouped[stage].sort(sortFn);
    }

    return grouped;
  }, [cards, sortMode, watch.section]);

  const handleDropToStage = React.useCallback(
    async (toStage: ApplicationStage) => {
      if (!dragging || dragging.fromStage === toStage) {
        setDropTargetStage(null);
        return;
      }

      const { jobId } = dragging;
      const previousCards =
        queryClient.getQueryData<BoardCard[]>(
          queryKeys.jobs.inProgressBoard(),
        ) ?? [];
      if (toStage === "closed") {
        const job = previousCards.find((card) => card.job.id === jobId)?.job;
        setRejection({
          id: jobId,
          title: job ? job.employer + " · " + job.title : "Вакансия",
          from: dragging.fromStage,
        });
        setDragging(null);
        setDropTargetStage(null);
        return;
      }
      const nowEpoch = Math.floor(Date.now() / 1000);

      setMovingJobId(jobId);
      queryClient.setQueryData<BoardCard[]>(
        queryKeys.jobs.inProgressBoard(),
        (current) =>
          (current ?? []).map((card) =>
            card.job.id === jobId
              ? { ...card, stage: toStage, latestEventAt: nowEpoch }
              : card,
          ),
      );

      try {
        await transitionMutation.mutateAsync({ jobId, toStage });
        void refresh();
        toast.success(`Moved to ${STAGE_LABELS[toStage]}`);
        await queryClient.invalidateQueries({
          queryKey: queryKeys.jobs.inProgressBoard(),
        });
        if (toStage === "offer") {
          celebrateOffer();
        }
      } catch (error) {
        queryClient.setQueryData(
          queryKeys.jobs.inProgressBoard(),
          previousCards,
        );
        showErrorToast(error, "Failed to move stage");
      } finally {
        setMovingJobId(null);
        setDragging(null);
        setDropTargetStage(null);
      }
    },
    [dragging, queryClient, transitionMutation, refresh],
  );

  return (
    <>
      <AgentsPanel
        key={agentTab ?? "closed"}
        initialTab={agentTab ?? "tasks"}
        open={!!agentTab}
        onOpenChange={(open) => {
          if (!open) setAgentTab(null);
        }}
      />
      <PageHeader
        icon={Columns3}
        title="Собеседования"
        subtitle="Вакансии и этапы отбора"
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5"
              onClick={() => setAgentTab("search")}
            >
              <Search className="h-4 w-4" />
              Поиск вакансий
            </Button>{" "}
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5"
              onClick={() => setAgentTab("tasks")}
            >
              <Bot className="h-4 w-4" />
              Агенты
            </Button>
            <Button asChild size="sm" variant="outline" className="h-8">
              <a href="/plan.html">План</a>
            </Button>
            <FollowUps
              undated={[...watch.rows.values()].filter(
                (r) => r.hold?.job === r.id && r.hold.until === null,
              )}
              openJob={setDetail}
              refresh={refresh}
            />
            <Button
              size="sm"
              className="text-xs h-8"
              variant="outline"
              onClick={() => setReport(true)}
            >
              Аналитика отказов
            </Button>
            <Select
              value={sortMode}
              onValueChange={(value) =>
                setSortMode(value as "updated" | "title" | "company")
              }
            >
              <SelectTrigger className="h-8 w-[132px] text-xs">
                <ArrowDownAZ className="mr-1.5 h-3.5 w-3.5" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="updated">Обновлено</SelectItem>
                <SelectItem value="title">Title</SelectItem>
                <SelectItem value="company">Company</SelectItem>
              </SelectContent>
            </Select>
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setDetail("new")}
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </Button>
          </div>
        }
      />
      <main className="w-full px-3 py-3 h-[calc(100dvh-5rem)] flex flex-col">
        <WatchNav watch={watch} cards={cards} />
        {watch.tab !== "board" ? (
          <WatchTable
            sortMode={sortMode}
            watch={watch}
            cards={cards}
            open={setDetail}
            cases={cases}
            planFor={planFor}
            show={showAttempts}
          />
        ) : isLoading ? (
          <div className="rounded-lg border border-dashed border-border/60 p-6 text-sm text-muted-foreground">
            Loading board...
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-x-auto pb-2">
            <div className="grid grid-rows-1 grid-cols-7 h-full min-w-0 items-stretch gap-1.5 lg:gap-2.5">
              {BOARD_STAGES.map((stage) => {
                const laneCards = lanes[stage];
                return (
                  <section
                    key={stage}
                    aria-label={boardLabels[stage] + " lane"}
                    onDragOver={(event) => {
                      event.preventDefault();
                      if (!dragging || dragging.fromStage === stage) return;
                      setDropTargetStage(stage);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      void handleDropToStage(stage);
                    }}
                    onDragLeave={() => {
                      if (dropTargetStage === stage) {
                        setDropTargetStage(null);
                      }
                    }}
                    className={cn(
                      "flex h-full flex-col rounded-xl border border-border/70 bg-muted/30 shadow-[0_10px_24px_-20px_rgba(0,0,0,0.8)] transition-colors",
                      "min-w-0 min-h-0 overflow-hidden",
                      dropTargetStage === stage &&
                        "border-sky-400/70 bg-sky-500/15",
                    )}
                  >
                    <header className="flex flex-wrap items-center justify-between gap-1 border-b border-border/60 px-2 py-2.5">
                      <h2 className="min-w-0 text-xs font-semibold [overflow-wrap:anywhere]">
                        {boardLabels[stage]}
                      </h2>
                      <Badge variant="outline" className="px-1.5 tabular-nums">
                        {laneCards.length}
                      </Badge>
                    </header>

                    {
                      <div
                        className={cn(
                          "min-h-0 flex-1 space-y-2 p-1 lg:p-2 [scrollbar-width:thin]",
                          dragging ? "overflow-hidden" : "overflow-y-auto",
                        )}
                      >
                        {laneCards.length === 0 ? (
                          <div className="rounded-md border border-dashed border-border/35 bg-background/20 px-2.5 py-2 [overflow-wrap:anywhere] text-[11px] text-muted-foreground/80">
                            Перетащите сюда
                          </div>
                        ) : (
                          laneCards.map(
                            ({
                              job,
                              companyUpdatedAt,
                              stage,
                              pending,
                              contact,
                              pay,
                            }) => (
                              <InProgressBoardCard
                                key={job.id}
                                pending={pending}
                                count={watch.count(cases.get(job.id) || [])}
                                onPlan={planFor(job.id)}
                                onAttempts={() => showAttempts(job.id)}
                                controls={
                                  <WatchMenu watch={watch} id={job.id} />
                                }
                                contact={contact}
                                pay={pay}
                                job={job}
                                latestEventAt={
                                  companyUpdatedAt
                                    ? companyUpdatedAt / 1000
                                    : null
                                }
                                jobPageLinkState={jobPageLinkState}
                                isMoving={movingJobId === job.id}
                                cardClassName={getCardLeftAccentClass(stage)}
                                onDragStart={(event) => {
                                  if (
                                    (event.target as HTMLElement).closest(
                                      "[data-board-card-menu]",
                                    )
                                  ) {
                                    event.preventDefault();
                                    return;
                                  }
                                  setDragging({
                                    jobId: job.id,
                                    fromStage: stage,
                                  });
                                  event.dataTransfer.effectAllowed = "move";
                                }}
                                onDragEnd={() => {
                                  setDragging(null);
                                  setDropTargetStage(null);
                                }}
                                onDetails={() => setDetail(job.id)}
                              />
                            ),
                          )
                        )}
                      </div>
                    }
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </main>
      {planIds && (
        <ApplicationPlanDialog
          hold={planHold ? holdText(planHold) : undefined}
          ids={planIds}
          close={() => setPlanIds(null)}
        />
      )}
      {attemptId && cases.has(attemptId) && !detail && (
        <CompanyAttempts
          items={cases.get(attemptId)!}
          watch={watch}
          close={() => showAttempts(null)}
          open={setDetail}
        />
      )}
      {detail && (
        <InterviewDialog
          key={detail}
          id={detail}
          select={setDetail}
          refresh={refresh}
        />
      )}

      {rejection && (
        <RejectionEditor
          target={rejection}
          close={() => setRejection(null)}
          refresh={refresh}
        />
      )}
      {report && (
        <RejectionReport
          close={() => setReport(false)}
          open={(id) => {
            setReport(false);
            setDetail(id);
          }}
        />
      )}
    </>
  );
};
