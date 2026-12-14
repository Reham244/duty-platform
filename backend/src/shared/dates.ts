const pad = (n: number): string => String(n).padStart(2, "0");

// A date as 2026-10-07, using the server's own calendar day (not UTC).
export const localDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const todayIso = (): string => localDate(new Date());

export const addDays = (iso: string, n: number): string => {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + n);
  return localDate(d);
};

// 0 = Sunday ... 6 = Saturday, as in the database.
export const weekdayOf = (iso: string): number => new Date(iso + "T12:00:00").getDay();

// Every date from `from` to `to`, at most 400 of them.
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

// "12:35" becomes 755 (minutes since midnight).
export function minutes(time: string): number {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return h * 60 + m;
}

export const isDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value);
export const isTime = (value: string): boolean => /^\d{2}:\d{2}$/.test(value);
