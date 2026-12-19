export type LessonSize = "short" | "medium" | "long";

export type FocusMode = {
  id: "quick" | "classic";
  label: string;
  focusSeconds: number;
  breakSeconds: number;
};

export type QuestionKind = "recall" | "cause-and-effect" | "comparison" | "application";

export type StudyQuestion = {
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  kind?: QuestionKind;
};

export type LessonPart = {
  title: string;
  body: string;
  example?: string;
  question: StudyQuestion;
};

export type Flashcard = {
  front: string;
  back: string;
};

export type StudyPack = {
  title: string;
  parts: LessonPart[];
  quiz: StudyQuestion[];
  flashcards: Flashcard[];
  source: "starter" | "gemini";
};

export type PdfPageText = {
  page: number;
  text: string;
};

export type HighlightColor = "yellow" | "green" | "coral" | "blue";

export type HighlightRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PdfHighlight = {
  id: string;
  page: number;
  text: string;
  color: HighlightColor;
  startOffset?: number;
  endOffset?: number;
  rects?: HighlightRect[];
  createdAt: number;
};

export type TextCleanupResult = {
  cleanedText: string;
  removedLines: number;
  originalChars: number;
  cleanedChars: number;
};

export const HIGHLIGHT_COLORS: ReadonlyArray<{
  id: HighlightColor;
  label: string;
  bgClass: string;
  swatchClass: string;
}> = [
  { id: "yellow", label: "Sunshine", bgClass: "hl-yellow", swatchClass: "swatch-yellow" },
  { id: "green", label: "Mint", bgClass: "hl-green", swatchClass: "swatch-green" },
  { id: "coral", label: "Coral", bgClass: "hl-coral", swatchClass: "swatch-coral" },
  { id: "blue", label: "Sky", bgClass: "hl-blue", swatchClass: "swatch-blue" },
] as const;

export const LESSON_PART_LIMITS: Record<LessonSize, number> = {
  short: 2,
  medium: 4,
  long: 6,
};

export const FOCUS_MODES = [
  { id: "quick", label: "Quick focus", focusSeconds: 15 * 60, breakSeconds: 3 * 60 },
  { id: "classic", label: "Classic focus", focusSeconds: 25 * 60, breakSeconds: 5 * 60 },
] as const satisfies readonly FocusMode[];

export const VOLCANO_STARTER_NOTES =
  "Magma is hot, melted rock deep inside Earth.\nPressure from gases can push magma upward through cracks in Earth's crust.\nWhen magma reaches Earth's surface, it is called lava.\nA volcanic eruption can release lava, ash, and gases.\nVolcanic ash is made of tiny pieces of rock and volcanic glass.\nAs lava cools and hardens, it forms new rock and can build up a volcano.";

export const VOLCANO_FACTS = [
  "Magma is hot, melted rock deep inside Earth.",
  "Pressure from gases can push magma upward through cracks in Earth's crust.",
  "When magma reaches Earth's surface, it is called lava.",
  "A volcanic eruption can release lava, ash, and gases.",
  "Volcanic ash is made of tiny pieces of rock and volcanic glass.",
  "As lava cools and hardens, it forms new rock and can build up a volcano.",
] as const;

export const FOCUS_MODE_DEFAULT = FOCUS_MODES[0];

/**
 * Deterministic shuffle of answer options that always keeps `correctIndex`
 * pointing to the exact original correct answer.
 */
export function randomizeQuestionOptions(
  question: StudyQuestion,
  randomFn: () => number = Math.random,
): StudyQuestion {
  const safeOptions = question.options.filter((opt) => typeof opt === "string" && opt.trim().length > 0);
  if (safeOptions.length < 2) {
    return question;
  }

  const validIndex =
    Number.isInteger(question.correctIndex) &&
    question.correctIndex >= 0 &&
    question.correctIndex < safeOptions.length
      ? question.correctIndex
      : 0;

  const tagged = safeOptions.map((text, index) => ({
    text: text.trim(),
    isCorrect: index === validIndex,
  }));

  for (let i = tagged.length - 1; i > 0; i -= 1) {
    const j = Math.floor(randomFn() * (i + 1));
    const current = tagged[i];
    const swap = tagged[j];
    if (current !== undefined && swap !== undefined) {
      tagged[i] = swap;
      tagged[j] = current;
    }
  }

  const nextCorrectIndex = tagged.findIndex((item) => item.isCorrect);
  return {
    ...question,
    options: tagged.map((item) => item.text),
    correctIndex: nextCorrectIndex >= 0 ? nextCorrectIndex : 0,
  };
}

