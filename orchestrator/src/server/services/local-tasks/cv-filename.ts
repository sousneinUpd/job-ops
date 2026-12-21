export function validPdfName(name: string) {
  return (
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]*\.pdf$/u.test(name) &&
    Buffer.byteLength(name) <= 220 &&
    !/^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(name)
  );
}
export function pdfDisposition(name: string, mode: "inline" | "attachment") {
  if (!validPdfName(name)) throw new Error("Invalid PDF filename");
  if (/^[\x20-\x7e]+$/.test(name)) return mode + '; filename="' + name + '"';
  return mode + "; filename*=UTF-8''" + encodeURIComponent(name);
}
