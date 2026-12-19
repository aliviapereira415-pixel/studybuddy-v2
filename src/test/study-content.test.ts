import { describe, expect, it } from "vitest";

import {
  cleanStudyText,
  computeDocumentId,
  createStudyPack,
  FOCUS_MODES,
  loadDocumentHighlights,
  randomizeQuestionOptions,
  saveDocumentHighlights,
  VOLCANO_STARTER_NOTES,
  type PdfHighlight,
} from "@/lib/study-content";

describe("StudyBuddy study content", () => {
  it("offers a 15-minute focus and 3-minute break mode", () => {
    const mode = FOCUS_MODES.find((item) => item.id === "quick");

    expect(mode?.focusSeconds).toBe(15 * 60);
    expect(mode?.breakSeconds).toBe(3 * 60);
  });

  it("offers a 25-minute focus and 5-minute break mode", () => {
    const mode = FOCUS_MODES.find((item) => item.id === "classic");

    expect(mode?.focusSeconds).toBe(25 * 60);
    expect(mode?.breakSeconds).toBe(5 * 60);
  });

  it("makes the selected lesson size shorter or longer for starter notes", () => {
    const shortLesson = createStudyPack(VOLCANO_STARTER_NOTES, "short");
    const mediumLesson = createStudyPack(VOLCANO_STARTER_NOTES, "medium");
    const longLesson = createStudyPack(VOLCANO_STARTER_NOTES, "long");

    expect(shortLesson.parts).toHaveLength(2);
    expect(mediumLesson.parts).toHaveLength(4);
    expect(longLesson.parts).toHaveLength(6);
    expect(mediumLesson.quiz.length).toBeGreaterThanOrEqual(10);
    expect(mediumLesson.flashcards.length).toBeGreaterThanOrEqual(8);
  });

  it("varies correctIndex across starter quiz questions instead of hardcoding 0", () => {
    const pack = createStudyPack(VOLCANO_STARTER_NOTES, "medium");
    const uniqueCorrectIndices = new Set(pack.quiz.map((q) => q.correctIndex));

    expect(uniqueCorrectIndices.size).toBeGreaterThanOrEqual(3);
  });

  it("cleans headers, footers, page numbers, grade labels, watermarks, and syllabus tables", () => {
    const noisy = [
      "Springfield Public School",
      "Grade : IX",
      "ST.",
      "Subject : Science",
      "Page 1 of 4",
      "Sr. No | Unit | Marks | Weightage",
      "Chapter 1 ........ 10",
      "CONFIDENTIAL",
      "SUMMARY",
      "Photosynthesis converts sunlight into chemical energy inside plant chloroplasts.",
      "Running Header Text",
      "Chlorophyll is the green pigment that absorbs light energy for food making.",
      "Running Header Text",
      "Running Header Text",
      "- 2 -",
      "sd",
      "Stomata allow carbon dioxide to enter the leaf and oxygen to exit.",
    ].join("\n");

    const result = cleanStudyText(noisy);

    expect(result.cleanedText).toContain("Photosynthesis converts sunlight");
    expect(result.cleanedText).toContain("Chlorophyll is the green pigment");
    expect(result.cleanedText).toContain("Stomata allow carbon dioxide");
    expect(result.cleanedText).not.toContain("Grade : IX");
    expect(result.cleanedText).not.toContain("Page 1 of 4");
    expect(result.cleanedText).not.toContain("Springfield Public School");
    expect(result.cleanedText).not.toContain("CONFIDENTIAL");
    expect(result.cleanedText).not.toContain("Running Header Text");
    expect(result.cleanedText).not.toContain("........");
    expect(result.cleanedText).not.toMatch(/^sd$/m);
    expect(result.removedLines).toBeGreaterThanOrEqual(8);
  });

  it("preserves the correct answer text after shuffling options", () => {
    const original = {
      prompt: "What drives magma upward?",
      options: ["Gas pressure", "Rain", "Wind", "Snow"],
      correctIndex: 0,
      explanation: "Gas pressure pushes magma up.",
    };

    const shuffled = randomizeQuestionOptions(original, () => 0.1);

    expect(shuffled.options[shuffled.correctIndex]).toBe("Gas pressure");
    expect(shuffled.options).toHaveLength(4);
  });

  it("persists multiple highlights per document ID without overwriting earlier ones", () => {
    const docId = computeDocumentId("chapter1.pdf", "Alpha beta gamma delta epsilon.");
    const h1: PdfHighlight = {
      id: "h1",
      page: 1,
      text: "Alpha beta",
      color: "yellow",
      createdAt: 1,
    };
    const h2: PdfHighlight = {
      id: "h2",
      page: 1,
      text: "gamma delta",
      color: "green",
      createdAt: 2,
    };

    saveDocumentHighlights(docId, [h1, h2]);
    const loaded = loadDocumentHighlights(docId);

    expect(loaded).toHaveLength(2);
    expect(loaded.map((item) => item.id)).toEqual(["h1", "h2"]);

    saveDocumentHighlights(docId, []);
    expect(loadDocumentHighlights(docId)).toEqual([]);
  });

  it("rejects custom notes in synchronous createStudyPack so Gemini endpoint is required", () => {
    expect(() =>
      createStudyPack("Plants make food using sunlight, water, and carbon dioxide.", "short"),
    ).toThrow(/\/api\/study-pack/);
  });
});