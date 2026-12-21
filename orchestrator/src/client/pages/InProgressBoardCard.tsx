import type { JobListItem } from "@shared/types.js";
import { Layers } from "lucide-react";
import type React from "react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn, formatTimestamp } from "@/lib/utils";
import {
  ContactLinks,
  displaySalary,
  type RecruiterContact,
} from "./VacancySections";

export type InProgressBoardCardProps = {
  job: JobListItem;
  latestEventAt: number | null;
  jobPageLinkState: { jobPageBackTo: string };
  isMoving: boolean;
  cardClassName?: string;
  onDragStart: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
  contact?: RecruiterContact;
  pay?: string;
  pending?: boolean;
  controls?: React.ReactNode;
  count?: number;
  onPlan?: () => void;
  onAttempts?: () => void;
  onDetails?: () => void;
};

export const InProgressBoardCard: React.FC<InProgressBoardCardProps> = ({
  job,
  latestEventAt,
  jobPageLinkState,
  isMoving,
  cardClassName,
  onDragStart,
  onDragEnd,
  pending,
  contact,
  pay,
  controls,
  count = 1,
  onPlan,
  onAttempts,
  onDetails,
}) => {
  const stacked = Boolean(
    onPlan && onDetails && (contact?.tg || contact?.mail),
  );
  const salary = displaySalary(job.salary) || displaySalary(pay);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: full-card drag target for kanban lanes
    <div
      draggable={!isMoving}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cn(
        "@container relative isolate [&_button]:relative [&_button]:z-10 min-w-0 rounded-lg border border-foreground/20 bg-card px-2.5 py-2 shadow-sm transition-colors hover:border-primary/60 [overflow-wrap:anywhere]",
        cardClassName,
        isMoving && "opacity-70",
      )}
    >
      <Link
        to={`/job/${job.id}`}
        state={jobPageLinkState}
        draggable={false}
        aria-label={job.employer + " · " + job.title}
        className="absolute inset-0 rounded-lg focus-visible:outline-2 focus-visible:outline-primary"
      />
      <div className="flex items-center gap-1">
        <strong
          className="min-w-0 flex-1 truncate text-sm"
          title={job.employer}
        >
          {job.employer}
        </strong>
        {onAttempts && (
          <button
            type="button"
            data-board-card-menu=""
            title="Все отклики компании"
            aria-label={"Все отклики компании: " + count}
            onClick={onAttempts}
            className="flex items-center gap-1 rounded-md bg-primary/10 px-1.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary/20"
          >
            <Layers className="size-3" />
            {count}
          </button>
        )}
      </div>
      <div
        title={job.title}
        className="line-clamp-2 text-xs font-medium leading-4 text-foreground/85"
      >
        {job.title}
      </div>
      {salary && (
        <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          {salary}
        </div>
      )}
      <div
        className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground"
        data-board-card-menu=""
      >
        <time
          title={
            latestEventAt
              ? "Компания обновлена · " + formatTimestamp(latestEventAt)
              : "Нет событий"
          }
        >
          {latestEventAt
            ? new Date(latestEventAt * 1000).toLocaleDateString("ru-RU", {
                day: "2-digit",
                month: "short",
              })
            : "—"}
        </time>
        {controls}
      </div>
      <div
        className={cn(
          "items-center gap-1 mt-1.5 border-t border-border/70 pt-1.5",
          stacked ? "grid grid-cols-[1.4fr_1fr]" : "flex flex-wrap",
        )}
        data-board-card-menu=""
      >
        {onPlan && (
          <Button
            type="button"
            data-board-card-menu=""
            size="sm"
            className={cn(
              "h-7 flex-auto px-2 text-xs",
              stacked && "min-w-0 px-0 text-[clamp(9px,6.6cqw,12px)]",
            )}
            onClick={onPlan}
          >
            Откликнуться
          </Button>
        )}
        {onDetails && (
          <Button
            type="button"
            className={cn(
              "flex-1 h-7 min-w-0 text-xs px-1 bg-primary/10 text-primary hover:bg-primary/20",
              stacked && "col-span-2 row-start-2 w-full",
            )}
            onClick={onDetails}
          >
            Детали
          </Button>
        )}
        {contact && (contact.tg || contact.mail) && (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className={cn(
                  "inline-flex h-7 px-1.5 text-xs",
                  stacked &&
                    "col-start-2 row-start-1 min-w-0 px-0 text-[clamp(9px,6.6cqw,12px)]",
                )}
              >
                Контакты
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="space-y-2">
              <h4 className="text-sm font-semibold">Контакты HR</h4>
              <ContactLinks contact={contact} />
            </PopoverContent>
          </Popover>
        )}
      </div>
      {pending && (
        <p className="mt-1 text-[11px] text-muted-foreground">Обработка…</p>
      )}
    </div>
  );
};
