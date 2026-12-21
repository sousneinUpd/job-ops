import { expect, it } from "vitest";
import { pdfDisposition, validPdfName } from "./cv-filename";

it("preserves UTF-8 filenames in email and download headers", () => {
  const name = "Пример Имя. Senior Android Developer.pdf";
  for (const mode of ["attachment", "inline"] as const) {
    expect(pdfDisposition(name, mode)).toBe(
      mode + "; filename*=UTF-8''" + encodeURIComponent(name),
    );
    expect(pdfDisposition("Example Name. Android.pdf", mode)).toBe(
      mode + '; filename="Example Name. Android.pdf"',
    );
  }
});
it("rejects paths, control characters and header injection", () => {
  for (const name of [
    "../CV.pdf",
    "C:\\temp\\x.pdf",
    "a\r\nBcc: other.pdf",
    'a".pdf',
    "NUL.pdf",
  ])
    expect(validPdfName(name)).toBe(false);
});
