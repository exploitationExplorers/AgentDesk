const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
function words(text: string) {
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

// Bound the alignment table for long model replies. Keep the full text on both sides.
export function changedWords(before: string, after: string) {
  const a = words(before),
    b = words(after);
  const changes = [new Set<number>(), new Set<number>()] as const;
  let start = 0,
    endA = a.length,
    endB = b.length;
  while (start < endA && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const width = endB - start + 1;
  const size = (endA - start + 1) * width;
  const lengths = new Uint16Array(size <= 300000 ? size : 0);
  if (lengths.length) {
    for (let i = endA - 1; i >= start; i--)
      for (let j = endB - 1; j >= start; j--) {
        const k = (i - start) * width + j - start;
        lengths[k] =
          a[i] === b[j]
            ? 1 + lengths[k + width + 1]!
            : Math.max(lengths[k + width]!, lengths[k + 1]!);
      }
  }
  let i = start,
    j = start;
  while (i < endA || j < endB) {
    const k = (i - start) * width + j - start;
    if (i < endA && j < endB && a[i] === b[j]) {
      i++;
      j++;
    } else if (
      j === endB ||
      (i < endA && (!lengths.length || lengths[k + width]! >= lengths[k + 1]!))
    )
      changes[0].add(i++);
    else changes[1].add(j++);
  }
  function groups(items: string[], indexes: Set<number>) {
    const segments: { text: string; changed: boolean }[] = [];
    items.forEach((word, index) => {
      const last = segments.at(-1),
        changed = indexes.has(index);
      if (last && last.changed === changed) last.text += word;
      else segments.push({ text: word, changed });
    });
    return segments;
  }
  return [groups(a, changes[0]), groups(b, changes[1])] as const;
}