/**
 * Ensures questions across a list don't cluster all correct answers at index 0.
 */
export function balanceQuestionOrder(
  questions: StudyQuestion[],
  randomFn: () => number = Math.random,
): StudyQuestion[] {
  return questions.map((question) => randomizeQuestionOptions(question, randomFn));
}

const STARTER_VOLCANO_PARTS: LessonPart[] = [
  {
    title: "Magma below the ground",
    body: "Deep beneath our feet, it is so hot that solid rock melts into a thick, glowing liquid called magma. It stays trapped under Earth's crust until it finds a crack or weak spot to move through.",
    example: "Think of magma like melted chocolate hiding inside a warm lava cake before you cut into it.",
    question: {
      prompt: "Where is magma located?",
      options: [
        "Floating high in Earth's clouds",
        "Deep inside Earth beneath the crust",
        "Frozen inside ocean icebergs",
        "Sitting only on mountaintops",
      ],
      correctIndex: 1,
      explanation: "Magma is melted rock underground. Once it breaks through the surface, it gets a new name.",
      kind: "recall",
    },
  },
  {
    title: "Why gas pressure pushes upward",
    body: "Magma holds trapped gases inside it. When heat and gas pressure build up, those gases push the melted rock upward through cracks in Earth's crust, searching for a way out.",
    example: "It works a lot like shaking a fizzy soda bottle: trapped gas pushes upward until the cap pops.",
    question: {
      prompt: "What causes magma to rise through cracks in Earth's crust?",
      options: [
        "Pressure from trapped gases inside the magma",
        "Cool rainwater pulling rock downward",
        "Strong winds blowing across the mountain",
        "Sunlight warming the top of the volcano",
      ],
      correctIndex: 0,
      explanation: "Gas pressure builds up below ground and pushes magma upward through weak cracks.",
      kind: "cause-and-effect",
    },
  },
  {
    title: "When magma becomes lava",
    body: "Scientists use two different names for the exact same melted rock depending on where it is. Underground, it is called magma. The moment it breaks out onto Earth's surface, it is called lava.",
    example: "Just like rain is water in the sky and a puddle is water on the ground, magma and lava tell us where the rock is.",
    question: {
      prompt: "What is the main difference between magma and lava?",
      options: [
        "Lava is colder water, while magma is steam",
        "Magma is made of sand, while lava is made of ice",
        "Magma is underground, while lava is on Earth's surface",
        "Lava only exists underwater, while magma is in the sky",
      ],
      correctIndex: 2,
      explanation: "Both are hot melted rock! We call it magma underground and lava once it reaches the surface.",
      kind: "comparison",
    },
  },
  {
    title: "What comes out during an eruption",
    body: "A volcanic eruption doesn't only pour out glowing red rivers. Depending on the volcano, it can blast out lava, thick clouds of ash, and swirling gases all at the same time.",
    example: "If you see a dark plume rising high above an erupting volcano, that cloud is packed with ash and gases.",
    question: {
      prompt: "Which set lists the three things a volcanic eruption can release?",
      options: [
        "Snow, salt, and seashells",
        "Lava, ash, and gases",
        "Wood, leaves, and rainwater",
        "Sand, hail, and clouds",
      ],
      correctIndex: 1,
      explanation: "Eruptions can send out melted rock (lava), tiny ash particles, and gases.",
      kind: "recall",
    },
  },
  {
    title: "What volcanic ash is really made of",
    body: "Even though it shares a name with fireplace ash, volcanic ash is very different. It is made of tiny, sharp bits of rock and volcanic glass blasted into the air during an eruption.",
    example: "Because it contains tiny glass and rock specks, volcanic ash is gritty and heavy—never soft like burnt paper.",
    question: {
      prompt: "How is volcanic ash different from campfire ash?",
      options: [
        "Volcanic ash is soft like cotton balls",
        "Volcanic ash is mostly frozen water droplets",
        "Volcanic ash is made of burnt tree leaves",
        "Volcanic ash is made of tiny pieces of rock and volcanic glass",
      ],
      correctIndex: 3,
      explanation: "Volcanic ash is gritty rock and glass dust, which is why it can damage airplane engines.",
      kind: "comparison",
    },
  },
  {
    title: "How lava builds up a volcano",
    body: "After an eruption calms down, the lava cools in the open air and hardens into solid new rock. Over many eruptions, layer after layer of hardened lava piles up and builds the volcano taller.",
    example: "Imagine drizzling melted wax onto the same spot again and again—each cooled layer makes the mound higher.",
    question: {
      prompt: "What happens after lava cools on the ground over many eruptions?",
      options: [
        "It evaporates completely into outer space",
        "It melts into salty ocean water",
        "It hardens into new rock and builds the volcano taller",
        "It sinks straight back into the core overnight",
      ],
      correctIndex: 2,
      explanation: "Every cooled flow adds a fresh layer of solid rock, slowly shaping the volcano mountain.",
      kind: "application",
    },
  },
];

