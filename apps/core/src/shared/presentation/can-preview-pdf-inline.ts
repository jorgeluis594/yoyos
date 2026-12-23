/** Phone browsers and browsers without a PDF viewer show an empty frame, so they get a link to the PDF instead. */
export function canPreviewPdfInline(): boolean {
  if (typeof navigator === "undefined") return true;
  if (navigator.pdfViewerEnabled === false) return false;
  return !window.matchMedia?.("(pointer: coarse)").matches;
}
