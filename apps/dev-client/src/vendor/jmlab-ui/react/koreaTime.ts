// One way to write a time on every screen: Korea time, 24-hour clock (2027-01-02).
// The year is written only for another year more than half a year away, so early
// January still reads 12월 29일.
//   list      방금 · 12분 전 · 02:26 · 어제 · 12월 29일 · 2025년 3월 2일
//   date+time 1월 2일 14:05 · 2025년 3월 2일 14:05
// SeedDock and Maigret are static pages and keep the same words in their app.js.

export type TimeInput = number | string | Date;

const PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

interface KoreaParts { year: string; month: string; day: string; clock: string; key: string; ms: number }

function koreaParts(value: TimeInput): KoreaParts | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const part = Object.fromEntries(PARTS.formatToParts(date).map((item) => [item.type, item.value]));
  const month = String(Number(part.month)), day = String(Number(part.day));
  return {year: part.year!, month, day, clock: `${part.hour}:${part.minute}`, key: `${part.year}-${month}-${day}`, ms: date.getTime()};
}

const HALF_YEAR = 183 * 86_400_000;

const dayText = (at: KoreaParts, now: TimeInput) => {
  const day = `${at.month}월 ${at.day}일`;
  const near = Math.abs(new Date(now).getTime() - at.ms) < HALF_YEAR;
  return near || at.year === koreaParts(now)?.year ? day : `${at.year}년 ${day}`;
};

/** "14:05" in Korea; an unreadable value gives ''. */
export function koreaClock(value: TimeInput): string {
  return koreaParts(value)?.clock ?? '';
}

/** "12월 29일", with the year when it is far from now. */
export function koreaDate(value: TimeInput, now: TimeInput = Date.now()): string {
  const at = koreaParts(value);
  return at ? dayText(at, now) : '';
}

/** "12월 29일 14:05", with the year when it is far from now. */
export function koreaDateTime(value: TimeInput, now: TimeInput = Date.now()): string {
  const at = koreaParts(value);
  return at ? `${dayText(at, now)} ${at.clock}` : '';
}

/** A row's time: 방금 · N분 전 · 02:26 today · 어제 · 12월 29일. */
export function koreaListTime(value: TimeInput, now: TimeInput = Date.now()): string {
  const at = koreaParts(value);
  if (!at) return '';
  const nowMs = new Date(now).getTime();
  const minutes = Math.floor((nowMs - new Date(value).getTime()) / 60_000);
  if (minutes >= -1 && minutes < 1) return '방금';
  if (minutes >= 1 && minutes < 60) return `${minutes}분 전`;
  if (at.key === koreaParts(nowMs)?.key) return at.clock;
  if (at.key === koreaParts(nowMs - 86_400_000)?.key) return '어제';
  return dayText(at, nowMs);
}
