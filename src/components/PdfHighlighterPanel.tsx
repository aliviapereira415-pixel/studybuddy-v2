import { FileText, Highlighter, Plus, Trash2 } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  HIGHLIGHT_COLORS,
  sentenceList,
  type HighlightColor,
  type PdfHighlight,
  type PdfPageText,
} from "@/lib/study-content";

type PdfHighlighterPanelProps = {
  heading: string;
  pages: PdfPageText[];
  bullets: string[];
  autoKeySentences: string[];
  highlights: PdfHighlight[];
  onAddHighlight: (highlight: Omit<PdfHighlight, "id" | "createdAt">) => void;
  onDeleteHighlight: (id: string) => void;
  onClearHighlights: () => void;
};

type PendingSelection = {
  page: number;
  text: string;
  startOffset?: number;
  endOffset?: number;
};

const COLOR_CLASS_MAP: Record<HighlightColor, string> = {
  yellow: "hl-yellow",
  green: "hl-green",
  coral: "hl-coral",
  blue: "hl-blue",
};

type Interval = {
  start: number;
  end: number;
  color: HighlightColor;
  id: string;
};

/**
 * Splits a block of text into plain and highlighted React nodes so multiple
 * highlights (even overlapping ones) render together without wiping prior marks.
 */
function renderTextWithHighlights(
  text: string,
  pageHighlights: PdfHighlight[],
  keyPrefix: string,
): ReactNode {
  if (pageHighlights.length === 0 || text.length === 0) return text;

  const intervals: Interval[] = [];
  const lowerText = text.toLowerCase();

  for (const hl of pageHighlights) {
    const snippet = hl.text.trim();
    if (!snippet) continue;

    if (
      typeof hl.startOffset === "number" &&
      typeof hl.endOffset === "number" &&
      hl.startOffset >= 0 &&
      hl.endOffset <= text.length &&
      hl.endOffset > hl.startOffset &&
      text.slice(hl.startOffset, hl.endOffset).toLowerCase() === snippet.toLowerCase()
    ) {
      intervals.push({ start: hl.startOffset, end: hl.endOffset, color: hl.color, id: hl.id });
      continue;
    }

    const matchIndex = lowerText.indexOf(snippet.toLowerCase());
    if (matchIndex >= 0) {
      intervals.push({
        start: matchIndex,
        end: matchIndex + snippet.length,
        color: hl.color,
        id: hl.id,
      });
    }
  }

  if (intervals.length === 0) return text;

  // Sort by start offset; newer highlights win if overlapping on exact character ranges
  const sorted = [...intervals].sort((a, b) => a.start - b.start || b.end - a.end);
  const segments: ReactNode[] = [];
  let cursor = 0;

  for (const item of sorted) {
    if (item.end <= cursor) continue;
    const start = Math.max(item.start, cursor);
    if (start > cursor) {
      segments.push(text.slice(cursor, start));
    }
    segments.push(
      <mark key={`${keyPrefix}-${item.id}-${start}`} className={`user-hl ${COLOR_CLASS_MAP[item.color]}`}>
        {text.slice(start, item.end)}
      </mark>,
    );
    cursor = item.end;
  }

  if (cursor < text.length) {
    segments.push(text.slice(cursor));
  }

  return segments;
}

