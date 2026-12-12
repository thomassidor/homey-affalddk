/**
 * iCalendar (RFC 5545) feed of an address's pickups: one all-day event per waste type
 * and day, optionally with a reminder alarm. Pure, no Homey imports.
 */
import type { PickupEvent } from './affalddk';
import { addDays } from './affalddk';

export interface IcalOptions {
  /** Calendar name, e.g. "Affald: Bygaden 3, 4040 Jyllinge" */
  calendarName: string;
  /** Stable per-address id, used in the event UIDs */
  uidBase: string;
  /** Waste type key -> name in the user's language */
  name: (key: string) => string;
  /**
   * Alarm offset from the start of the pickup day (local midnight), as an RFC 5545
   * duration: "-PT6H" is the day before at 18:00, "PT7H" the day itself at 07:00.
   */
  alarm?: string;
  /** For DTSTAMP; defaults to now */
  now?: Date;
}

/**
 * The app's own web server for the feed, on the home network. Homey's app API can't
 * serve it (it sends every answer as JSON), and the app's files are read-only.
 */
export const ICAL_PORT = 8090;

/** The calendar link token in a request path ("/ical/<token>.ics"), or null. */
export function icalTokenFromPath(url: string | undefined): string | null {
  const m = /^\/ical\/([0-9a-f]{32})(?:\.ics)?(?:\?.*)?$/i.exec(url ?? '');
  return m ? m[1].toLowerCase() : null;
}

/** Alarm choices of the device setting `ical_alarm`. */
export const ICAL_ALARMS: Record<string, string> = {
  same_day_06: 'PT6H',
  same_day_07: 'PT7H',
  day_before_18: '-PT6H',
  day_before_20: '-PT4H',
};

/** Escape a TEXT value (RFC 5545 3.3.11). */
export function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Fold a content line at 75 octets, never splitting a UTF-8 character (RFC 5545 3.1). */
export function foldLine(line: string): string {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (bytes + n > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
      limit = 74; // continuation lines start with a space
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const compactDate = (d: string) => d.replace(/-/g, '');

function stamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function buildIcal(events: PickupEvent[], opts: IcalOptions): string {
  const dtstamp = stamp(opts.now ?? new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Affald DK//Homey//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(opts.calendarName)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT6H',
    'X-PUBLISHED-TTL:PT6H',
  ];

  // One event per waste type and day; a type listed twice on a day (two bins) becomes one event
  const byDayKey = new Map<string, { date: string; key: string; descriptions: string[] }>();
  for (const e of events) {
    const id = `${e.date}|${e.key}`;
    if (!byDayKey.has(id)) byDayKey.set(id, { date: e.date, key: e.key, descriptions: [] });
    const descs = byDayKey.get(id)!.descriptions;
    if (e.description && !descs.includes(e.description)) descs.push(e.description);
  }
  const sorted = [...byDayKey.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key.localeCompare(b.key)));

  for (const ev of sorted) {
    const summary = opts.name(ev.key);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${compactDate(ev.date)}-${ev.key}-${opts.uidBase}@affalddk.homey`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${compactDate(ev.date)}`,
      `DTEND;VALUE=DATE:${compactDate(addDays(ev.date, 1))}`,
      `SUMMARY:${escapeText(summary)}`,
    );
    if (ev.descriptions.length && ev.descriptions.join(' | ') !== summary) {
      lines.push(`DESCRIPTION:${escapeText(ev.descriptions.join(' | '))}`);
    }
    lines.push('TRANSP:TRANSPARENT');
    if (opts.alarm) {
      lines.push(
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `DESCRIPTION:${escapeText(summary)}`,
        `TRIGGER;RELATED=START:${opts.alarm}`,
        'END:VALARM',
      );
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
