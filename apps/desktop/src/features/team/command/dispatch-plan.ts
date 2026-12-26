import type { DispatchBoard } from "@agentdesk/shared";
type Brief = DispatchBoard["briefs"][number];
export function suggest(question: string, briefs: Brief[]) {
  const terms = Array.from(
    new Intl.Segmenter(undefined, { granularity: "word" }).segment(question.toLowerCase()),
  )
    .filter((t) => t.isWordLike && t.segment.length >= 2)
    .map((t) => t.segment);
  const scores = briefs
    .map((brief) => ({
      brief,
      score: terms.reduce(
        (n, term) =>
          n +
          (brief.title.toLowerCase().includes(term)
            ? 3
            : brief.excerpt.toLowerCase().includes(term)
              ? 1
              : 0),
        0,
      ),
    }))
    .sort((a, b) => b.score - a.score);
  if (scores[0]?.score && scores[0].score !== scores[1]?.score) return scores[0].brief;
}
