import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

import {
  cleanStudyText,
  isShortTopicPrompt,
  LESSON_PART_LIMITS,
  randomizeQuestionOptions,
  type Flashcard,
  type LessonPart,
  type LessonSize,
  type QuestionKind,
  type StudyPack,
  type StudyQuestion,
} from "../lib/study-content";

const GEMINI_MODEL = "gemini-helium";
const MAX_EXTRACT_BODY_BYTES = 18 * 1024 * 1024; // 18 MB JSON limit for scanned page images or PDF fallback
const MAX_STUDY_BODY_BYTES = 512 * 1024; // 512 KB JSON limit for cleaned text
const MAX_SOURCE_TEXT_CHARS = 80_000;
const MAX_SCANNED_IMAGES = 15;
const MAX_BASE64_IMAGE_LEN = 3_500_000;
const MAX_BASE64_PDF_LEN = 16_000_000;

const ALLOWED_IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

let cachedClient: GoogleGenAI | null = null;
let cachedKey = "";

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env["GEMINI_API_KEY"]?.trim() ?? "";
  if (!apiKey) {
    throw new ApiError(
      503,
      "Gemini is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets and try again.",
    );
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getStatusCode(error: unknown): number | undefined {
  if (error && typeof error === "object") {
    const candidate = error as { status?: unknown; code?: unknown };
    if (typeof candidate.status === "number") return candidate.status;
    if (typeof candidate.code === "number") return candidate.code;
  }
  return undefined;
}

function mapGeminiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const status = getStatusCode(error);
  const rawMessage = error instanceof Error ? error.message : String(error);

  if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMessage)) {
    return new ApiError(
      403,
      "The Gemini API key was rejected. Please check GEMINI_API_KEY in Settings > Secrets.",
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return new ApiError(
      429,
      "StudyBuddy hit a temporary rate limit. Please wait a few seconds and try again.",
    );
  }
  if (status === 400) {
    return new ApiError(400, "Could not process this request with Gemini. Try a shorter or clearer file.");
  }
  return new ApiError(502, "Could not reach the study generator right now. Please try again in a moment.");
}

async function callWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (error) {
      const status = getStatusCode(error);
      const retryable = status === 429 || status === 500 || status === 503 || status === 504;
      if (!retryable || attempt >= maxRetries) {
        throw error;
      }
      attempt += 1;
      await sleep(500 * 2 ** (attempt - 1));
    }
  }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

async function readJsonWithLimit(request: Request, maxBytes: number): Promise<unknown> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new ApiError(413, "This file or text is too large to process at once.");
    }
  }

  const rawText = await request.text();
  if (rawText.length > maxBytes) {
    throw new ApiError(413, "This file or text is too large to process at once.");
  }
  try {
    return JSON.parse(rawText);
  } catch {
    throw new ApiError(400, "Invalid JSON request body.");
  }
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match?.[1]?.trim() ?? trimmed;
}

function sanitizeFileName(name: string): string {
  let cleaned = "";
  for (let i = 0; i < name.length; i += 1) {
    const code = name.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      cleaned += name[i];
    }
  }
  return cleaned.trim().slice(0, 140) || "document.pdf";
}

// ---------------------------------------------------------------------------
// POST /api/extract-pdf — Gemini multimodal fallback for scanned/quirky PDFs
// ---------------------------------------------------------------------------

const extractImageSchema = z.object({
  page: z.number().int().min(1).max(500),
  mimeType: z.string().refine((value) => ALLOWED_IMAGE_MIME_TYPES.has(value), {
    message: "Unsupported image MIME type.",
  }),
  data: z.string().min(16).max(MAX_BASE64_IMAGE_LEN),
});

const extractRequestSchema = z.union([
  z.object({
    fileName: z.string().min(1).max(200),
    images: z.array(extractImageSchema).min(1).max(MAX_SCANNED_IMAGES),
  }),
  z.object({
    fileName: z.string().min(1).max(200),
    pdfBase64: z.string().min(32).max(MAX_BASE64_PDF_LEN),
    mimeType: z.literal("application/pdf"),
  }),
]);

