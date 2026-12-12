import { describe, expect, it } from 'vitest';
import type { PickupEvent } from '../lib/affalddk';
import { buildIcal, escapeText, foldLine, ICAL_ALARMS, icalTokenFromPath } from '../lib/ical';

const names: Record<string, string> = { restaffaldmadaffald: 'Rest- og madaffald', papir: 'Papir', glas: 'Glas' };
const opts = {
  calendarName: 'Affaldstømning: Bygaden 3, 4040 Jyllinge',
  uidBase: 'abc123',
  name: (k: string) => names[k] ?? k,
  now: new Date('2026-12-12T08:30:00.123Z'),
};
const events: PickupEvent[] = [
  { date: '2026-12-18', key: 'papir', description: 'Papir' },
  { date: '2026-12-15', key: 'restaffaldmadaffald', description: 'Rest/mad 240 l' },
  { date: '2026-12-15', key: 'restaffaldmadaffald', description: 'Rest/mad 140 l' },
  { date: '2026-12-31', key: 'glas', description: 'Glas, metal' },
];

const unfold = (ics: string) => ics.replace(/\r\n /g, '');
const vevents = (ics: string) => unfold(ics).split('BEGIN:VEVENT').slice(1);

describe('buildIcal', () => {
  const ics = buildIcal(events, opts);

  it('is a CRLF calendar with a name', () => {
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/\n/);
    expect(unfold(ics)).toContain('X-WR-CALNAME:Affaldstømning: Bygaden 3\\, 4040 Jyllinge');
  });

  it('has one all-day event per waste type and day, sorted by date', () => {
    const evs = vevents(ics);
    expect(evs).toHaveLength(3);
    expect(evs[0]).toContain('DTSTART;VALUE=DATE:20261215\r\nDTEND;VALUE=DATE:20261216');
    expect(evs[0]).toContain('SUMMARY:Rest- og madaffald');
    expect(evs[0]).toContain('DESCRIPTION:Rest/mad 240 l | Rest/mad 140 l');
    expect(evs[0]).toContain('UID:20261215-restaffaldmadaffald-abc123@affalddk.homey');
    expect(evs[0]).toContain('DTSTAMP:20261212T083000Z');
    expect(evs[2]).toContain('DTEND;VALUE=DATE:20270101');
  });

  it('leaves out a description that only repeats the summary, and escapes others', () => {
    expect(vevents(ics)[1]).not.toContain('DESCRIPTION');
    expect(vevents(ics)[2]).toContain('DESCRIPTION:Glas\\, metal');
  });

  it('adds no alarm unless asked', () => {
    expect(ics).not.toContain('VALARM');
    const withAlarm = buildIcal(events, { ...opts, alarm: ICAL_ALARMS.day_before_18 });
    expect(vevents(withAlarm)[0]).toContain('BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Rest- og madaffald\r\nTRIGGER;RELATED=START:-PT6H\r\nEND:VALARM');
  });

  it('gives the same UIDs on every build, so calendars update events instead of duplicating them', () => {
    const uids = (s: string) => s.match(/^UID:.*$/gm);
    expect(uids(buildIcal([...events].reverse(), { ...opts, now: new Date() }))).toEqual(uids(ics));
  });

  it('is an empty calendar without pickups', () => {
    expect(buildIcal([], opts)).not.toContain('VEVENT');
  });
});

describe('escapeText / foldLine', () => {
  it('escapes backslash, semicolon, comma and newlines', () => {
    expect(escapeText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
  });

  it('folds at 75 octets without splitting a character', () => {
    const line = `SUMMARY:${'æ'.repeat(60)}`;
    const folded = foldLine(line);
    for (const part of folded.split('\r\n')) expect(Buffer.byteLength(part)).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(line);
    expect(foldLine('SHORT:x')).toBe('SHORT:x');
  });
});

describe('icalTokenFromPath', () => {
  const token = 'd74582661f2d5171bd7e20be0f94e58d';
  it('reads the token from the feed path, with or without .ics or a query', () => {
    expect(icalTokenFromPath(`/ical/${token}.ics`)).toBe(token);
    expect(icalTokenFromPath(`/ical/${token}`)).toBe(token);
    expect(icalTokenFromPath(`/ical/${token.toUpperCase()}.ics?x=1`)).toBe(token);
  });
  it('rejects anything else', () => {
    for (const url of [undefined, '/', '/ical/', `/ical/${token}x.ics`, '/ical/short.ics', `/other/${token}.ics`, `/ical/${token}.ics/..`]) {
      expect(icalTokenFromPath(url)).toBeNull();
    }
  });
});