const STARTER_VOLCANO_QUIZ: StudyQuestion[] = [
  {
    prompt: "Which phrase best describes magma?",
    options: [
      "Cold solid rock on mountaintops",
      "Hot, melted rock deep inside Earth",
      "Soft dust from burnt wood",
      "Warm rainwater under the soil",
    ],
    correctIndex: 1,
    explanation: "Magma forms deep inside Earth where temperatures are high enough to melt rock.",
    kind: "recall",
  },
  {
    prompt: "If gas pressure inside Earth suddenly increased beneath a crack, what would most likely happen?",
    options: [
      "The crack would freeze solid",
      "Magma would be pushed upward toward the surface",
      "Volcanic glass would turn into clouds",
      "Lava would immediately disappear",
    ],
    correctIndex: 1,
    explanation: "Gas pressure acts like a piston, pushing magma up through openings in the crust.",
    kind: "cause-and-effect",
  },
  {
    prompt: "A geologist sees melted rock flowing down the side of a mountain. What should they call it?",
    options: ["Magma", "Crust", "Lava", "Sandstone"],
    correctIndex: 2,
    explanation: "Once melted rock reaches Earth's surface, it is called lava.",
    kind: "application",
  },
  {
    prompt: "How do magma and lava compare?",
    options: [
      "Magma is underground; lava is on the surface",
      "Magma is always cold; lava is always frozen",
      "Magma is a gas; lava is solid glass",
      "They have nothing in common at all",
    ],
    correctIndex: 0,
    explanation: "They are the same hot melted rock—the name simply depends on whether it is below or above ground.",
    kind: "comparison",
  },
  {
    prompt: "What are the three main things a volcanic eruption can release?",
    options: [
      "Mud, ice, and fog",
      "Snow, wind, and thunder",
      "Lava, ash, and gases",
      "Leaves, pebbles, and dew",
    ],
    correctIndex: 2,
    explanation: "Volcanic eruptions can release flowing lava, clouds of ash, and gases.",
    kind: "recall",
  },
  {
    prompt: "Why shouldn't you confuse volcanic ash with ash from a campfire?",
    options: [
      "Volcanic ash is made of tiny rock and glass pieces",
      "Volcanic ash smells like toasted marshmallows",
      "Volcanic ash is made only of melted snow",
      "Volcanic ash is completely liquid",
    ],
    correctIndex: 0,
    explanation: "Unlike soft wood ash, volcanic ash is sharp, dusty fragments of rock and volcanic glass.",
    kind: "comparison",
  },
  {
    prompt: "What causes lava to turn into solid new rock?",
    options: [
      "More gas being pumped into it",
      "Cooling down at Earth's surface",
      "Mixing with fireplace ash",
      "Turning into thick fog",
    ],
    correctIndex: 1,
    explanation: "As lava loses heat and cools down, it hardens into solid rock.",
    kind: "cause-and-effect",
  },
  {
    prompt: "After five eruptions in the same spot, how would the volcano likely change?",
    options: [
      "It would flatten completely underground",
      "It would grow taller from layers of hardened lava",
      "It would turn into a grassy valley overnight",
      "It would stop having any solid rock",
    ],
    correctIndex: 1,
    explanation: "Each cooled lava layer stacks on top of earlier layers, building the volcano higher.",
    kind: "application",
  },
  {
    prompt: "Where do cracks that let magma escape exist?",
    options: [
      "In the clouds above the volcano",
      "In Earth's crust",
      "Inside volcanic ash particles",
      "Only inside melted lava pools",
    ],
    correctIndex: 1,
    explanation: "Earth's outer rocky shell—the crust—has cracks and weak spots that magma can move through.",
    kind: "recall",
  },
  {
    prompt: "If a volcano releases no lava during a small blast, what else from the notes might it still send out?",
    options: [
      "Frozen boulders from space",
      "Ash and gases",
      "Fresh river water",
      "Thick tree roots",
    ],
    correctIndex: 1,
    explanation: "Even without heavy lava flows, eruptions can release volcanic ash and gases.",
    kind: "application",
  },
];

