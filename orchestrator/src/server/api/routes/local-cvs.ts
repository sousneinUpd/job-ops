import { notFound } from "@infra/errors";
import { asyncRoute, ok } from "@infra/http";
import { db } from "@server/db";
import { extractPdfText } from "@server/services/document-text-extraction";
import { pdfDisposition } from "@server/services/local-tasks/cv-filename";
import { createCvLibrary } from "@server/services/local-tasks/cv-library";
import { employerKey } from "@shared/availability";
import { Router } from "express";

export function cvRouter(
  owner: () => { tenant: string; user: string; profile: string },
) {
  const router = Router();
  let library: ReturnType<typeof createCvLibrary> | undefined;
  function access() {
    const identity = owner();
    library ??= createCvLibrary(db.$client);
    return { identity, service: library };
  }
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    next();
  });
  router.get("/", (_req, res) => {
    const { identity, service } = access();
    ok(res, service.list(identity));
  });
  router.post("/", (req, res) => {
    const { identity, service } = access();
    ok(res, service.add(identity, req.body));
  });
  router.post("/preview", (req, res) => {
    const { identity, service } = access();
    const input = req.body;
    const company =
      typeof input?.company === "string" && input.company.trim()
        ? employerKey(input.company, "preview")
        : input?.company;
    ok(res, service.preview(identity, { ...input, company }));
  });
  router.get(
    "/:id/experience",
    asyncRoute(async (req, res) => {
      const { identity, service } = access();
      const file = service.file(identity, String(req.params.id));
      if (!file) throw notFound("Резюме не найдено");
      const text = await extractPdfText(file).catch(() => "");
      const match =
        /^[ \t]*(?:опыт работы|(?:professional |work |employment )?experience|employment history)(?=\s|[:·]|$)/im.exec(
          text,
        );
      const experience = match
        ? text
            .slice(match.index + match[0].length)
            .replace(/^[\s:·-]+/, "")
            .replace(/\s+/g, " ")
            .slice(0, 320)
        : "";
      ok(res, { experience });
    }),
  );
  router.get("/:id/file", (req, res) => {
    const { identity, service } = access();
    const file = service.file(identity, req.params.id);
    if (!file) throw notFound("Резюме не найдено");
    res.setHeader(
      "Content-Disposition",
      pdfDisposition(service.attachmentName(identity, req.params.id), "inline"),
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type("application/pdf").send(file);
  });
  return router;
}