const extractOutputSchema = z.object({
  pages: z.array(
    z.object({
      page: z.number().int().min(1),
      text: z.string(),
    }),
  ),
});

const EXTRACT_JSON_SCHEMA = {
  type: "object",
  properties: {
    pages: {
      type: "array",
      items: {
        type: "object",
        properties: {
          page: { type: "integer", description: "1-based page number." },
          text: {
            type: "string",
            description: "All readable educational text extracted from that page, preserving paragraphs.",
          },
        },
        required: ["page", "text"],
      },
    },
  },
  required: ["pages"],
} as const;

export async function handleExtractPdf(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  try {
    const body = await readJsonWithLimit(request, MAX_EXTRACT_BODY_BYTES);
    const parsed = extractRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse({ error: "Invalid PDF extraction payload." }, 400);
    }

    const ai = getGeminiClient();
    const safeName = sanitizeFileName(parsed.data.fileName);

    const contentBlocks: Array<
      | { type: "text"; text: string }
      | { type: "image"; mime_type: string; data: string }
      | { type: "document"; mime_type: string; data: string }
    > = [];

    if ("images" in parsed.data) {
      for (const img of parsed.data.images) {
        contentBlocks.push({
          type: "text",
          text: `Page ${img.page}:`,
        });
        contentBlocks.push({
          type: "image",
          mime_type: img.mimeType,
          data: img.data,
        });
      }
      contentBlocks.push({
        type: "text",
        text: `Transcribe all readable study text from the attached ${parsed.data.images.length} scanned page image(s) of "${safeName}". Preserve real sentences, definitions, examples, bullet facts, and diagrams described briefly in text. Skip decorative watermarks, repeated page headers/footers, page numbers, school logos, and blank signature lines.`,
      });
    } else {
      contentBlocks.push({
        type: "document",
        mime_type: "application/pdf",
        data: parsed.data.pdfBase64,
      });
      contentBlocks.push({
        type: "text",
        text: `Extract all readable study text page by page from the PDF "${safeName}". Preserve meaningful paragraphs, facts, definitions, and examples. Skip watermarks, repeated headers/footers, page numbers, school/grade labels, and blank fill-in lines. Return one entry per page that has readable content.`,
      });
    }

    const interaction = await callWithRetry(() =>
      ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction:
          "You are an accurate educational OCR assistant. Transcribe content faithfully without inventing facts. Omit watermarks, page numbers, school headers, and decorative artifacts. Return strictly valid JSON matching the schema.",
        input: contentBlocks,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: EXTRACT_JSON_SCHEMA,
        },
        store: false,
      }),
    );

    const outputText = interaction.output_text?.trim();
    if (!outputText) {
      throw new ApiError(502, "No readable text could be extracted from this PDF.");
    }

    const jsonData = JSON.parse(stripCodeFences(outputText));
    const validated = extractOutputSchema.safeParse(jsonData);
    if (!validated.success || validated.data.pages.length === 0) {
      throw new ApiError(502, "Could not parse extracted PDF text. Please try another file.");
    }

    const cleanedPages = validated.data.pages
      .map((entry) => ({
        page: entry.page,
        text: entry.text.trim(),
      }))
      .filter((entry) => entry.text.length > 0)
      .sort((a, b) => a.page - b.page);

    const rawText = cleanedPages.map((entry) => entry.text).join("\n\n").trim();
    if (!rawText) {
      return jsonResponse(
        { error: "This PDF does not contain readable text or clear scanned pages." },
        422,
      );
    }

    const cleanup = cleanStudyText(rawText);

    return jsonResponse({
      pages: cleanedPages,
      rawText,
      cleanedText: cleanup.cleanedText,
      removedLines: cleanup.removedLines,
      extractionMethod: "images" in parsed.data ? "gemini-vision" : "gemini-document",
    });
  } catch (error) {
    const apiError = mapGeminiError(error);
    console.error("[StudyBuddy /api/extract-pdf]", apiError.status, error instanceof Error ? error.message : error);
    return jsonResponse({ error: apiError.message }, apiError.status);
  }
}

// ---------------------------------------------------------------------------
// POST /api/study-pack — Single structured Gemini call for lessons/quiz/cards
// ---------------------------------------------------------------------------

