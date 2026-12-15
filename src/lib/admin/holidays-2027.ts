import type { HolidayRow } from "./holidays";

/**
 * Malaysian public holidays for 2027 that apply to the Kuala Lumpur office: all-states days, plus Selangor and Kuala Lumpur days.
 *
 * Official source: Bahagian Kabinet, Perlembagaan dan Perhubungan Antara Kerajaan,
 * Jabatan Perdana Menteri, "Hari Kelepasan Am 2027":
 *   https://www.kabinet.gov.my/hari-kelepasan-am/   (PDF: https://www.kabinet.gov.my/storage/2026/08/HKA_2027.pdf)
 * That site refused automated access when this list was made, so the dates were read from the page that reproduces the
 * official table (https://ecentral.my/cuti-umum-2027/) and kept only where a second source agrees
 * (https://www.officeholidays.com/countries/malaysia/selangor/2027).
 *
 * Left out because the sources disagree: Deepavali (28 or 29 Oct) and Federal Territory Day (30 Jan or 1 Feb).
 * An administrator adds those once confirmed. Replacement days (e.g. 8 Feb, 8 Jun, 16 Aug) are not in the official table.
 */
const KL_SEL = (date: string, name: string): HolidayRow[] => [
  { date, name, scope: "Selangor" },
  { date, name, scope: "Kuala Lumpur" },
];
const ALL = (date: string, name: string): HolidayRow => ({ date, name, scope: "National" });

export const HOLIDAYS_2027: HolidayRow[] = [
  ...KL_SEL("2027-01-01", "New Year's Day"),
  ...KL_SEL("2027-01-22", "Thaipusam"),
  ALL("2027-02-06", "Chinese New Year"),
  ALL("2027-02-07", "Chinese New Year (second day)"),
  ...KL_SEL("2027-02-24", "Nuzul Al-Quran"),
  ALL("2027-03-10", "Hari Raya Aidilfitri"),
  ALL("2027-03-11", "Hari Raya Aidilfitri (second day)"),
  ALL("2027-05-01", "Labour Day"),
  ALL("2027-05-17", "Hari Raya Haji"),
  ALL("2027-05-20", "Wesak Day"),
  ALL("2027-06-06", "Awal Muharram"),
  ALL("2027-06-07", "Birthday of the Yang di-Pertuan Agong"),
  ALL("2027-08-15", "Maulidur Rasul"),
  ALL("2027-08-31", "National Day"),
  ALL("2027-09-16", "Malaysia Day"),
  { date: "2027-12-11", name: "Birthday of the Sultan of Selangor", scope: "Selangor" },
  ALL("2027-12-25", "Christmas Day"),
];
