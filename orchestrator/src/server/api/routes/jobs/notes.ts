import { badRequest, notFound } from "@infra/errors";
import { fail, ok } from "@infra/http";
import { logger } from "@infra/logger";
import * as jobsRepo from "@server/repositories/jobs";
import { sendMessageForJob } from "@server/services/ghostwriter";
import { type Request, type Response, Router } from "express";
import { jobNoteSchema, toJobsRouteError } from "./shared";

export const jobsNotesRouter = Router();

function getRequestId(res: Response): string {
  return String(res.getHeader("x-request-id") || "unknown");
}

async function loadJobOrRespondNotFound(
  req: Request,
  res: Response,
  route: string,
  requestId: string,
  noteId?: string,
) {
  const job = await jobsRepo.getJobById(req.params.id);
  if (job) {
    return job;
  }

  const err = notFound("Job not found");
  logger.warn("Job note route failed", {
    route,
    jobId: req.params.id,
    noteId,
    requestId,
    status: err.status,
    code: err.code,
  });
  fail(res, err);
  return null;
}

function failJobNotesRoute(
  req: Request,
  res: Response,
  route: string,
  requestId: string,
  error: unknown,
  noteId?: string,
): void {
  const err = toJobsRouteError(error);
  logger.error("Job note route failed", {
    route,
    jobId: req.params.id,
    noteId,
    requestId,
    status: err.status,
    code: err.code,
    details: err.details,
    errorMessage: error instanceof Error ? error.message : undefined,
  });
  fail(res, err);
}

jobsNotesRouter.get("/:id/notes", async (req: Request, res: Response) => {
  const requestId = getRequestId(res);
  const route = "GET /api/jobs/:id/notes";

  try {
    const job = await loadJobOrRespondNotFound(req, res, route, requestId);
    if (!job) return;

    const notes = await jobsRepo.listJobNotes(job.id);

    logger.info("Job notes fetched", {
      route,
      jobId: job.id,
      requestId,
      returnedCount: notes.length,
    });

    ok(res, notes);
  } catch (error) {
    failJobNotesRoute(req, res, route, requestId, error);
  }
});

jobsNotesRouter.post("/:id/notes", async (req: Request, res: Response) => {
  const requestId = getRequestId(res);
  const route = "POST /api/jobs/:id/notes";

  try {
    const input = jobNoteSchema.safeParse(req.body);
    if (!input.success) {
      return fail(
        res,
        badRequest("Invalid job note request", input.error.flatten()),
      );
    }

    const job = await loadJobOrRespondNotFound(req, res, route, requestId);
    if (!job) return;

    const note = await jobsRepo.createJobNote({
      jobId: job.id,
      ...input.data,
    });

    logger.info("Job note created", {
      route,
      jobId: job.id,
      noteId: note.id,
      requestId,
    });

    ok(res, note, 201);
  } catch (error) {
    failJobNotesRoute(req, res, route, requestId, error);
  }
});

const outreachNoteTitle = "Автоотклик: в очереди";
const outreachDraftTitle = "Автоотклик: черновик";
const pendingOutreach = new Set<string>();

