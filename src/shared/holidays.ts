/**
 * Public holidays in Vietnam, with the official days off around them. Dates
 * for 2027: the Ministry of Home Affairs notice on Tết and National Day, and
 * the Labour Code as amended on 21 November 2026 (27 July and 24 November).
 * Add a year here when the government publishes it.
 */
const TET = "Lunar New Year (Tết Nguyên đán)";
const HOLIDAYS: Record<string, string> = {
  "2027-01-01": "New Year's Day (Tết Dương lịch)",
  "2027-02-04": TET,
  "2027-02-05": TET,
  "2027-02-06": TET,
  "2027-02-07": TET,
  "2027-02-08": TET,
  "2027-02-09": TET,
  "2027-02-10": TET,
  "2027-04-16": "Hùng Kings' Festival (Giỗ Tổ Hùng Vương)",
  "2027-04-30": "Reunification Day (Ngày Chiến thắng)",
  "2027-05-01": "Labour Day (Quốc tế Lao động)",
  "2027-05-03": "Labour Day, day off in lieu (nghỉ bù 1/5)",
  "2027-07-27": "War Invalids and Martyrs' Day (Ngày Thương binh - Liệt sĩ)",
  "2027-09-02": "National Day (Quốc khánh)",
  "2027-09-03": "National Day (Quốc khánh)",
  "2027-11-24": "Vietnam Culture Day (Ngày Văn hóa Việt Nam)",
};

/**
 * Places known to open on holidays: their opening_hours_note in
 * data/places.json says so, or they are streets, squares and parks open 24/7.
 * Their holiday hours cover the weekly hours, so the validator's rule holds.
 */
const OPEN = new Set(
  (
    "p004 p006 p007 p011 p013 p014 p023 p048 p049 p050 p051 p067 p072 p073 p078 p108 " +
    "p016 p017 p020 p024 p039 p042 p043"
  ).split(" "),
);
/** The note covers holidays, but not Tết, when far more places close. */
const NOT_AT_TET = new Set(
  "p006 p007 p011 p014 p051 p067 p073 p078".split(" "),
);

export const holidayOn = (date: string): string | null =>
  Object.hasOwn(HOLIDAYS, date) ? HOLIDAYS[date] : null;

export const openOnHoliday = (placeId: string, date: string): boolean =>
  OPEN.has(placeId) && !(holidayOn(date) === TET && NOT_AT_TET.has(placeId));

/** For a stop on a holiday at a place we know nothing about that day. */
export function holidayNotice(placeId: string, date: string): string | null {
  const holiday = holidayOn(date);
  return holiday && !openOnHoliday(placeId, date)
    ? `${holiday}: opening hours that day are not confirmed. Check with the place before you go.`
    : null;
}

/** The holidays among these dates, by date. */
export const holidaysIn = (dates: string[]): Record<string, string> =>
  Object.fromEntries(
    dates.flatMap((date) => {
      const holiday = holidayOn(date);
      return holiday ? [[date, holiday]] : [];
    }),
  );

/** Puts places known to open on every holiday of the trip first. */
export function openFirst<T extends { id: string }>(
  places: T[],
  dates: string[],
): T[] {
  const holidays = Object.keys(holidaysIn(dates));
  if (!holidays.length) return places;
  const known = (p: T) => holidays.every((date) => openOnHoliday(p.id, date));
  return [...places.filter(known), ...places.filter((p) => !known(p))];
}
