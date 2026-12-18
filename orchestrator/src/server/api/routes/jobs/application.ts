import { badRequest, notFound } from "@infra/errors";
import { fail, ok, okWithMeta } from "@infra/http";
import { logger } from "@infra/logger";
import { trackServerProductEvent } from "@infra/product-analytics";
import { isDemoMode } from "@server/config/demo";
import { resolveRequestOrigin } from "@server/infra/request-origin";
import * as jobsRepo from "@server/repositories/jobs";
import { trackCanonicalActivationEvent } from "@server/services/activation-funnel";
import { transitionStage } from "@server/services/applicationTracking";
import { simulateApplyJob } from "@server/services/demo-simulator";
import {
  prepareGmailApplication,
  sendPreparedGmailApplication,
} from "@server/services/gmail-application";
import { notifyJobCompleteWebhook } from "@server/services/jobs/webhooks";
import * as visaSponsors from "@server/services/visa-sponsors/index";
import { type Request, type Response, Router } from "express";
import { z } from "zod";
import { hydrateJobPdfFreshness, requireJob, toJobsRouteError } from "./shared";

export const jobsApplicationRouter = Router();
const gmailApplicationSchema = z.object({
  to: z.string().email().max(254),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(12_000),
});
const gmailSendInFlight = new Set<string>();
const gmailAttemptTitle = "Gmail: отправка начата";
const gmailReceiptTitle = "Gmail: отклик отправлен";

jobsApplicationRouter.post(
  "/:id/send-gmail",
  async (req: Request, res: Response) => {
    const id = req.params.id;
    if (gmailSendInFlight.has(id))
      return fail(res, badRequest("Отправка уже выполняется."));
    gmailSendInFlight.add(id);
    try {
      if (isDemoMode())
        return fail(res, badRequest("Отправка выключена в деморежиме."));
      const parsed = gmailApplicationSchema.safeParse(req.body);
      if (!parsed.success)
        return fail(res, badRequest("Проверьте адрес, тему и текст письма."));
      const job = await requireJob(id);
      if (!["discovered", "ready"].includes(job.status)) {
        return fail(res, badRequest("Вакансия уже обработана или недоступна."));
      }
      const notes = await jobsRepo.listJobNotes(id);
      if (
        notes.some((note) =>
          [gmailAttemptTitle, gmailReceiptTitle].includes(note.title),
        )
      ) {
        return fail(
          res,
          badRequest(
            "Отправка уже зарегистрирована. Проверьте папку «Отправленные» перед повтором.",
          ),
        );
      }
      const prepared = await prepareGmailApplication(job, parsed.data);
      await jobsRepo.createJobNote({
        jobId: id,
        title: gmailAttemptTitle,
        content:
          "Получатель: " +
          parsed.data.to +
          "\nПроверьте Gmail, если подтверждение не появилось.",
      });
      const receipt = await sendPreparedGmailApplication(
        prepared.raw,
        prepared.transport,
      );
      await jobsRepo.createJobNote({
        jobId: id,
        title: gmailReceiptTitle,
        content: [
          "Получатель: " + parsed.data.to,
          "Тема: " + parsed.data.subject,
          "CV: " + prepared.attachmentName,
          "Gmail ID: " + receipt.id,
          "",
          parsed.data.body,
        ].join("\n"),
      });
      const appliedAt = new Date();
      transitionStage(
        id,
        "applied",
        Math.floor(appliedAt.getTime() / 1000),
        { eventLabel: "Applied via Gmail", actor: "system" },
        null,
      );
      await jobsRepo.updateJob(id, {
        status: "applied",
        appliedAt: appliedAt.toISOString(),
      });
      return ok(res, { messageId: receipt.id });
    } catch (error) {
      return fail(res, toJobsRouteError(error));
    } finally {
      gmailSendInFlight.delete(id);
    }
  },
);

jobsApplicationRouter.post(
  "/:id/check-sponsor",
  async (req: Request, res: Response) => {
    try {
      const job = await requireJob(req.params.id);

      if (!job.employer) {
        return fail(res, badRequest("Job has no employer name"));
      }

      const sponsorResults = await visaSponsors.searchSponsors(job.employer, {
        limit: 10,
        minScore: 50,
      });

      const { sponsorMatchScore, sponsorMatchNames } =
        visaSponsors.calculateSponsorMatchSummary(sponsorResults);

      const updatedJob = await jobsRepo.updateJob(job.id, {
        sponsorMatchScore: sponsorMatchScore,
        sponsorMatchNames: sponsorMatchNames ?? undefined,
      });

      if (!updatedJob) {
        return fail(res, notFound("Job not found"));
      }

      if (sponsorMatchScore >= 50 && sponsorResults.length > 0) {
        void trackServerProductEvent(
          "sponsor_match_found",
          {
            match_score: sponsorMatchScore,
            match_count: sponsorResults.length,
          },
          {
            requestOrigin: resolveRequestOrigin(req),
            urlPath: "/visa-sponsors",
          },
        );
      }

      ok(res, {
        ...(await hydrateJobPdfFreshness(updatedJob)),
        matchResults: sponsorResults.slice(0, 5).map((r) => ({
          name: r.sponsor.organisationName,
          score: r.score,
        })),
      });
    } catch (error) {
      fail(res, toJobsRouteError(error));
    }
  },
);

jobsApplicationRouter.post(
  "/:id/apply",
  async (req: Request, res: Response) => {
    try {
      if (isDemoMode()) {
        const updatedJob = await simulateApplyJob(req.params.id);
        return okWithMeta(res, await hydrateJobPdfFreshness(updatedJob), {
          simulated: true,
        });
      }

      const job = await requireJob(req.params.id);

      const appliedAtDate = new Date();
      const appliedAt = appliedAtDate.toISOString();

      transitionStage(
        job.id,
        "applied",
        Math.floor(appliedAtDate.getTime() / 1000),
        {
          eventLabel: "Applied",
          actor: "system",
        },
        null,
      );

      const updatedJob = await jobsRepo.updateJob(job.id, {
        status: "applied",
        appliedAt,
      });

      if (updatedJob) {
        void trackCanonicalActivationEvent(
          "application_marked_applied",
          {
            source: "jobs_apply_route",
            had_pdf: Boolean(updatedJob.pdfPath),
            tracer_links_enabled: Boolean(updatedJob.tracerLinksEnabled),
            sponsor_match_found:
              typeof updatedJob.sponsorMatchScore === "number" &&
              updatedJob.sponsorMatchScore >= 50,
          },
          {
            occurredAt: appliedAtDate,
            requestOrigin: resolveRequestOrigin(req),
            urlPath: "/jobs",
          },
        );
        notifyJobCompleteWebhook(updatedJob).catch((error) => {
          logger.warn("Job complete webhook dispatch failed", error);
        });
      }

      if (!updatedJob) {
        return fail(res, notFound("Job not found"));
      }

      ok(res, await hydrateJobPdfFreshness(updatedJob));
    } catch (error) {
      fail(res, toJobsRouteError(error));
    }
  },
);