const STARTER_VOLCANO_FLASHCARDS: Flashcard[] = [
  { front: "What is magma?", back: "Hot, melted rock located deep inside Earth." },
  { front: "What pushes magma upward through cracks?", back: "Pressure from trapped gases underground." },
  { front: "When does magma change its name to lava?", back: "The moment it reaches Earth's surface." },
  { front: "What three things can a volcanic eruption release?", back: "Lava, ash, and gases." },
  { front: "What is volcanic ash actually made of?", back: "Tiny pieces of rock and volcanic glass." },
  { front: "What happens when lava cools down?", back: "It hardens into new solid rock." },
  { front: "How does a volcano grow taller over time?", back: "Layers of cooled, hardened lava pile up eruption after eruption." },
  { front: "How is volcanic ash different from fireplace ash?", back: "Fireplace ash is soft burnt wood, while volcanic ash is gritty rock and glass." },
];

export function createStarterVolcanoPack(size: LessonSize): StudyPack {
  const count = LESSON_PART_LIMITS[size];
  return {
    title: "Volcanoes",
    parts: STARTER_VOLCANO_PARTS.slice(0, count),
    quiz: STARTER_VOLCANO_QUIZ,
    flashcards: STARTER_VOLCANO_FLASHCARDS,
    source: "starter",
  };
}

export function createStudyPack(input: string, size: LessonSize): StudyPack {
  if (input.trim() === VOLCANO_STARTER_NOTES.trim()) {
    return createStarterVolcanoPack(size);
  }
  throw new Error(
    "Use the server-side /api/study-pack endpoint to generate study packs for custom notes or topics.",
  );
}

// ---------------------------------------------------------------------------
// Pre-generation cleanup (headers, footers, page numbers, syllabus noise, etc.)
// ---------------------------------------------------------------------------

const SCHOOL_METADATA_PATTERNS: RegExp[] = [
  /^\s*(grade|class|std|standard|sec|section|div|division|roll\s*no\.?|reg\.?\s*no\.?|admission\s*no\.?|name|date|day|time|duration|max\.?\s*marks?|total\s*marks?|marks|weightage|subject|sub|topic\s*code|paper\s*code|set|term|semester|sem|academic\s*year|session|teacher|faculty|prepared\s*by|verified\s*by|checked\s*by|signature|parent'?s?\s*sign)\s*[:.\-–—]/i,
  /^\s*(grade|class|std\.?|st\.?)\s*[:.\-–—]?\s*(i{1,3}|iv|v|vi{0,3}|ix|x|xi{1,2}|[1-9]|1[0-2])\b/i,
  /^\s*st\.?\s*$/i,
  /^\s*(cbse|icse|isc|ncert|igcse|ib\s*dp|state\s*board|mock\s*test|unit\s*test|mid[\s-]*term|final\s*exam|annual\s*exam|board\s*exam|question\s*paper|sample\s*paper|practice\s*paper|answer\s*key|marking\s*scheme|worksheet|revision\s*notes|syllabus|exam\s*pattern|blueprint|course\s*outline)\b.*$/i,
  /^\s*.*\b(public\s+school|high\s+school|convent\s+school|international\s+school|academy|vidyalaya|college\s+of|university\s+of|department\s+of|institute\s+of)\b.*$/i,
];

const PAGE_FOOTER_PATTERNS: RegExp[] = [
  /^\s*page\s*\d+(\s*(of|\/)\s*\d+)?\s*$/i,
  /^\s*p\.?\s*\d+\s*$/i,
  /^\s*[-–—|•·*]*\s*\d{1,4}\s*[-–—|•·*]*\s*$/,
  /^\s*\d{1,4}\s*\/\s*\d{1,4}\s*$/,
  /^\s*(confidential|draft|do\s+not\s+distribute|for\s+internal\s+use|copyright|all\s+rights\s+reserved|printed\s+on|downloaded\s+from|scanned\s+by|camscanner|adobe\s+scan)\b.*$/i,
  /^\s*©.*$/,
  /^\s*(https?:\/\/|www\.)\S+\s*$/i,
  /^\s*[\w.+-]+@[\w-]+\.[\w.-]+\s*$/,
];

const SYLLABUS_TABLE_PATTERNS: RegExp[] = [
  /^\s*(sr\.?\s*no\.?|s\.?\s*no\.?|sl\.?\s*no\.?|unit\s*no\.?|ch\.?\s*no\.?|chapter\s*no\.?|periods?|hours?|marks?\s*allotted|exam\s*pattern|weightage|blue\s*print|internal\s*assessment|external\s*assessment|mcq|very\s*short|short\s*answer|long\s*answer|case\s*study)\b.*(\d+|\||%)/i,
  /\.{4,}\s*\d+\s*$/, // dot leader TOC lines like "Chapter 1 ........ 12"
  /_{4,}/, // blank fill-in lines
  /^\s*[-_=*~|•·+]{3,}\s*$/, // horizontal dividers
  /(\|[^|\n]+){3,}/, // heavy markdown/text table rows with 3+ columns
];

const STANDALONE_HEADING_PATTERNS: RegExp[] = [
  /^\s*(chapter|unit|lesson|module|section|part|appendix|exercise|question|q\.?\s*no\.?)\s*[:.\-–—]?\s*([ivxlcdm]+|\d+|[a-z])\s*$/i,
  /^\s*(notes|summary|table\s+of\s+contents|contents|index|objectives|learning\s+objectives|homework|assignment|instructions|general\s+instructions|note|important|remember|disclaimer|references|bibliography|acknowledgements?)\s*:?\s*$/i,
];

function normalizePdfWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200f\ufeff]/g, "")
    .replace(/(\p{L})-\n(\p{L})/gu, "$1$2")
    .replace(/[ \t]{2,}/g, " ");
}

