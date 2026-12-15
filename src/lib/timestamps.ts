import { fmtDate } from "./dates";

const MALAYSIA_TIME = "Asia/Kuala_Lumpur";
const timeFormat = new Intl.DateTimeFormat("en-MY", {
  timeZone: MALAYSIA_TIME,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const reportFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: MALAYSIA_TIME,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** Human-readable event time, including the local date and time zone. */
export function fmtTimestamp(value: Date | null | undefined): string {
  return value ? `${fmtDate(value)}, ${timeFormat.format(value)} MYT` : "–";
}

/** Sortable timestamps for reports with seconds and an explicit UTC offset. */
export function reportTimestamp(value: Date | null | undefined): string {
  if (!value) return "";
  const parts = Object.fromEntries(reportFormat.formatToParts(value).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}+08:00`;
}
