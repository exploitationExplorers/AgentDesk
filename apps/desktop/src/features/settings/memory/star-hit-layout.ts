// Keep the rendered core and the pointer target together when different depths project onto one pixel.
export function separateProjectedStars<T extends { sx: number; sy: number }>(stars: T[]): T[] {
  const placed: T[] = [];
  const cells = new Map<string, T[]>();
  const spacing = 26;
  const occupied = (x: number, y: number) => {
    const col = Math.floor(x / spacing),
      row = Math.floor(y / spacing);
    for (let cx = col - 1; cx <= col + 1; cx++)
      for (let cy = row - 1; cy <= row + 1; cy++) {
        if (
          cells
            .get(cx + ":" + cy)
            ?.some((other) => Math.abs(x - other.sx) < spacing && Math.abs(y - other.sy) < spacing)
        )
          return true;
      }
    return false;
  };
  for (const star of stars) {
    let point = star;
    for (let attempt = 0; attempt < 32 && occupied(point.sx, point.sy); attempt++) {
      const angle = (attempt * Math.PI) / 4;
      const distance = (1 + Math.floor(attempt / 8)) * spacing;
      point = {
        ...star,
        sx: star.sx + Math.round(Math.cos(angle)) * distance,
        sy: star.sy + Math.round(Math.sin(angle)) * distance,
      };
    }
    const key = Math.floor(point.sx / spacing) + ":" + Math.floor(point.sy / spacing);
    const cell = cells.get(key) ?? [];
    cell.push(point);
    cells.set(key, cell);
    placed.push(point);
  }
  return placed;
}