export function PdfHighlighterPanel({
  heading,
  pages,
  bullets,
  autoKeySentences,
  highlights,
  onAddHighlight,
  onDeleteHighlight,
  onClearHighlights,
}: PdfHighlighterPanelProps) {
  const [selectedColor, setSelectedColor] = useState<HighlightColor>("yellow");
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, PdfHighlight[]>();
    for (const hl of highlights) {
      const list = map.get(hl.page) ?? [];
      list.push(hl);
      map.set(hl.page, list);
    }
    return map;
  }, [highlights]);

  const highlightedTextSet = useMemo(() => {
    return new Set(highlights.map((hl) => `${hl.page}::${hl.text.trim().toLowerCase()}`));
  }, [highlights]);

  function captureSelection(pageNumber: number) {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) {
      setPendingSelection(null);
      return;
    }

    const selectedText = selection.toString().replace(/\s+/g, " ").trim();
    if (selectedText.length < 3) {
      setPendingSelection(null);
      return;
    }

    const pageEl = pageRefs.current.get(pageNumber);
    if (!pageEl) {
      setPendingSelection({ page: pageNumber, text: selectedText });
      return;
    }

    const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    if (!range || !pageEl.contains(range.commonAncestorContainer)) {
      return;
    }

    setPendingSelection({
      page: pageNumber,
      text: selectedText,
    });
  }

  function applyPendingSelection() {
    if (!pendingSelection) return;
    onAddHighlight({
      page: pendingSelection.page,
      text: pendingSelection.text,
      color: selectedColor,
      ...(pendingSelection.startOffset !== undefined ? { startOffset: pendingSelection.startOffset } : {}),
      ...(pendingSelection.endOffset !== undefined ? { endOffset: pendingSelection.endOffset } : {}),
    });
    setPendingSelection(null);
    window.getSelection()?.removeAllRanges();
  }

  function handleSentenceClick(pageNumber: number, sentence: string) {
    const key = `${pageNumber}::${sentence.trim().toLowerCase()}`;
    if (highlightedTextSet.has(key)) return;
    onAddHighlight({
      page: pageNumber,
      text: sentence.trim(),
      color: selectedColor,
    });
  }

  return (
    <div className="study-panel pb-24">
      <div className="section-heading">
        <div className="min-w-0">
          <h3>PDF highlighter</h3>
          <p>Select any text or click a key sentence to save multiple highlights.</p>
        </div>
        <span className="progress-copy">
          <Highlighter aria-hidden="true" size={15} /> {highlights.length}{" "}
          {highlights.length === 1 ? "highlight" : "highlights"}
        </span>
      </div>

      <div className="highlighter-layout">
        <div className="pdf-heading flex-wrap">
          <span className="inline-flex items-center gap-2 min-w-0 break-words">
            <FileText aria-hidden="true" size={17} className="shrink-0" />
            <span className="min-w-0 break-words">{heading}</span>
          </span>

          <div className="highlighter-toolbar">
            <div className="color-picker" role="group" aria-label="Highlight color">
              {HIGHLIGHT_COLORS.map((color) => (
                <button
                  key={color.id}
                  type="button"
                  className={`color-swatch ${color.swatchClass}`}
                  data-selected={selectedColor === color.id}
                  aria-label={`${color.label} highlight color`}
                  aria-pressed={selectedColor === color.id}
                  onClick={() => setSelectedColor(color.id)}
                />
              ))}
            </div>

            {pendingSelection ? (
              <Button type="button" size="sm" onClick={applyPendingSelection}>
                <Plus aria-hidden="true" /> Highlight selection
              </Button>
            ) : null}

            {highlights.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onClearHighlights}
              >
                <Trash2 aria-hidden="true" /> Clear all highlights
              </Button>
            ) : null}
          </div>
        </div>

        {pendingSelection ? (
          <div className="selection-banner" role="status">
            <span className="min-w-0 break-words">
              Ready to highlight on page {pendingSelection.page}: &ldquo;{pendingSelection.text.slice(0, 80)}
              {pendingSelection.text.length > 80 ? "…" : ""}&rdquo;
            </span>
          </div>
        ) : null}

        {bullets.length > 0 ? (
          <div className="key-points-box">
            <span className="field-label">Quick key points</span>
            <ul className="key-points" aria-label="Quick points">
              {bullets.map((bullet, index) => (
                <li key={`${index}-${bullet}`} className="break-words">
                  {bullet}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="highlighter-grid">
          <div className="pdf-pages-column min-w-0">
            {pages.length > 0 ? (
              pages.map((page) => {
                const pageHighlights = highlightsByPage.get(page.page) ?? [];
                const sentences = sentenceList(page.text);
                return (
                  <div
                    key={page.page}
                    className="pdf-page-card"
                    ref={(el) => {
                      if (el) pageRefs.current.set(page.page, el);
                      else pageRefs.current.delete(page.page);
                    }}
                    onMouseUp={() => captureSelection(page.page)}
                    onTouchEnd={() => captureSelection(page.page)}
                  >
                    <div className="pdf-page-badge">Page {page.page}</div>
                    <div className="pdf-text">
                      {sentences.length > 0 ? (
                        sentences.map((sentence, idx) => {
                          const isAutoKey = autoKeySentences.includes(sentence);
                          const isSaved = highlightedTextSet.has(
                            `${page.page}::${sentence.trim().toLowerCase()}`,
                          );
                          return (
                            <p
                              key={`${page.page}-${idx}`}
                              className={`pdf-sentence ${isAutoKey ? "pdf-sentence-key" : ""}`}
                              data-saved={isSaved}
                              title="Select text or click to highlight this sentence"
                              onDoubleClick={() => handleSentenceClick(page.page, sentence)}
                            >
                              {pageHighlights.length > 0
                                ? renderTextWithHighlights(sentence, pageHighlights, `p${page.page}-s${idx}`)
                                : isAutoKey
                                  ? <mark className="auto-hl">{sentence}</mark>
                                  : sentence}
                            </p>
                          );
                        })
                      ) : (
                        <p className="whitespace-pre-wrap break-words">
                          {renderTextWithHighlights(page.text, pageHighlights, `p${page.page}-raw`)}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="timer-hint">Add some notes above or upload a PDF to highlight key ideas.</p>
            )}
          </div>

          <aside className="saved-highlights-column min-w-0" aria-label="Saved highlights">
            <div className="saved-highlights-header">
              <h4>Saved highlights ({highlights.length})</h4>
              <p>Double-click a sentence or drag-select text to add one.</p>
            </div>
            {highlights.length === 0 ? (
              <p className="saved-highlights-empty">
                No saved highlights yet. Pick a color above and highlight your favorite facts!
              </p>
            ) : (
              <ul className="saved-highlights-list">
                {highlights.map((hl) => (
                  <li key={hl.id} className="saved-highlight-item min-w-0">
                    <span className={`saved-hl-dot ${COLOR_CLASS_MAP[hl.color]}`} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <span className="saved-hl-page">Page {hl.page}</span>
                      <p className="saved-hl-text break-words">{hl.text}</p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0 h-8 w-8 text-muted-foreground hover:text-destructive"
                      aria-label={`Delete highlight from page ${hl.page}`}
                      onClick={() => onDeleteHighlight(hl.id)}
                    >
                      <Trash2 aria-hidden="true" size={15} />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
