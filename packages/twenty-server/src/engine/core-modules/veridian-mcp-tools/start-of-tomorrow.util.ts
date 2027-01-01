import { Temporal } from 'temporal-polyfill';

const FALLBACK_TIME_ZONE = 'Europe/Paris';

// A member who never chose a time zone carries « system »: only their browser knows it, the server takes ours.
export const startOfTomorrow = (now: Date, timeZone?: string | null): Date => {
  const instant = Temporal.Instant.fromEpochMilliseconds(now.getTime());
  const at = (zone: string) => instant.toZonedDateTimeISO(zone);
  let local: Temporal.ZonedDateTime;

  try {
    local = at(timeZone || FALLBACK_TIME_ZONE);
  } catch {
    local = at(FALLBACK_TIME_ZONE);
  }

  return new Date(local.startOfDay().add({ days: 1 }).epochMilliseconds);
};
