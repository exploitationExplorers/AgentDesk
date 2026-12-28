const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const singleHan = /^\p{Script=Han}$/u;

// ICU may split 球具 or 上传 into single characters. A lone 球 should not make
// every billiards policy outrank an exact semantic match.
export function knowledgeTerms(text: string, limit: number) {
  const words = new Set<string>();
  let previous = "";
  for (const { segment, isWordLike } of segmenter.segment(text.toLowerCase())) {
    if (isWordLike && singleHan.test(segment)) {
      if (previous) words.add(previous + segment);
      previous = segment;
    } else {
      previous = "";
      if (isWordLike) words.add(segment);
    }
    if (words.size >= limit) break;
  }
  if (!words.size && singleHan.test(text.trim())) words.add(text.trim());
  return [...words];
}
