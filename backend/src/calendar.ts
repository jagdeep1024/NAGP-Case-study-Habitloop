import { Temporal } from '@js-temporal/polyfill';

export function localDate(instant: string | Date, zone: string) {
  return Temporal.Instant.from(instant instanceof Date ? instant.toISOString() : instant)
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .toString();
}
export const datePlus = (date: string, days: number) =>
  Temporal.PlainDate.from(date).add({ days }).toString();
export const dayOfWeek = (date: string) => Temporal.PlainDate.from(date).dayOfWeek;
export const today = (zone: string) => localDate(new Date(), zone);
export function instantAt(date: string, clock: string, zone: string) {
  return Temporal.PlainDateTime.from(`${date}T${clock}`).toZonedDateTime(zone).toInstant().toString();
}
export function validZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