function isStandaloneAllCapsHeading(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.length > 52) return false;
  if (/[.!?]$/.test(trimmed)) return false;
  const letters = trimmed.replace(/[^A-Za-z]/g, "");
  if (letters.length < 2) return false;
  const words = trimmed.split(/\s+/);
  if (words.length > 6) return false;
  return letters === letters.toUpperCase();
}

function isShortGarbageFragment(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 3) return true;
  if (!/[A-Za-z0-9]/.test(trimmed)) return true;
  // Single meaningless token like "sd", "ab", "pg", "ix"
  if (/^[A-Za-z]{1,2}\.?$/.test(trimmed)) return true;
  return false;
}

function isNoiseLine(line: string, repeatedCounts: Map<string, number>): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;

  if (isShortGarbageFragment(trimmed)) return true;

  // Repeated running header/footer appearing 3+ times identically
  const key = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (trimmed.length <= 90 && (repeatedCounts.get(key) ?? 0) >= 3) {
    return true;
  }

  if (PAGE_FOOTER_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  if (SCHOOL_METADATA_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  if (SYLLABUS_TABLE_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  if (STANDALONE_HEADING_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  if (isStandaloneAllCapsHeading(trimmed)) return true;

  // Standalone short heading ending with colon (e.g. "Key Terms:" or "Introduction:")
  if (trimmed.length <= 40 && trimmed.endsWith(":") && trimmed.split(/\s+/).length <= 5) {
    return true;
  }

  return false;
}

export function cleanStudyText(rawText: string): TextCleanupResult {
  const normalized = normalizePdfWhitespace(rawText);
  const originalChars = rawText.length;

  // If the user typed a short topic (no newlines, <= 90 chars), preserve it untouched.
  const trimmedWhole = normalized.trim();
  if (
    trimmedWhole.length > 0 &&
    trimmedWhole.length <= 90 &&
    !trimmedWhole.includes("\n") &&
    !/[.!?]/.test(trimmedWhole)
  ) {
    return {
      cleanedText: trimmedWhole,
      removedLines: 0,
      originalChars,
      cleanedChars: trimmedWhole.length,
    };
  }

  const lines = normalized.split("\n");
  const repeatedCounts = new Map<string, number>();
  for (const line of lines) {
    const key = line.trim().toLowerCase().replace(/\s+/g, " ");
    if (key.length > 0 && key.length <= 90) {
      repeatedCounts.set(key, (repeatedCounts.get(key) ?? 0) + 1);
    }
  }

  let removedLines = 0;
  const kept: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (kept.length > 0 && kept[kept.length - 1] !== "") {
        kept.push("");
      }
      continue;
    }

    if (isNoiseLine(trimmed, repeatedCounts)) {
      removedLines += 1;
      continue;
    }

    // Strip inline trailing page markers or watermark tags if embedded at end of a real sentence
    const scrubbed = trimmed
      .replace(/\s*\bPage\s*\d+(\s*of\s*\d+)?\s*$/i, "")
      .replace(/\s*\bGrade\s*[:-]\s*[IVX\d]+\s*$/i, "")
      .replace(/\s*\bScanned\s+(by|with)\s+\S+\s*$/i, "")
      .trim();

    if (!scrubbed || isShortGarbageFragment(scrubbed)) {
      removedLines += 1;
      continue;
    }

    kept.push(scrubbed);
  }

  const cleanedText = kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Safety guard: never wipe out a short legitimate sentence if every line got filtered
  const finalText = cleanedText.length > 0 ? cleanedText : trimmedWhole;

  return {
    cleanedText: finalText,
    removedLines: cleanedText.length > 0 ? removedLines : 0,
    originalChars,
    cleanedChars: finalText.length,
  };
}

export function isShortTopicPrompt(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return (
    clean.length <= 90 &&
    !clean.includes("\n") &&
    !/[.!?]/.test(clean) &&
    clean.split(/\s+/).length <= 10
  );
}

// ---------------------------------------------------------------------------
// Key points summary for the PDF Highlighter header
// ---------------------------------------------------------------------------

export function sentenceList(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.replace(/^[\s•*-]+/, "").trim())
    .filter((sentence) => sentence.length >= 12);
}