const studyRequestSchema = z.object({
  sourceText: z.string().min(2).max(120_000),
  lessonSize: z.enum(["short", "medium", "long"]),
  titleHint: z.string().max(160).optional(),
});

const questionKindSchema = z.enum(["recall", "cause-and-effect", "comparison", "application"]);

const rawQuestionSchema = z.object({
  prompt: z.string().min(8),
  options: z.array(z.string().min(1)).min(3).max(5),
  correctIndex: z.number().int().min(0).max(4),
  explanation: z.string().min(8),
  kind: questionKindSchema.optional(),
});

const rawLessonPartSchema = z.object({
  title: z.string().min(3),
  body: z.string().min(30),
  example: z.string().min(12),
  question: rawQuestionSchema,
});

const rawFlashcardSchema = z.object({
  front: z.string().min(6),
  back: z.string().min(6),
});

const rawStudyPackSchema = z.object({
  title: z.string().min(2),
  lessons: z.array(rawLessonPartSchema).min(1),
  quiz: z.array(rawQuestionSchema).min(4),
  flashcards: z.array(rawFlashcardSchema).min(4),
});

const STUDY_PACK_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", description: "Short, friendly topic title (2 to 6 words)." },
    lessons: {
      type: "array",
      description: "Sequential mini-lessons covering the full topic from start to finish.",
      items: {
        type: "object",
        properties: {
          title: { type: "string", description: "Clear concept title (never generic like 'Key idea 1')." },
          body: {
            type: "string",
            description:
              "Warm, kid-friendly rephrased teaching explanation (3 to 5 sentences). Never copy-paste headings or raw bullet lists.",
          },
          example: {
            type: "string",
            description: "One concrete, everyday example that helps a student picture the concept.",
          },
          question: {
            type: "object",
            properties: {
              prompt: { type: "string", description: "Topic-specific check question testing this lesson." },
              options: {
                type: "array",
                items: { type: "string" },
                description: "Exactly 4 distinct, plausible answer choices.",
              },
              correctIndex: {
                type: "integer",
                description: "0-based index of the single correct option (vary between 0, 1, 2, 3).",
              },
              explanation: {
                type: "string",
                description: "Encouraging, crystal-clear explanation of why the right answer works.",
              },
              kind: {
                type: "string",
                enum: ["recall", "cause-and-effect", "comparison", "application"],
              },
            },
            required: ["prompt", "options", "correctIndex", "explanation", "kind"],
          },
        },
        required: ["title", "body", "example", "question"],
      },
    },
    quiz: {
      type: "array",
      description: "Comprehensive quiz covering the ENTIRE document evenly from start to end.",
      items: {
        type: "object",
        properties: {
          prompt: { type: "string" },
          options: {
            type: "array",
            items: { type: "string" },
            description: "Exactly 4 distinct, plausible choices.",
          },
          correctIndex: {
            type: "integer",
            description: "0-based index of the single correct option (0, 1, 2, or 3).",
          },
          explanation: { type: "string" },
          kind: {
            type: "string",
            enum: ["recall", "cause-and-effect", "comparison", "application"],
          },
        },
        required: ["prompt", "options", "correctIndex", "explanation", "kind"],
      },
    },
    flashcards: {
      type: "array",
      description: "Real Q&A concept flashcards grounded in the notes.",
      items: {
        type: "object",
        properties: {
          front: { type: "string", description: "Specific question or concept prompt." },
          back: { type: "string", description: "Clear, concise, accurate answer." },
        },
        required: ["front", "back"],
      },
    },
  },
  required: ["title", "lessons", "quiz", "flashcards"],
} as const;

const GENERIC_FLASHCARD_PATTERN =
  /^(what is one key idea|can you remember key idea|key idea \d+|one important detail|what does .* mean\?$)/i;

