import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircle,
  BookOpen,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Flame,
  Highlighter,
  Layers,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Timer,
  Upload,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { PdfHighlighterPanel } from "@/components/PdfHighlighterPanel";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { extractPdfFile } from "@/lib/pdf-extractor";
import {
  cleanStudyText,
  computeDocumentId,
  createStarterVolcanoPack,
  FOCUS_MODE_DEFAULT,
  FOCUS_MODES,
  loadDocumentHighlights,
  saveDocumentHighlights,
  summarizeHighlights,
  VOLCANO_STARTER_NOTES,
  type FocusMode,
  type LessonSize,
  type PdfHighlight,
  type PdfPageText,
  type QuestionKind,
  type StudyPack,
  type StudyQuestion,
} from "@/lib/study-content";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "StudyBuddy | Fun, simple study sessions for kids" },
      {
        name: "description",
        content:
          "Learn with short lessons, quick quizzes, flashcards, a focus timer, and PDF highlights.",
      },
      { property: "og:title", content: "StudyBuddy | Fun, simple study sessions for kids" },
      {
        property: "og:description",
        content: "A cheerful study desk for lessons, quizzes, flashcards, focus time, and notes.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: StudyBuddy,
});

type UploadNotice = { kind: "success" | "warning" | "error"; message: string } | null;

type CardStatus = "got-it" | "learning";

const LESSON_SIZES: { id: LessonSize; label: string }[] = [
  { id: "short", label: "Short" },
  { id: "medium", label: "Medium" },
  { id: "long", label: "Long" },
];

const TABS = [
  { value: "class", label: "Interactive class", icon: BookOpen },
  { value: "quiz", label: "Quiz", icon: CircleHelp },
  { value: "flashcards", label: "Flashcards", icon: Layers },
  { value: "timer", label: "Pomodoro timer", icon: Timer },
  { value: "highlighter", label: "PDF highlighter", icon: Highlighter },
];

const QUESTION_KIND_LABELS: Record<QuestionKind, string> = {
  recall: "Recall",
  "cause-and-effect": "Cause & Effect",
  comparison: "Comparison",
  application: "Application",
};