export type HighlightSummary = {
  bullets: string[];
  highlightedSentences: string[];
  sentences: string[];
};

const IMPORTANT_TERMS =
  /\b(is|are|means|called|because|causes|forms|made of|helps|can|when|therefore|however|result|process|energy|water|plant|cell|force|pressure|magma|lava|ash|earth)\b/i;

export function summarizeHighlights(text: string): HighlightSummary {
  const { cleanedText } = cleanStudyText(text);
  const sentences = sentenceList(cleanedText);
  const ranked = sentences
    .map((sentence, index) => ({
      sentence,
      index,
      score: Math.min(sentence.split(/\s+/).length, 24) + (IMPORTANT_TERMS.test(sentence) ? 5 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const selected = ranked.slice(0, Math.min(5, sentences.length));
  const highlightedSentences = selected.map((item) => item.sentence);
  const bullets = selected.slice(0, 4).map(({ sentence }) => {
    const words = sentence.split(/\s+/);
    return words.length > 20 ? `${words.slice(0, 20).join(" ")}…` : sentence;
  });
  return { bullets, highlightedSentences, sentences };
}

// ---------------------------------------------------------------------------
// Document ID & persistent multi-highlight storage
// ---------------------------------------------------------------------------

export function computeDocumentId(name: string, text: string): string {
  const sample = `${name.trim().toLowerCase()}|${text.length}|${text.slice(0, 400)}|${text.slice(-200)}`;
  let hash = 2166136261;
  for (let i = 0; i < sample.length; i += 1) {
    hash ^= sample.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `doc_${(hash >>> 0).toString(16)}`;
}

const HIGHLIGHTS_STORAGE_PREFIX = "studybuddy:highlights:v1:";

export function loadDocumentHighlights(documentId: string): PdfHighlight[] {
  if (typeof window === "undefined" || !documentId) return [];
  try {
    const raw = window.localStorage.getItem(`${HIGHLIGHTS_STORAGE_PREFIX}${documentId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PdfHighlight =>
        item != null &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.page === "number" &&
        typeof item.text === "string" &&
        item.text.trim().length > 0 &&
        (item.color === "yellow" ||
          item.color === "green" ||
          item.color === "coral" ||
          item.color === "blue"),
    );
  } catch {
    return [];
  }
}

export function saveDocumentHighlights(documentId: string, highlights: PdfHighlight[]): void {
  if (typeof window === "undefined" || !documentId) return;
  try {
    if (highlights.length === 0) {
      window.localStorage.removeItem(`${HIGHLIGHTS_STORAGE_PREFIX}${documentId}`);
    } else {
      window.localStorage.setItem(
        `${HIGHLIGHTS_STORAGE_PREFIX}${documentId}`,
        JSON.stringify(highlights),
      );
    }
  } catch {
    // Ignore storage quota errors gracefully
  }
}