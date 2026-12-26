function matchField(field: string, value: number, min: number, max: number): boolean {
  const trimmed = field.trim();
  if (!trimmed) return false;
  for (const part of trimmed.split(",")) {
    const token = part.trim();
    if (token === "*") return true;
    if (token.startsWith("*/")) {
      const step = Number(token.slice(2));
      if (Number.isInteger(step) && step > 0 && (value - min) % step === 0) return true;
      continue;
    }
    const rangeStep = token.split("/");
    const range = rangeStep[0] ?? "";
    const step = rangeStep[1] ? Number(rangeStep[1]) : 1;
    if (!Number.isInteger(step) || step <= 0) continue;
    if (range.includes("-")) {
      const [startRaw, endRaw] = range.split("-");
      const start = Number(startRaw);
      const end = Number(endRaw);
      if (
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        start >= min &&
        end <= max &&
        value >= start &&
        value <= end &&
        (value - start) % step === 0
      ) {
        return true;
      }
      continue;
    }
    const exact = Number(range);
    if (Number.isInteger(exact) && exact >= min && exact <= max && exact === value) return true;
  }
  return false;
}

/** Matches a standard 5-field cron expression (minute hour day month weekday) against a Date. */
export function matchesCronExpression(expression: string, date: Date): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minute, hour, day, month, weekday] = fields as [string, string, string, string, string];
  return (
    matchField(minute, date.getMinutes(), 0, 59) &&
    matchField(hour, date.getHours(), 0, 23) &&
    matchField(day, date.getDate(), 1, 31) &&
    matchField(month, date.getMonth() + 1, 1, 12) &&
    matchField(weekday, date.getDay(), 0, 6)
  );
}

export function cronMinuteBucket(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function validTeamCron(expression: string) {
  const fields = expression.trim().split(/\s+/);
  const bounds = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 6],
  ] as const;
  return (
    fields.length === bounds.length &&
    bounds.every(([min, max], i) =>
      fields[i]!.split(",").every((part) => {
        if (/^\*(?:\/[1-9]\d?)?$/.test(part)) return true;
        if (!/^\d{1,2}(?:-\d{1,2}(?:\/[1-9]\d?)?)?$/.test(part)) return false;
        const [start, end = start] = part.split("/")[0]!.split("-").map(Number);
        return start! >= min && end! <= max && start! <= end!;
      }),
    )
  );
}
