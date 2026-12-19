import {
  cleanStudyText,
  computeDocumentId,
  type PdfPageText,
} from "@/lib/study-content";

export const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_INLINE_PDF_BASE64_BYTES = 11 * 1024 * 1024; // ~11 MB raw -> ~14.7 MB base64
const MAX_SCANNED_PAGES = 15;
const MIN_MEANINGFUL_TEXT_CHARS = 80;
const MIN_AVG_CHARS_PER_PAGE = 35;

export type PdfExtractionResult = {
  documentId: string;
  fileName: string;
  pageCount: number;
  pages: PdfPageText[];
  rawText: string;
  cleanedText: string;
  removedLines: number;
  extractionMethod: "pdfjs" | "gemini-vision" | "gemini-document";
  warning?: string;
};

type TextItemLike = {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
};

function hasPdfSignature(bytes: Uint8Array): boolean {
  const searchLen = Math.min(bytes.length, 1024);
  for (let i = 0; i <= searchLen - 5; i += 1) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function isPasswordError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: unknown; code?: unknown; message?: unknown };
  const name = typeof err.name === "string" ? err.name : "";
  const message = typeof err.message === "string" ? err.message : "";
  return (
    name === "PasswordException" ||
    /password/i.test(message) ||
    err.code === 1 ||
    err.code === 2
  );
}

function extractLinesFromTextItems(items: TextItemLike[]): string {
  const lines: string[] = [];
  let currentLine = "";
  let lastY: number | null = null;

  for (const item of items) {
    const str = typeof item.str === "string" ? item.str : "";
    const y = Array.isArray(item.transform) && typeof item.transform[5] === "number"
      ? item.transform[5]
      : null;

    const jumpedLine = lastY !== null && y !== null && Math.abs(y - lastY) > 3;
    if (jumpedLine && currentLine.trim().length > 0) {
      lines.push(currentLine.trim());
      currentLine = "";
    }

    if (str.length > 0) {
      if (currentLine.length > 0 && !currentLine.endsWith(" ") && !str.startsWith(" ")) {
        currentLine += " ";
      }
      currentLine += str;
    }

    if (item.hasEOL && currentLine.trim().length > 0) {
      lines.push(currentLine.trim());
      currentLine = "";
      lastY = null;
      continue;
    }

    if (y !== null) lastY = y;
  }

  if (currentLine.trim().length > 0) {
    lines.push(currentLine.trim());
  }

  return lines.join("\n");
}

function isLikelyScanned(pages: PdfPageText[], totalPages: number): boolean {
  const combined = pages.map((page) => page.text).join(" ").replace(/\s+/g, " ").trim();
  if (combined.length < MIN_MEANINGFUL_TEXT_CHARS) return true;
  const meaningfulPages = Math.max(1, Math.min(totalPages, MAX_SCANNED_PAGES));
  const avgChars = combined.length / meaningfulPages;
  return avgChars < MIN_AVG_CHARS_PER_PAGE;
}

type PdfDocumentLike = {
  numPages: number;
  getPage: (pageNum: number) => Promise<{
    getTextContent: () => Promise<{ items: unknown[] }>;
    getViewport: (params: { scale: number }) => { width: number; height: number };
    render: (params: {
      canvasContext: CanvasRenderingContext2D;
      viewport: { width: number; height: number };
    }) => { promise: Promise<void> };
  }>;
  destroy?: () => Promise<void>;
};

async function renderPagesToImages(
  pdfDoc: PdfDocumentLike,
  maxPages: number,
): Promise<Array<{ page: number; mimeType: "image/jpeg"; data: string }>> {
  const images: Array<{ page: number; mimeType: "image/jpeg"; data: string }> = [];
  const count = Math.min(pdfDoc.numPages, maxPages);

  for (let pageNumber = 1; pageNumber <= count; pageNumber += 1) {
    try {
      const page = await pdfDoc.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetScale = baseViewport.width > 0
        ? Math.min(1.6, 1300 / baseViewport.width)
        : 1.4;
      const viewport = page.getViewport({ scale: Math.max(0.8, targetScale) });

      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) continue;

      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: context, viewport }).promise;
      const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
      const base64 = dataUrl.split(",")[1];
      if (base64 && base64.length > 64) {
        images.push({
          page: pageNumber,
          mimeType: "image/jpeg",
          data: base64,
        });
      }
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // Skip individual page render errors and continue remaining pages
    }
  }

  return images;
}

async function callGeminiExtract(payload: Record<string, unknown>): Promise<{
  pages: PdfPageText[];
  rawText: string;
  cleanedText: string;
  removedLines: number;
  extractionMethod: "gemini-vision" | "gemini-document";
}> {
  const response = await fetch("/api/extract-pdf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    pages?: PdfPageText[];
    rawText?: string;
    cleanedText?: string;
    removedLines?: number;
    extractionMethod?: "gemini-vision" | "gemini-document";
  };

  if (!response.ok) {
    throw new Error(data.error || "Could not read this scanned PDF with Gemini right now.");
  }

  if (!data.pages || data.pages.length === 0 || !data.rawText) {
    throw new Error("No readable text could be found in this PDF.");
  }

  return {
    pages: data.pages,
    rawText: data.rawText,
    cleanedText: data.cleanedText ?? data.rawText,
    removedLines: data.removedLines ?? 0,
    extractionMethod: data.extractionMethod ?? "gemini-vision",
  };
}