jobsNotesRouter.post(
  "/:id/queue-outreach",
  async (req: Request, res: Response) => {
    const requestId = getRequestId(res);
    const route = "POST /api/jobs/:id/queue-outreach";
    const jobId = req.params.id;
    try {
      const job = await loadJobOrRespondNotFound(req, res, route, requestId);
      if (!job) return;
      const dryRun = req.query.dryRun === "1";
      if (!dryRun && !["discovered", "ready"].includes(job.status)) {
        return fail(
          res,
          badRequest("Эта вакансия уже обработана или недоступна."),
        );
      }
      if (pendingOutreach.has(jobId))
        return fail(res, badRequest("Черновик уже готовится."));
      pendingOutreach.add(jobId);
      try {
        const notes = await jobsRepo.listJobNotes(jobId);
        const existing = notes.find(
          (note) => note.title === outreachDraftTitle,
        );
        if (!dryRun && existing && req.query.regenerate !== "1")
          return ok(res, { queued: true, draft: existing.content });
        if (
          !dryRun &&
          !notes.some((note) => note.title === outreachNoteTitle)
        ) {
          await jobsRepo.createJobNote({
            jobId,
            title: outreachNoteTitle,
            content:
              "Пользователь выбрал вакансию для прямого отклика. Письмо ещё не отправлено.",
          });
        }
        try {
          const response = await sendMessageForJob({
            jobId,
            content: [
              "Write a compact, confident first message to the recruiter in the required language. Return only the message, with no heading or markdown bold.",
              "Format: a greeting, a one-line introduction, up to three short bullet points, and the candidate's signature only if their name is known.",
              "Use only achievements and experience supported by the current candidate's profile or résumé. Put the most relevant fact first. If there are fewer than three verified facts, use fewer bullets.",
              "Use short active statements. Do not invent years of experience, skills, metrics, responsibilities, or promises.",
              "If helpful, name the position or company in the introduction. Keep each bullet to a single line and skip filler, long lists of technologies, and questions.",
            ].join(" "),
          });
          const draft = response.assistantMessage?.content.trim();
          if (!draft) throw new Error("Empty Ghostwriter draft");
          if (!dryRun) {
            if (existing) {
              await jobsRepo.updateJobNote({
                jobId,
                noteId: existing.id,
                title: outreachDraftTitle,
                content: draft,
              });
            } else {
              await jobsRepo.createJobNote({
                jobId,
                title: outreachDraftTitle,
                content: draft,
              });
            }
          }
          return ok(res, { queued: !dryRun, draft });
        } catch (error) {
          logger.warn("Outreach draft generation failed", { jobId, requestId });
          return fail(
            res,
            badRequest(
              "Не удалось подготовить черновик. Проверьте подключение Codex в JobOps.",
            ),
          );
        }
      } finally {
        pendingOutreach.delete(jobId);
      }
    } catch (error) {
      return failJobNotesRoute(req, res, route, requestId, error);
    }
  },
);

jobsNotesRouter.patch(
  "/:id/notes/:noteId",
  async (req: Request, res: Response) => {
    const requestId = getRequestId(res);
    const route = "PATCH /api/jobs/:id/notes/:noteId";

    try {
      const input = jobNoteSchema.safeParse(req.body);
      if (!input.success) {
        return fail(
          res,
          badRequest("Invalid job note request", input.error.flatten()),
        );
      }

      const job = await loadJobOrRespondNotFound(
        req,
        res,
        route,
        requestId,
        req.params.noteId,
      );
      if (!job) return;

      const note = await jobsRepo.updateJobNote({
        jobId: job.id,
        noteId: req.params.noteId,
        ...input.data,
      });
      if (!note) {
        const err = notFound("Job note not found");
        logger.warn("Job note route failed", {
          route,
          jobId: job.id,
          noteId: req.params.noteId,
          requestId,
          status: err.status,
          code: err.code,
        });
        return fail(res, err);
      }

      logger.info("Job note updated", {
        route,
        jobId: job.id,
        noteId: note.id,
        requestId,
      });

      ok(res, note);
    } catch (error) {
      failJobNotesRoute(req, res, route, requestId, error, req.params.noteId);
    }
  },
);

jobsNotesRouter.delete(
  "/:id/notes/:noteId",
  async (req: Request, res: Response) => {
    const requestId = getRequestId(res);
    const route = "DELETE /api/jobs/:id/notes/:noteId";

    try {
      const job = await loadJobOrRespondNotFound(
        req,
        res,
        route,
        requestId,
        req.params.noteId,
      );
      if (!job) return;

      const deletedCount = await jobsRepo.deleteJobNote({
        jobId: job.id,
        noteId: req.params.noteId,
      });
      if (deletedCount === 0) {
        const err = notFound("Job note not found");
        logger.warn("Job note route failed", {
          route,
          jobId: job.id,
          noteId: req.params.noteId,
          requestId,
          status: err.status,
          code: err.code,
        });
        return fail(res, err);
      }

      logger.info("Job note deleted", {
        route,
        jobId: job.id,
        noteId: req.params.noteId,
        requestId,
      });

      ok(res, null);
    } catch (error) {
      failJobNotesRoute(req, res, route, requestId, error, req.params.noteId);
    }
  },
);