const OPTION_LETTERS = ["A", "B", "C", "D", "E"];

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function createHighlightId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `hl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function StudyBuddy() {
  const [sourceText, setSourceText] = useState(VOLCANO_STARTER_NOTES);
  const [lessonSize, setLessonSize] = useState<LessonSize>("medium");
  const [activeTab, setActiveTab] = useState("class");
  const [studyPack, setStudyPack] = useState<StudyPack>(() => createStarterVolcanoPack("medium"));
  const [generatingPack, setGeneratingPack] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [cleanupNotice, setCleanupNotice] = useState("");

  // Interactive class state (persisted per lesson part)
  const [lessonIndex, setLessonIndex] = useState(0);
  const [lessonAnswers, setLessonAnswers] = useState<Record<number, number>>({});
  const [lessonWrongAttempts, setLessonWrongAttempts] = useState<Record<number, number[]>>({});
  const [lessonFirstTryResults, setLessonFirstTryResults] = useState<Record<number, boolean>>({});
  const [lessonFinished, setLessonFinished] = useState(false);

  // Quiz state (persisted per question, strictly graded against correctIndex)
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [quizFinished, setQuizFinished] = useState(false);

  // Flashcards state
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [cardDone, setCardDone] = useState(false);
  const [cardStatuses, setCardStatuses] = useState<Record<number, CardStatus>>({});
  const [activeCardDeck, setActiveCardDeck] = useState<number[] | null>(null);

  // Pomodoro timer state
  const [timerModeId, setTimerModeId] = useState<FocusMode["id"]>(FOCUS_MODE_DEFAULT.id);
  const [timerPhase, setTimerPhase] = useState<"focus" | "break">("focus");
  const [timerRunning, setTimerRunning] = useState(false);
  const [secondsRemaining, setSecondsRemaining] = useState(FOCUS_MODE_DEFAULT.focusSeconds);

  // PDF & Highlighter state
  const [pdfFileName, setPdfFileName] = useState("");
  const [pdfPages, setPdfPages] = useState<PdfPageText[]>([]);
  const [pdfExtractionLabel, setPdfExtractionLabel] = useState("");
  const [uploadNotice, setUploadNotice] = useState<UploadNotice>(null);
  const [readingPdf, setReadingPdf] = useState(false);
  const [pdfProgress, setPdfProgress] = useState("Reading PDF…");
  const [sourceError, setSourceError] = useState("");
  const [documentId, setDocumentId] = useState(() =>
    computeDocumentId("volcano-sample", VOLCANO_STARTER_NOTES),
  );
  const [highlights, setHighlights] = useState<PdfHighlight[]>([]);
  const [highlightsLoadedFor, setHighlightsLoadedFor] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeMode = FOCUS_MODES.find((mode) => mode.id === timerModeId) ?? FOCUS_MODE_DEFAULT;
  const isStarterNotes = sourceText.trim() === VOLCANO_STARTER_NOTES.trim() && !pdfFileName;

  const highlighterPages: PdfPageText[] = useMemo(() => {
    if (pdfFileName && pdfPages.length > 0) {
      return pdfPages;
    }
    const cleaned = cleanStudyText(sourceText).cleanedText;
    return cleaned ? [{ page: 1, text: cleaned }] : [];
  }, [pdfFileName, pdfPages, sourceText]);

  const displayedHighlightText = useMemo(
    () => highlighterPages.map((p) => p.text).join("\n\n"),
    [highlighterPages],
  );
  const highlightSummary = useMemo(
    () => summarizeHighlights(displayedHighlightText),
    [displayedHighlightText],
  );

  const pdfHeading =
    pdfFileName || (isStarterNotes ? "Volcanoes · sample notes" : "Your study notes");

  // Compute current flashcard deck (all cards, or filtered "still learning" subset)
  const cardDeckIndices = useMemo(
    () => activeCardDeck ?? studyPack.flashcards.map((_, idx) => idx),
    [activeCardDeck, studyPack.flashcards],
  );
  const actualCardIndex = cardDeckIndices[cardIndex] ?? 0;
  const currentCard = studyPack.flashcards[actualCardIndex];

  const currentLesson = studyPack.parts[lessonIndex];
  const currentLessonSelected = lessonAnswers[lessonIndex];
  const currentLessonIsSolved =
    currentLesson !== undefined && currentLessonSelected === currentLesson.question.correctIndex;
  const currentLessonWrongs = lessonWrongAttempts[lessonIndex] ?? [];

  const currentQuestion = studyPack.quiz[quizIndex];
  const currentQuizSelected = quizAnswers[quizIndex];
  const hasAnsweredCurrentQuiz = currentQuizSelected !== undefined;

  // Dynamic, strictly verified scoring
  const quizScore = useMemo(
    () =>
      studyPack.quiz.reduce((total, question, idx) => {
        return total + (quizAnswers[idx] === question.correctIndex ? 1 : 0);
      }, 0),
    [studyPack.quiz, quizAnswers],
  );
  const quizAnsweredCount = Object.keys(quizAnswers).length;

  const lessonFirstTryScore = useMemo(
    () => Object.values(lessonFirstTryResults).filter(Boolean).length,
    [lessonFirstTryResults],
  );

  const cardsGotItCount = useMemo(
    () => Object.values(cardStatuses).filter((status) => status === "got-it").length,
    [cardStatuses],
  );
  const stillLearningIndices = useMemo(
    () =>
      studyPack.flashcards
        .map((_, idx) => idx)
        .filter((idx) => cardStatuses[idx] === "learning"),
    [cardStatuses, studyPack.flashcards],
  );

  // Load persisted highlights when documentId changes (client-only)
  useEffect(() => {
    const saved = loadDocumentHighlights(documentId);
    setHighlights(saved);
    setHighlightsLoadedFor(documentId);
  }, [documentId]);

  // Persist highlights array whenever modified for the active document
  useEffect(() => {
    if (highlightsLoadedFor !== documentId) return;
    saveDocumentHighlights(documentId, highlights);
  }, [documentId, highlights, highlightsLoadedFor]);

  // Pomodoro interval
  useEffect(() => {
    if (!timerRunning) return;

    const intervalId = window.setInterval(() => {
      setSecondsRemaining((remaining) => {
        if (remaining > 1) return remaining - 1;

        const nextPhase = timerPhase === "focus" ? "break" : "focus";
        setTimerPhase(nextPhase);
        return nextPhase === "focus" ? activeMode.focusSeconds : activeMode.breakSeconds;
      });
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [activeMode, timerPhase, timerRunning]);

  function resetProgressState() {
    setLessonIndex(0);
    setLessonAnswers({});
    setLessonWrongAttempts({});
    setLessonFirstTryResults({});
    setLessonFinished(false);
    setQuizIndex(0);
    setQuizAnswers({});
    setQuizFinished(false);
    setCardIndex(0);
    setCardFlipped(false);
    setCardDone(false);
    setCardStatuses({});
    setActiveCardDeck(null);
  }

  async function startStudying() {
    const trimmed = sourceText.trim();
    if (!trimmed) {
      setSourceError("Add a topic, paste class notes, or upload a PDF first.");
      return;
    }

    setSourceError("");
    setGenerationError("");
    setCleanupNotice("");

    // Keep the built-in Volcano sample instant for zero-friction first launch.
    if (trimmed === VOLCANO_STARTER_NOTES.trim() && !pdfFileName) {
      const pack = createStarterVolcanoPack(lessonSize);
      setStudyPack(pack);
      setDocumentId(computeDocumentId("volcano-sample", VOLCANO_STARTER_NOTES));
      resetProgressState();
      setActiveTab("class");
      return;
    }

    setGeneratingPack(true);
    try {
      const cleanup = cleanStudyText(trimmed);
      const response = await fetch("/api/study-pack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceText: trimmed,
          lessonSize,
          ...(pdfFileName ? { titleHint: pdfFileName.replace(/\.pdf$/i, "") } : {}),
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        studyPack?: StudyPack;
        removedLines?: number;
      };

      if (!response.ok || !data.studyPack) {
        throw new Error(
          data.error || "Could not create your study pack right now. Please try again.",
        );
      }

      setStudyPack(data.studyPack);
      const removed = data.removedLines ?? cleanup.removedLines;
      if (removed > 0) {
        setCleanupNotice(
          `Cleaned ${removed} noisy header, footer, or formatting ${removed === 1 ? "line" : "lines"} before generating.`,
        );
      }
      if (!pdfFileName) {
        setDocumentId(computeDocumentId("notes", cleanup.cleanedText));
      }
      resetProgressState();
      setActiveTab("class");
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Something went wrong while building your study pack.";
      setGenerationError(message);
    } finally {
      setGeneratingPack(false);
    }
  }

  function resetToSample() {
    setSourceText(VOLCANO_STARTER_NOTES);
    setPdfFileName("");
    setPdfPages([]);
    setPdfExtractionLabel("");
    setUploadNotice(null);
    setGenerationError("");
    setSourceError("");
    setCleanupNotice("");
    setDocumentId(computeDocumentId("volcano-sample", VOLCANO_STARTER_NOTES));
    setStudyPack(createStarterVolcanoPack(lessonSize));
    resetProgressState();
    setActiveTab("class");
  }

  function handleLessonAnswer(selectedIndex: number) {
    if (!currentLesson || currentLessonIsSolved) return;
    const isCorrect = selectedIndex === currentLesson.question.correctIndex;

    // Record first-try accuracy strictly against item.correctIndex
    setLessonFirstTryResults((prev) =>
      prev[lessonIndex] !== undefined ? prev : { ...prev, [lessonIndex]: isCorrect },
    );

    setLessonAnswers((prev) => ({ ...prev, [lessonIndex]: selectedIndex }));

    if (!isCorrect) {
      setLessonWrongAttempts((prev) => {
        const existing = prev[lessonIndex] ?? [];
        if (existing.includes(selectedIndex)) return prev;
        return { ...prev, [lessonIndex]: [...existing, selectedIndex] };
      });
    }
  }

  function advanceLesson() {
    if (!currentLessonIsSolved) return;
    if (lessonIndex + 1 >= studyPack.parts.length) {
      setLessonFinished(true);
      return;
    }
    setLessonIndex((idx) => idx + 1);
  }

  function handleQuizAnswer(selectedIndex: number) {
    if (!currentQuestion || quizAnswers[quizIndex] !== undefined) return;
    setQuizAnswers((prev) => ({ ...prev, [quizIndex]: selectedIndex }));
  }

  function advanceQuiz() {
    if (quizIndex + 1 >= studyPack.quiz.length) {
      setQuizFinished(true);
      return;
    }
    setQuizIndex((idx) => idx + 1);
  }

  function markCard(status: CardStatus) {
    setCardStatuses((prev) => ({ ...prev, [actualCardIndex]: status }));
    if (cardIndex + 1 >= cardDeckIndices.length) {
      setCardDone(true);
      return;
    }
    setCardIndex((idx) => idx + 1);
    setCardFlipped(false);
  }

  function restartAllCards() {
    setActiveCardDeck(null);
    setCardIndex(0);
    setCardFlipped(false);
    setCardDone(false);
    setCardStatuses({});
  }

  function practiceStillLearning() {
    if (stillLearningIndices.length === 0) {
      restartAllCards();
      return;
    }
    setActiveCardDeck(stillLearningIndices);
    setCardIndex(0);
    setCardFlipped(false);
    setCardDone(false);
  }

  function chooseTimerMode(mode: FocusMode) {
    setTimerModeId(mode.id);
    setTimerPhase("focus");
    setTimerRunning(false);
    setSecondsRemaining(mode.focusSeconds);
  }

  function resetTimer() {
    setTimerRunning(false);
    setTimerPhase("focus");
    setSecondsRemaining(activeMode.focusSeconds);
  }

  function handleAddHighlight(newHighlight: Omit<PdfHighlight, "id" | "createdAt">) {
    setHighlights((prev) => {
      // Avoid exact duplicate on same page + text + color
      const exists = prev.some(
        (item) =>
          item.page === newHighlight.page &&
          item.text.trim().toLowerCase() === newHighlight.text.trim().toLowerCase(),
      );
      if (exists) return prev;
      return [
        ...prev,
        {
          ...newHighlight,
          id: createHighlightId(),
          createdAt: Date.now(),
        },
      ];
    });
  }

  function handleDeleteHighlight(id: string) {
    setHighlights((prev) => prev.filter((item) => item.id !== id));
  }

  function handleClearHighlights() {
    setHighlights([]);
  }

  async function readPdf(file: File | undefined) {
    if (!file) return;
    setReadingPdf(true);
    setPdfProgress("Reading PDF…");
    setUploadNotice(null);
    setGenerationError("");
    setSourceError("");
    setCleanupNotice("");

    try {
      const result = await extractPdfFile(file, (status) => setPdfProgress(status));
      setPdfFileName(result.fileName);
      setPdfPages(result.pages);
      setSourceText(result.cleanedText);
      setDocumentId(result.documentId);
      setPdfExtractionLabel(
        result.extractionMethod === "pdfjs"
          ? `${result.pageCount} ${result.pageCount === 1 ? "page" : "pages"} · Text extracted`
          : `${result.pageCount} ${result.pageCount === 1 ? "page" : "pages"} · Scanned OCR`,
      );

      if (result.removedLines > 0) {
        setCleanupNotice(
          `Cleaned ${result.removedLines} header, footer, or page-number ${result.removedLines === 1 ? "line" : "lines"}.`,
        );
      }

      setUploadNotice({
        kind: result.warning ? "warning" : "success",
        message: result.warning
          ? `Ready: ${result.fileName} — ${result.warning}`
          : `Ready: ${result.fileName} (${result.pageCount} ${result.pageCount === 1 ? "page" : "pages"})`,
      });
      setActiveTab("highlighter");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not read this PDF right now.";
      setUploadNotice({ kind: "error", message });
    } finally {
      setReadingPdf(false);
      setPdfProgress("Reading PDF…");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function renderLessonOptions(question: StudyQuestion) {
    return (
      <div className="answer-grid">
        {question.options.map((option, index) => {
          const isCorrectChoice = currentLessonIsSolved && index === question.correctIndex;
          const isWrongChoice =
            currentLessonWrongs.includes(index) && index !== question.correctIndex;
          return (
            <Button
              key={`${lessonIndex}-${index}-${option}`}
              type="button"
              variant="outline"
              className="answer-button min-w-0 break-words whitespace-normal"
              data-correct={isCorrectChoice}
              data-wrong={isWrongChoice}
              disabled={currentLessonIsSolved || isWrongChoice}
              onClick={() => handleLessonAnswer(index)}
            >
              <span className="option-letter" aria-hidden="true">
                {OPTION_LETTERS[index] ?? index + 1}
              </span>
              <span className="min-w-0 flex-1 break-words whitespace-normal text-left">
                {option}
              </span>
              {isCorrectChoice ? (
                <Check aria-hidden="true" size={18} className="text-[var(--color-study-success)]" />
              ) : isWrongChoice ? (
                <XCircle aria-hidden="true" size={18} className="text-destructive" />
              ) : null}
            </Button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-lockup" aria-label="StudyBuddy">
            <span className="brand-mark">
              <Sparkles aria-hidden="true" />
            </span>
            <span>StudyBuddy</span>
          </div>
          <div className="topbar-note">
            <Flame aria-hidden="true" size={16} /> Tiny steps. Big brain energy.
          </div>
        </div>
      </header>

      <main className="page-wrap pb-24">
        <section aria-labelledby="page-title">
          <div className="intro-row">
            <div>
              <span className="eyebrow">YOUR STUDY SPOT</span>
              <h1 className="app-title" id="page-title">
                What are we learning today?
              </h1>
              <p className="intro-copy">
                Start with a topic, paste your class notes, or upload a PDF (even scanned pages!).
              </p>
            </div>
            <span className="intro-sticker">
              <Sparkles aria-hidden="true" size={16} /> You&rsquo;ve got this!
            </span>
          </div>

          <div className="source-area">
            <div className="source-topline">
              <label className="field-label" htmlFor="study-notes">
                Your topic or notes
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {isStarterNotes ? (
                  <span className="sample-pill">
                    <Flame aria-hidden="true" size={14} /> Volcano starter notes
                  </span>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs font-bold text-muted-foreground"
                    onClick={resetToSample}
                  >
                    <RotateCcw aria-hidden="true" size={13} /> Reset to sample
                  </Button>
                )}
              </div>
            </div>

            <Textarea
              id="study-notes"
              className="notes-input"
              value={sourceText}
              onChange={(event) => {
                setSourceText(event.target.value);
                setSourceError("");
                setGenerationError("");
                if (pdfFileName && event.target.value.trim().length === 0) {
                  setPdfFileName("");
                  setPdfPages([]);
                  setPdfExtractionLabel("");
                }
              }}
              placeholder="Paste class notes or type a topic like 'Photosynthesis' or 'Solar System'…"
              aria-describedby={sourceError ? "source-error" : undefined}
            />

            {sourceError ? (
              <p className="study-error-banner" id="source-error" role="alert">
                <AlertCircle aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
                <span>{sourceError}</span>
              </p>
            ) : null}

            <div className="source-actions">
              <div className="source-actions-left">
                <input
                  ref={fileInputRef}
                  className="sr-only-input"
                  type="file"
                  accept="application/pdf,.pdf"
                  aria-label="Choose a PDF to upload"
                  onChange={(event) => void readPdf(event.target.files?.[0])}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="upload-button"
                  disabled={readingPdf || generatingPack}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {readingPdf ? (
                    <LoaderCircle aria-hidden="true" className="animate-spin" />
                  ) : (
                    <Upload aria-hidden="true" />
                  )}
                  {readingPdf ? pdfProgress : "Upload PDF"}
                </Button>

                {pdfExtractionLabel ? <span className="status-chip">{pdfExtractionLabel}</span> : null}

                {uploadNotice ? (
                  <span className="upload-status" data-kind={uploadNotice.kind} role="status">
                    {uploadNotice.message}
                  </span>
                ) : null}
              </div>
            </div>

            {cleanupNotice ? (
              <p className="mt-2 text-xs font-bold text-[var(--color-study-teal)]" role="status">
                {cleanupNotice}
              </p>
            ) : null}

            <div className="settings-row">
              <div className="settings-group">
                <span className="field-label">Lesson size</span>
                <div className="size-options" role="group" aria-label="Lesson size">
                  {LESSON_SIZES.map((option) => (
                    <Button
                      key={option.id}
                      type="button"
                      variant="ghost"
                      className="size-button"
                      data-selected={lessonSize === option.id}
                      aria-pressed={lessonSize === option.id}
                      onClick={() => setLessonSize(option.id)}
                    >
                      {option.label}
                    </Button>
                  ))}
                </div>
              </div>
              <Button
                type="button"
                className="start-button"
                disabled={generatingPack || readingPdf}
                onClick={() => void startStudying()}
              >
                {generatingPack ? (
                  <>
                    <LoaderCircle aria-hidden="true" className="animate-spin" />
                    Building study pack…
                  </>
                ) : (
                  <>
                    <Play aria-hidden="true" fill="currentColor" /> Start studying
                    <ChevronRight aria-hidden="true" />
                  </>
                )}
              </Button>
            </div>

            {generationError ? (
              <div className="study-error-banner" role="alert">
                <AlertCircle aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
                <span>{generationError}</span>
              </div>
            ) : null}
          </div>
        </section>

        <section className="study-area" aria-labelledby="study-tools-title">
          <div className="study-area-heading">
            <div className="min-w-0">
              <h2 id="study-tools-title">Your study tools</h2>
              <p className="break-words">
                {studyPack.title} · {studyPack.parts.length} lesson{" "}
                {studyPack.parts.length === 1 ? "part" : "parts"} · {studyPack.quiz.length} quiz
                questions · {studyPack.flashcards.length} flashcards
              </p>
            </div>
            <span className="progress-copy">
              <Sparkles aria-hidden="true" size={14} />{" "}
              {studyPack.source === "gemini" ? "Generated from your notes" : "Starter sample"}
            </span>
          </div>

          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="study-tabs-list" aria-label="Study tools">
              {TABS.map(({ value, label, icon: Icon }) => (
                <TabsTrigger key={value} value={value} className="study-tab-trigger">
                  <Icon aria-hidden="true" /> <span>{label}</span>
                </TabsTrigger>
              ))}
            </TabsList>

            <TabsContent value="class">
              <div className="study-panel pb-24">
                {lessonFinished ? (
                  <div className="empty-state">
                    <CircleCheck className="empty-state-icon" aria-hidden="true" size={38} />
                    <h3>Lesson complete!</h3>
                    <p>
                      You finished all {studyPack.parts.length} parts and got{" "}
                      <strong>
                        {lessonFirstTryScore} / {studyPack.parts.length}
                      </strong>{" "}
                      quick checks right on your very first try.
                    </p>
                    <div className="panel-footer justify-center border-t-0">
                      <Button
                        type="button"
                        onClick={() => {
                          setLessonIndex(0);
                          setLessonAnswers({});
                          setLessonWrongAttempts({});
                          setLessonFirstTryResults({});
                          setLessonFinished(false);
                        }}
                      >
                        <RotateCcw aria-hidden="true" /> Take it again
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setActiveTab("quiz")}
                      >
                        Try the quiz <ChevronRight aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ) : currentLesson ? (
                  <>
                    <div className="section-heading">
                      <div className="min-w-0">
                        <h3>Interactive class</h3>
                        <p>Read the explanation, picture the example, then pass the quick check.</p>
                      </div>
                      <span className="progress-copy">
                        Part {lessonIndex + 1} of {studyPack.parts.length}
                      </span>
                    </div>

                    <div className="lesson-body">
                      <div className="lesson-stepline">
                        <Sparkles aria-hidden="true" size={15} /> {studyPack.title}
                      </div>
                      <h4 className="lesson-title">{currentLesson.title}</h4>
                      <p className="lesson-copy">{currentLesson.body}</p>
                      {currentLesson.example ? (
                        <div className="lesson-example">
                          <strong>Real-world example</strong>
                          {currentLesson.example}
                        </div>
                      ) : null}
                    </div>

                    <div className="quick-check">
                      {currentLesson.question.kind ? (
                        <span className="question-kind-tag">
                          {QUESTION_KIND_LABELS[currentLesson.question.kind]}
                        </span>
                      ) : null}
                      <h4>{currentLesson.question.prompt}</h4>
                      {renderLessonOptions(currentLesson.question)}

                      {currentLessonSelected !== undefined ? (
                        <div
                          className="feedback-line"
                          data-correct={currentLessonIsSolved}
                          role="status"
                        >
                          {currentLessonIsSolved ? (
                            <CircleCheck aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
                          ) : (
                            <XCircle aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
                          )}
                          <span className="min-w-0 break-words">
                            {currentLessonIsSolved
                              ? `Spot on! ${currentLesson.question.explanation}`
                              : "Not quite—check the lesson and example above, then try a different choice."}
                          </span>
                        </div>
                      ) : null}

                      <div className="panel-footer">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={lessonIndex === 0}
                          onClick={() => setLessonIndex((idx) => Math.max(0, idx - 1))}
                        >
                          <ChevronLeft aria-hidden="true" /> Previous
                        </Button>
                        <Button
                          type="button"
                          disabled={!currentLessonIsSolved}
                          onClick={advanceLesson}
                        >
                          {lessonIndex + 1 === studyPack.parts.length
                            ? "Finish lesson"
                            : "Next lesson part"}
                          <ChevronRight aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            </TabsContent>

            <TabsContent value="quiz">
              <div className="study-panel pb-24">
                {quizFinished ? (
                  <div className="empty-state">
                    <Brain className="empty-state-icon" aria-hidden="true" size={38} />
                    <h3>Quiz complete!</h3>
                    <p>
                      You scored{" "}
                      <strong>
                        {quizScore} out of {studyPack.quiz.length}
                      </strong>{" "}
                      ({Math.round((quizScore / Math.max(1, studyPack.quiz.length)) * 100)}%).
                      Every question helps your memory grow stronger.
                    </p>
                    <div className="panel-footer justify-center border-t-0">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setQuizIndex(0);
                          setQuizFinished(false);
                        }}
                      >
                        Review answers
                      </Button>
                      <Button
                        type="button"
                        onClick={() => {
                          setQuizIndex(0);
                          setQuizAnswers({});
                          setQuizFinished(false);
                        }}
                      >
                        <RotateCcw aria-hidden="true" /> Retake quiz
                      </Button>
                    </div>
                  </div>
                ) : currentQuestion ? (
                  <>
                    <div className="section-heading">
                      <div className="min-w-0">
                        <h3>Quick quiz</h3>
                        <p>Questions cover the whole topic from start to finish.</p>
                      </div>
                      <span className="progress-copy">
                        Question {quizIndex + 1} of {studyPack.quiz.length}
                      </span>
                    </div>

                    <div className="quiz-body">
                      <div className="quiz-score-strip">
                        <span>
                          Score: {quizScore} / {studyPack.quiz.length}
                        </span>
                        <span className="text-muted-foreground">
                          Answered: {quizAnsweredCount} / {studyPack.quiz.length}
                        </span>
                      </div>

                      {currentQuestion.kind ? (
                        <span className="question-kind-tag">
                          {QUESTION_KIND_LABELS[currentQuestion.kind]}
                        </span>
                      ) : null}
                      <p className="quiz-question">{currentQuestion.prompt}</p>

                      <div className="quiz-options">
                        {currentQuestion.options.map((option, index) => {
                          const isSelected = currentQuizSelected === index;
                          const isCorrectOption = index === currentQuestion.correctIndex;
                          const showCorrect = hasAnsweredCurrentQuiz && isCorrectOption;
                          const showWrong =
                            hasAnsweredCurrentQuiz && isSelected && !isCorrectOption;
                          return (
                            <Button
                              key={`${quizIndex}-${index}-${option}`}
                              type="button"
                              variant="outline"
                              className="quiz-option min-w-0 break-words whitespace-normal"
                              data-correct={showCorrect}
                              data-wrong={showWrong}
                              disabled={hasAnsweredCurrentQuiz}
                              onClick={() => handleQuizAnswer(index)}
                            >
                              <span className="option-letter" aria-hidden="true">
                                {OPTION_LETTERS[index] ?? index + 1}
                              </span>
                              <span className="min-w-0 flex-1 break-words whitespace-normal text-left">
                                {option}
                              </span>
                              {showCorrect ? (
                                <Check
                                  aria-hidden="true"
                                  size={18}
                                  className="text-[var(--color-study-success)]"
                                />
                              ) : showWrong ? (
                                <XCircle
                                  aria-hidden="true"
                                  size={18}
                                  className="text-destructive"
                                />
                              ) : null}
                            </Button>
                          );
                        })}
                      </div>

                      {hasAnsweredCurrentQuiz ? (
                        <div
                          className="quiz-explanation"
                          data-wrong={currentQuizSelected !== currentQuestion.correctIndex}
                          role="status"
                        >
                          <strong>
                            {currentQuizSelected === currentQuestion.correctIndex
                              ? "That's right! "
                              : `Not quite. The correct answer is ${OPTION_LETTERS[currentQuestion.correctIndex] ?? currentQuestion.correctIndex + 1}. `}
                          </strong>
                          {currentQuestion.explanation}
                        </div>
                      ) : null}

                      <div className="panel-footer">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={quizIndex === 0}
                          onClick={() => setQuizIndex((idx) => Math.max(0, idx - 1))}
                        >
                          <ChevronLeft aria-hidden="true" /> Previous
                        </Button>
                        <Button
                          type="button"
                          disabled={!hasAnsweredCurrentQuiz}
                          onClick={advanceQuiz}
                        >
                          {quizIndex + 1 === studyPack.quiz.length
                            ? "See final score"
                            : "Next question"}
                          <ChevronRight aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            </TabsContent>

            <TabsContent value="flashcards">
              <div className="study-panel pb-24">
                {cardDone ? (
                  <div className="empty-state">
                    <Sparkles className="empty-state-icon" aria-hidden="true" size={38} />
                    <h3>Cards all checked!</h3>
                    <p>
                      You marked{" "}
                      <strong>
                        {cardsGotItCount} / {studyPack.flashcards.length}
                      </strong>{" "}
                      cards as &ldquo;got it&rdquo;
                      {stillLearningIndices.length > 0
                        ? ` and ${stillLearningIndices.length} to keep practicing.`
                        : ". Amazing recall!"}
                    </p>
                    <div className="panel-footer justify-center border-t-0">
                      {stillLearningIndices.length > 0 ? (
                        <Button type="button" onClick={practiceStillLearning}>
                          <RotateCcw aria-hidden="true" /> Practice still learning (
                          {stillLearningIndices.length})
                        </Button>
                      ) : null}
                      <Button type="button" variant="outline" onClick={restartAllCards}>
                        <RotateCcw aria-hidden="true" /> Start over
                      </Button>
                    </div>
                  </div>
                ) : currentCard ? (
                  <>
                    <div className="section-heading">
                      <div className="min-w-0">
                        <h3>Flashcards</h3>
                        <p>
                          {activeCardDeck
                            ? "Reviewing the cards you want to practice again."
                            : "Tap a card to flip it, then choose how well you knew it."}
                        </p>
                      </div>
                      <span className="progress-copy">
                        Card {cardIndex + 1} of {cardDeckIndices.length}
                      </span>
                    </div>
                    <div className="flashcard-wrap">
                      <Button
                        type="button"
                        variant="outline"
                        className="flashcard min-w-0 break-words whitespace-normal"
                        data-flipped={cardFlipped}
                        aria-pressed={cardFlipped}
                        aria-label={
                          cardFlipped
                            ? "Show flashcard question"
                            : "Flip flashcard to see the answer"
                        }
                        onClick={() => setCardFlipped((flipped) => !flipped)}
                      >
                        <span className="flashcard-label">
                          {cardFlipped ? "Answer" : "Tap to flip"}
                        </span>
                        <span className="flashcard-text break-words">
                          {cardFlipped ? currentCard.back : currentCard.front}
                        </span>
                      </Button>
                      {cardFlipped ? (
                        <div className="flashcard-actions">
                          <Button
                            type="button"
                            variant="outline"
                            className="button-learning"
                            onClick={() => markCard("learning")}
                          >
                            <RotateCcw aria-hidden="true" /> Still learning
                          </Button>
                          <Button type="button" onClick={() => markCard("got-it")}>
                            <Check aria-hidden="true" /> Got it
                          </Button>
                        </div>
                      ) : (
                        <p className="timer-hint text-center">
                          Try answering in your head first, then tap to flip!
                        </p>
                      )}
                      <div className="panel-footer">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={cardIndex === 0}
                          onClick={() => {
                            setCardIndex((idx) => Math.max(0, idx - 1));
                            setCardFlipped(false);
                          }}
                        >
                          <ChevronLeft aria-hidden="true" /> Previous card
                        </Button>
                        <span className="text-xs font-bold text-muted-foreground">
                          Got it: {cardsGotItCount} · Still learning: {stillLearningIndices.length}
                        </span>
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            </TabsContent>

            <TabsContent value="timer">
              <div className="study-panel pb-24">
                <div className="section-heading">
                  <div className="min-w-0">
                    <h3>Pomodoro timer</h3>
                    <p>Focus for a bit, then take a little break.</p>
                  </div>
                  <span className="progress-copy">
                    <Timer aria-hidden="true" size={15} /> One step at a time
                  </span>
                </div>
                <div className="timer-layout">
                  <div className="timer-modes" role="group" aria-label="Focus and break mode">
                    {FOCUS_MODES.map((mode) => (
                      <Button
                        key={mode.id}
                        type="button"
                        variant="outline"
                        className="timer-mode-button"
                        data-selected={timerModeId === mode.id}
                        aria-pressed={timerModeId === mode.id}
                        onClick={() => chooseTimerMode(mode)}
                      >
                        {mode.id === "quick" ? (
                          <Sparkles aria-hidden="true" />
                        ) : (
                          <Timer aria-hidden="true" />
                        )}
                        {Math.floor(mode.focusSeconds / 60)}/{Math.floor(mode.breakSeconds / 60)}{" "}
                        min
                      </Button>
                    ))}
                  </div>
                  <p className="timer-phase" aria-live="polite">
                    {timerPhase === "focus" ? "Focus time" : "Break time"}
                  </p>
                  <p
                    className="timer-readout"
                    aria-label={`${Math.floor(secondsRemaining / 60)} minutes ${secondsRemaining % 60} seconds remaining`}
                  >
                    {formatTime(secondsRemaining)}
                  </p>
                  <div className="timer-controls">
                    <Button
                      type="button"
                      className="start-button"
                      onClick={() => setTimerRunning((running) => !running)}
                    >
                      {timerRunning ? (
                        <Pause aria-hidden="true" />
                      ) : (
                        <Play aria-hidden="true" fill="currentColor" />
                      )}
                      {timerRunning ? "Pause" : "Start"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      aria-label="Reset timer"
                      onClick={resetTimer}
                    >
                      <RotateCcw aria-hidden="true" /> Reset
                    </Button>
                  </div>
                  <p className="timer-hint">
                    {Math.floor(activeMode.focusSeconds / 60)} minutes to focus ·{" "}
                    {Math.floor(activeMode.breakSeconds / 60)} minutes to rest
                  </p>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="highlighter">
              <PdfHighlighterPanel
                heading={pdfHeading}
                pages={highlighterPages}
                bullets={highlightSummary.bullets}
                autoKeySentences={highlightSummary.highlightedSentences}
                highlights={highlights}
                onAddHighlight={handleAddHighlight}
                onDeleteHighlight={handleDeleteHighlight}
                onClearHighlights={handleClearHighlights}
              />
            </TabsContent>
          </Tabs>
        </section>
      </main>
    </div>
  );
}