async function openPdfWithPdfJs(bytes: Uint8Array): Promise<PdfDocumentLike> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  try {
    const workerSource = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = workerSource.default;
  } catch {
    // Allow fallback when worker URL cannot be resolved
  }

  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    stopAtErrors: false,
    isEvalSupported: false,
    verbosity: 0,
    useSystemFonts: true,
  });

  return (await loadingTask.promise) as unknown as PdfDocumentLike;
}

export async function extractPdfFile(
  file: File,
  onProgress?: (status: string) => void,
): Promise<PdfExtractionResult> {
  const isPdfExtension = file.name.toLowerCase().endsWith(".pdf");
  const isPdfMime =
    file.type === "application/pdf" ||
    file.type === "application/x-pdf" ||
    file.type === "" ||
    file.type === "application/octet-stream";

  if (!isPdfExtension && !isPdfMime) {
    throw new Error("Please choose a .pdf file.");
  }

  if (file.size === 0) {
    throw new Error("This PDF file is empty. Please choose another file.");
  }

  if (file.size > MAX_PDF_BYTES) {
    throw new Error("This PDF is larger than 25 MB. Please upload a smaller file.");
  }

  onProgress?.("Reading PDF…");
  const arrayBuffer = await file.arrayBuffer();
  const masterBytes = new Uint8Array(arrayBuffer);

  if (!hasPdfSignature(masterBytes) && !isPdfExtension) {
    throw new Error("This file appears to be corrupted or isn't a valid PDF.");
  }

  let pdfDoc: PdfDocumentLike | null = null;
  let pdfJsError: unknown = null;

  try {
    pdfDoc = await openPdfWithPdfJs(masterBytes);
  } catch (error) {
    if (isPasswordError(error)) {
      throw new Error("This PDF is password-protected. Please unlock it first and try again.");
    }
    pdfJsError = error;
  }

  // Fallback path 1: PDF.js failed to parse a quirky/non-standard PDF that still has a %PDF- header.
  if (!pdfDoc) {
    if (!hasPdfSignature(masterBytes)) {
      throw new Error("This PDF appears to be corrupted and could not be opened.");
    }
    if (masterBytes.byteLength > MAX_INLINE_PDF_BASE64_BYTES) {
      throw new Error(
        "This PDF could not be parsed locally and is too large for scanned OCR fallback (over 11 MB).",
      );
    }
    onProgress?.("Reading PDF with smart scanner…");
    try {
      const result = await callGeminiExtract({
        fileName: file.name,
        mimeType: "application/pdf",
        pdfBase64: uint8ToBase64(masterBytes),
      });
      return {
        documentId: computeDocumentId(file.name, result.rawText),
        fileName: file.name,
        pageCount: result.pages.length,
        pages: result.pages,
        rawText: result.rawText,
        cleanedText: result.cleanedText,
        removedLines: result.removedLines,
        extractionMethod: result.extractionMethod,
      };
    } catch (fallbackError) {
      const fallbackMessage =
        fallbackError instanceof Error ? fallbackError.message : "Could not read this PDF.";
      if (pdfJsError && /GEMINI_API_KEY|not configured/i.test(fallbackMessage)) {
        throw new Error(fallbackMessage);
      }
      throw new Error(fallbackMessage);
    }
  }

  try {
    const pageCount = pdfDoc.numPages;
    const pages: PdfPageText[] = [];

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdfDoc.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = extractLinesFromTextItems(content.items as TextItemLike[]).trim();
      if (pageText.length > 0) {
        pages.push({ page: pageNumber, text: pageText });
      }
    }

    // Fallback path 2: Scanned / image-only / very short text PDF -> render pages and run Gemini OCR!
    if (isLikelyScanned(pages, pageCount)) {
      onProgress?.("Scanned PDF detected — reading pages with Gemini…");
      const images = await renderPagesToImages(pdfDoc, MAX_SCANNED_PAGES);
      const warning =
        pageCount > MAX_SCANNED_PAGES
          ? `Only the first ${MAX_SCANNED_PAGES} of ${pageCount} scanned pages were read.`
          : undefined;

      if (images.length > 0) {
        const result = await callGeminiExtract({
          fileName: file.name,
          images,
        });
        return {
          documentId: computeDocumentId(file.name, result.rawText),
          fileName: file.name,
          pageCount,
          pages: result.pages,
          rawText: result.rawText,
          cleanedText: result.cleanedText,
          removedLines: result.removedLines,
          extractionMethod: result.extractionMethod,
          ...(warning ? { warning } : {}),
        };
      }

      if (masterBytes.byteLength <= MAX_INLINE_PDF_BASE64_BYTES) {
        const result = await callGeminiExtract({
          fileName: file.name,
          mimeType: "application/pdf",
          pdfBase64: uint8ToBase64(masterBytes),
        });
        return {
          documentId: computeDocumentId(file.name, result.rawText),
          fileName: file.name,
          pageCount,
          pages: result.pages,
          rawText: result.rawText,
          cleanedText: result.cleanedText,
          removedLines: result.removedLines,
          extractionMethod: result.extractionMethod,
          ...(warning ? { warning } : {}),
        };
      }

      throw new Error(
        "This PDF looks scanned and has no selectable text. Try a smaller PDF (under 11 MB) so Gemini can read the page images.",
      );
    }

    const rawText = pages.map((page) => page.text).join("\n\n").trim();
    const cleanup = cleanStudyText(rawText);

    return {
      documentId: computeDocumentId(file.name, rawText),
      fileName: file.name,
      pageCount,
      pages,
      rawText,
      cleanedText: cleanup.cleanedText,
      removedLines: cleanup.removedLines,
      extractionMethod: "pdfjs",
    };
  } finally {
    await pdfDoc.destroy?.().catch(() => {});
  }
}
