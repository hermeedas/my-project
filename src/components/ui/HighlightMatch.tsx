import { getHighlightRanges } from "@/core/utils/persianSearch";

interface HighlightMatchProps {
  text: string;
  query: string;
  className?: string;
}

/**
 * Renders `text` with every substring matching `query` (Persian-robust)
 * wrapped in a <mark>. Uses only the existing accent color (#3b82f6) —
 * no new colors are introduced.
 */
export function HighlightMatch({ text, query, className }: HighlightMatchProps) {
  const ranges = getHighlightRanges(text, query);
  if (ranges.length === 0) return <>{text}</>;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  ranges.forEach(([start, end], i) => {
    if (start > cursor) {
      nodes.push(<span key={`t-${i}`}>{text.slice(cursor, start)}</span>);
    }
    nodes.push(
      <mark
        key={`m-${i}`}
        className={
          className ?? "rounded-[3px] bg-accent/15 px-0.5 font-semibold text-accent-bright"
        }
      >
        {text.slice(start, end)}
      </mark>
    );
    cursor = end;
  });

  if (cursor < text.length) {
    nodes.push(<span key="t-end">{text.slice(cursor)}</span>);
  }

  return <>{nodes}</>;
}