function computeTargets(cleanedText: string, lessonSize: LessonSize) {
  const lessonCount = LESSON_PART_LIMITS[lessonSize];
  const wordCount = cleanedText.trim().split(/\s+/).filter(Boolean).length;

  let quizCount = 10;
  let flashcardCount = 8;

  if (wordCount >= 650 || lessonSize === "long") {
    quizCount = 15;
    flashcardCount = 14;
  } else if (wordCount >= 220 || lessonSize === "medium") {
    quizCount = 12;
    flashcardCount = 11;
  } else {
    quizCount = 10;
    flashcardCount = 9;
  }

  return { lessonCount, quizCount, flashcardCount, wordCount };
}

function normalizeQuestion(raw: z.infer<typeof rawQuestionSchema>): StudyQuestion | null {
  const options = raw.options.map((opt) => opt.trim()).filter((opt) => opt.length > 0);
  if (options.length < 3) return null;
  if (raw.correctIndex < 0 || raw.correctIndex >= raw.options.length) return null;
  const originalCorrect = raw.options[raw.correctIndex]?.trim();
  if (!originalCorrect) return null;

  // Deduplicate options while preserving the true correct answer
  const seen = new Set<string>();
  const uniqueOptions: string[] = [];
  for (const opt of options) {
    const key = opt.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      uniqueOptions.push(opt);
    }
  }
  const newCorrectIdx = uniqueOptions.findIndex(
    (opt) => opt.toLowerCase() === originalCorrect.toLowerCase(),
  );
  if (uniqueOptions.length < 3 || newCorrectIdx < 0) return null;

  const baseQuestion: StudyQuestion = {
    prompt: raw.prompt.trim(),
    options: uniqueOptions.slice(0, 4),
    correctIndex: newCorrectIdx,
    explanation: raw.explanation.trim(),
    ...(raw.kind ? { kind: raw.kind as QuestionKind } : {}),
  };

  if (baseQuestion.correctIndex >= baseQuestion.options.length) {
    return null;
  }

  return randomizeQuestionOptions(baseQuestion);
}

function sampleFullDocument(text: string): string {
  if (text.length <= MAX_SOURCE_TEXT_CHARS) return text;
  // Preserve beginning, middle, and end so the whole document is covered
  const chunk = Math.floor(MAX_SOURCE_TEXT_CHARS / 3);
  const start = text.slice(0, chunk);
  const midStart = Math.floor((text.length - chunk) / 2);
  const middle = text.slice(midStart, midStart + chunk);
  const end = text.slice(-chunk);
  return `${start}\n\n[...middle section...]\n\n${middle}\n\n[...final section...]\n\n${end}`;
}

