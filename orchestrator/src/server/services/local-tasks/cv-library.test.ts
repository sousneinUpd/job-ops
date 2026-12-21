import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixturePdf } from "./cv-fixture";
import { createCvLibrary } from "./cv-library";

describe("CV library", () => {
  let db: Database.Database;
  let library: ReturnType<typeof createCvLibrary>;
  const owner = { tenant: "tenant-a", user: "user-a", profile: "profile-a" };
  const pdf = fixturePdf();
  const input = {
    title: "Android",
    description: "Synthetic fixture",
    market: "ru" as const,
    language: "ru" as const,
    pdf: pdf.toString("base64"),
  };
  const criteria = {
    company: "Example",
    market: "ru" as const,
    language: "ru" as const,
  };

  beforeEach(() => {
    db = new Database(":memory:");
    library = createCvLibrary(db);
  });

  afterEach(() => db.close());

  it("resolves private filenames by the language of each actual PDF", () => {
    const ru = library.add(owner, input);
    const en = library.add(owner, {
      ...input,
      language: "en",
      market: "international",
    });
    const save = db.prepare(
      "INSERT INTO local_cv_names VALUES(@tenant,@user,@profile,@language,@stem)",
    );
    save.run({
      ...owner,
      language: "ru",
      stem: "Пример Имя. Android Developer",
    });
    save.run({
      ...owner,
      language: "en",
      stem: "Example Name. Android Developer",
    });
    expect(library.attachmentName(owner, ru.id)).toBe(
      "Пример Имя. Android Developer.pdf",
    );
    expect(library.attachmentName(owner, en.id)).toBe(
      "Example Name. Android Developer.pdf",
    );
    expect(() =>
      library.attachmentName({ ...owner, user: "other" }, ru.id),
    ).toThrow();
  });
  it("isolates lists and files across each owner dimension", () => {
    const version = library.add(owner, input);
    expect(library.file(owner, version.id)).toEqual(pdf);
    for (const other of [
      { ...owner, tenant: "tenant-b" },
      { ...owner, user: "user-b" },
      { ...owner, profile: "profile-b" },
    ]) {
      expect(library.list(other)).toEqual([]);
      expect(library.file(other, version.id)).toBeNull();
      expect(library.preview(other, criteria)).toBeNull();
    }
    expect(library.file(owner, "missing")).toBeNull();
  });

  it("keeps earlier versions immutable and pins an attempt to its original version", () => {
    const first = library.add(owner, input);
    expect(library.pin(owner, "attempt-a", criteria)?.id).toBe(first.id);
    const second = library.add(owner, {
      ...input,
      family: first.family,
      title: "Updated",
    });
    expect(second.family).toBe(first.family);
    expect(second.version).toBe(first.version + 1);
    expect(second.id).not.toBe(first.id);
    expect(library.preview(owner, criteria)?.id).toBe(second.id);
    expect(library.pin(owner, "attempt-a", criteria)?.id).toBe(first.id);
    expect(library.file(owner, first.id)).toEqual(pdf);
    library.add(owner, { ...input, title: "Other" });
    expect(
      library.pin(owner, "attempt-b", { ...criteria, company: "  EXAMPLE  " })
        ?.id,
    ).toBe(second.id);
    expect(() =>
      library.pin(owner, "attempt-a", { ...criteria, company: "Another" }),
    ).toThrow();
    expect(
      library.pin({ ...owner, user: "other" }, "attempt-a", criteria),
    ).toBeNull();
  });

  it("splits companies consistently across families within the requested market and language", () => {
    const a = library.add(owner, input);
    const b = library.add(owner, { ...input, title: "Variant B" });
    library.add(owner, { ...input, market: "international", language: "en" });
    const selections = new Set<string>();
    for (let i = 0; i < 80; i++) {
      const query = { ...criteria, company: `Example ${i}` };
      const selected = library.preview(owner, query);
      expect([a.id, b.id]).toContain(selected?.id);
      expect(library.preview(owner, query)?.id).toBe(selected?.id);
      if (selected) selections.add(selected.id);
    }
    expect(selections.size).toBe(2);
  });

  it("returns no selection when absent and rejects invalid uploads or family changes", () => {
    expect(library.preview(owner, criteria)).toBeNull();
    expect(library.pin(owner, "missing", criteria)).toBeNull();
    expect(() =>
      library.add(owner, { ...input, pdf: "bm90IGEgcGRm" }),
    ).toThrow();
    const first = library.add(owner, input);
    expect(() =>
      library.add(owner, {
        ...input,
        family: first.family,
        market: "international",
        language: "en",
      }),
    ).toThrow();
    expect(library.list(owner)).toHaveLength(1);
  });
});