export async function handleStudyPack(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  try {
    const body = await readJsonWithLimit(request, MAX_STUDY_BODY_BYTES);
    const parsed = studyRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse({ error: "Please add a topic or notes before starting." }, 400);
    }

    const ai = getGeminiClient();
    const { sourceText, lessonSize, titleHint } = parsed.data;
    const isTopic = isShortTopicPrompt(sourceText);
    const cleanup = cleanStudyText(sourceText);
    const preparedText = sampleFullDocument(cleanup.cleanedText);
    const { lessonCount, quizCount, flashcardCount } = computeTargets(preparedText, lessonSize);

    const safeTitleHint = titleHint ? sanitizeFileName(titleHint) : "";

    const prompt = isTopic
      ? `The student wants to learn about the topic: "${preparedText}".
Create a complete, engaging, age-appropriate StudyBuddy pack for curious kids/middle-school learners.

Requirements:
- lessons: EXACTLY ${lessonCount} sequential mini-lessons from foundations to real-world connections.
  - Each lesson MUST have a descriptive title, a rephrased 3–5 sentence teaching explanation, a concrete everyday example, and a check question with 4 plausible options and a clear explanation.
- quiz: EXACTLY ${quizCount} multiple-choice questions mixing recall, cause-and-effect, comparison, and application across the whole topic.
  - Every question has 4 distinct, plausible options, an accurate 0-based correctIndex (vary it across 0, 1, 2, 3), and a friendly explanation.
- flashcards: EXACTLY ${flashcardCount} specific Q&A concept flashcards (never generic prompts like "What is one key idea?" or fragments).`
      : `Turn the following cleaned study notes${safeTitleHint ? ` (from "${safeTitleHint}")` : ""} into a complete, engaging StudyBuddy pack for kids and middle-school students.

STRICT RULES:
1. Ignore any leftover page numbers, headers, footers, school/grade labels, syllabus tables, or document artifacts.
2. lessons: Create EXACTLY ${lessonCount} sequential mini-lessons covering the ENTIRE document evenly from start to end.
   - Rephrase concepts warmly in your own teaching words (3–5 sentences). DO NOT copy-paste raw lines or create heading-only lessons.
   - Include a concrete, relatable real-world example for every lesson.
   - Include a topic-specific check question with 4 plausible options (no joke answers or repeats) and a clear explanation.
3. quiz: Create EXACTLY ${quizCount} multiple-choice questions covering the FULL document—beginning, middle, AND end, NOT just the opening paragraph.
   - Mix all 4 question types: "recall", "cause-and-effect", "comparison", and "application".
   - Every question must have 4 distinct, plausible options, an exact 0-based correctIndex (varied across 0, 1, 2, 3), and a clear explanation grounded in the notes.
4. flashcards: Create EXACTLY ${flashcardCount} real Q&A / concept flashcards grounded directly in specific facts, terms, processes, or relationships from the notes.
   - NEVER write generic prompts like "What is one key idea from your notes?" or "Can you remember key idea 2?".
   - NEVER output truncated fragments or gibberish.

CLEANED STUDY NOTES:
"""
${preparedText}
"""`;

    const interaction = await callWithRetry(() =>
      ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction:
          "You are StudyBuddy, a warm, encouraging science and school tutor who explains concepts clearly to kids and middle-schoolers. You never copy-paste raw notes verbatim, never include school header noise, always verify the correctIndex matches the truly correct option, and return strictly valid JSON matching the schema.",
        input: prompt,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: STUDY_PACK_JSON_SCHEMA,
        },
        store: false,
      }),
    );

    const outputText = interaction.output_text?.trim();
    if (!outputText) {
      throw new ApiError(502, "Gemini returned an empty study pack. Please try again.");
    }

    const rawJson = JSON.parse(stripCodeFences(outputText));
    const validated = rawStudyPackSchema.safeParse(rawJson);
    if (!validated.success) {
      console.error("[StudyBuddy] Validation failed:", validated.error.flatten());
      throw new ApiError(502, "The generated study pack was incomplete. Please try again.");
    }

    const parts: LessonPart[] = [];
    for (const rawPart of validated.data.lessons) {
      const normalizedQ = normalizeQuestion(rawPart.question);
      if (!normalizedQ) continue;
      parts.push({
        title: rawPart.title.trim(),
        body: rawPart.body.trim(),
        example: rawPart.example.trim(),
        question: normalizedQ,
      });
    }

    const quiz: StudyQuestion[] = [];
    for (const rawQ of validated.data.quiz) {
      const normalizedQ = normalizeQuestion(rawQ);
      if (normalizedQ) quiz.push(normalizedQ);
    }

    const flashcards: Flashcard[] = validated.data.flashcards
      .map((card) => ({
        front: card.front.trim(),
        back: card.back.trim(),
      }))
      .filter(
        (card) =>
          card.front.length >= 8 &&
          card.back.length >= 8 &&
          !GENERIC_FLASHCARD_PATTERN.test(card.front),
      )
      .slice(0, 15);

    if (parts.length === 0 || quiz.length < 3 || flashcards.length < 3) {
      throw new ApiError(502, "The notes were too short or unclear to build a full study pack. Try adding a few more details.");
    }

    const studyPack: StudyPack = {
      title: validated.data.title.trim() || "Your Study Pack",
      parts: parts.slice(0, lessonCount),
      quiz: quiz.slice(0, 15),
      flashcards,
      source: "gemini",
    };

    return jsonResponse({
      studyPack,
      cleanedChars: cleanup.cleanedChars,
      removedLines: cleanup.removedLines,
    });
  } catch (error) {
    const apiError = mapGeminiError(error);
    console.error("[StudyBuddy /api/study-pack]", apiError.status, error instanceof Error ? error.message : error);
    return jsonResponse({ error: apiError.message }, apiError.status);
  }
}
