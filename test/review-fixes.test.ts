/** Regressions: New Year in Herning, the switch hour, all provider dates, tokens, PDF years, HTTP. */
import fs from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { GarbageCollection } from '../lib/affalddk/collection';
import { AffaldDKNoConnection } from '../lib/affalddk/errors';
import { HttpClient } from '../lib/affalddk/http';
import { ProvasAPI } from '../lib/affalddk/providers/misc-json';
import { AffaldOnlinePdfAPI, AffaldWebAPI } from '../lib/affalddk/providers/scrapers';
import { nextPickup } from '../lib/affalddk/summary';

const tz = 'Europe/Copenhagen';
const fixture = (f: string) => fs.readFileSync(path.join(__dirname, 'fixtures', f));

function client(fetchImpl: (url: string, init: RequestInit) => Promise<Response>): HttpClient {
  const c = new HttpClient(fetchImpl);
  c.retryDelayMs = 0;
  return c;
}

describe('Herning around New Year', () => {
  const dates = (today: string, day: string, info: string) => {
    const api = new AffaldWebAPI(657, { http: new HttpClient(), tz, today: () => today });
    return api.parse([{ fraction: 'Restaffald', day, weeks: api.getWeeks(info) }]).map((p) => p.date);
  };

  it('finds the next even week across weeks 53 and 1', () => {
    for (const today of ['2026-12-22', '2026-12-28', '2027-01-04', '2027-01-11']) {
      expect(dates(today, 'Mandag', 'Lige uger')).toEqual(['2027-01-11']);
    }
    expect(dates('2026-12-22', 'Mandag', 'Ulige uger')).toEqual(['2026-12-28']);
  });

  it('puts week numbers in the right year', () => {
    expect(dates('2026-12-28', 'Mandag', 'Ugenumre: 53,2')).toEqual(['2026-12-28', '2027-01-11']);
    expect(dates('2027-01-01', 'Mandag', 'Ugenumre: 2,4')).toEqual(['2027-01-11', '2027-01-25']); // week 53 of 2026
    expect(dates('2025-12-30', 'Mandag', 'Ugenumre: 2,4')).toEqual(['2026-01-05', '2026-01-19']); // week 1 of 2026
  });
});

it('next pickup switches from the switch hour on, not a minute after', () => {
  const events = [{ date: '2026-12-22', key: 'pap', description: '' }, { date: '2026-12-29', key: 'glas', description: '' }];
  expect(nextPickup(events, { today: '2026-12-22', hour: 14 })!.date).toBe('2026-12-22');
  expect(nextPickup(events, { today: '2026-12-22', hour: 15 })!.date).toBe('2026-12-29');
});

it('keeps all dates the provider lists', () => {
  const raw = JSON.parse(fixture('openexp.data').toString('utf8'));
  const gc = new GarbageCollection('Holstebro', { today: () => '2025-05-20' });
  const listed = raw.collections.flatMap((c: any) => c.dates).filter((d: string) => d.slice(0, 10) >= '2025-05-20');
  expect(gc.api.parse(raw)).toHaveLength(listed.length);
  expect(listed.length).toBeGreaterThan(6);
});

describe('Provas token', () => {
  const setup = (accept: (token: string) => boolean) => {
    const seen = { logins: 0 };
    const c = client(async (url, init) => {
      if (url.endsWith('/login')) { seen.logins++; return new Response(JSON.stringify({ token: `t${seen.logins}` })); }
      if (init.method === 'OPTIONS') return new Response('');
      const ok = accept((init.headers as Record<string, string>)['X-API-Key']);
      return ok ? new Response('[]') : new Response('', { status: 401 });
    });
    return { seen, api: new ProvasAPI(510, { http: c, tz, today: () => '2026-12-22' }) };
  };

  it('logs in again when the token has expired', async () => {
    let valid = 't1';
    const { seen, api } = setup((t) => t === valid);
    await api.fetchRaw('1');
    valid = 't2';
    expect(await api.fetchRaw('1')).toEqual([]);
    expect(seen.logins).toBe(2);
  });

  it('gives up when a fresh token is rejected too', async () => {
    const { seen, api } = setup(() => false);
    await expect(api.fetchRaw('1')).rejects.toMatchObject({ status: 401 });
    expect(seen.logins).toBe(1);
  });
});

describe('affaldonline PDF: one year failing', () => {
  const pdf = fixture('soroe_raadhus_2026.pdf');
  const setup = (answer: (year: string) => Response) => {
    const now = { today: '2026-01-02' };
    const c = client(async (url) => (url.includes('showInfo.php')
      ? new Response("<a href='showToemCal.php?id=1'>PDF</a>")
      : answer(new URL(url).searchParams.get('year')!)));
    const api = new AffaldOnlinePdfAPI('soroe', { http: c, tz, today: () => now.today });
    api.warn = () => {};
    return { api, now };
  };

  it("an unreadable PDF for next year leaves this year's pickups", async () => {
    const { api } = setup(() => new Response(pdf)); // 2026's PDF for 2027 too: weekday mismatch
    const rows = await api.fetchRaw('1');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r['Tømningsdag']!.startsWith('2026-'))).toBe(true);
  });

  it("this year's failed download is an error, or the last good copy", async () => {
    let down = true;
    const { api, now } = setup((year) => (year !== '2026' ? new Response('', { status: 404 })
      : down ? new Response('', { status: 500 }) : new Response(pdf)));
    await expect(api.fetchRaw('1')).rejects.toBeInstanceOf(AffaldDKNoConnection);
    down = false;
    const rows = await api.fetchRaw('1');
    down = true;
    now.today = '2026-02-02'; // cache is older than 7 days
    expect(await api.fetchRaw('1')).toEqual(rows);
  });
});

describe('HttpClient', () => {
  it('retries the preflight and reports its failure as no connection', async () => {
    let calls = 0;
    const flaky = client(async (_url, init) => {
      if (init.method === 'OPTIONS' && ++calls < 3) throw new TypeError('fetch failed');
      return new Response('{"ok":true}');
    });
    expect(await flaky.get('https://x.test/', { preHeaders: { a: 'b' } })).toEqual({ ok: true });
    expect(calls).toBe(3);
    const down = client(async () => { throw new TypeError('fetch failed'); });
    await expect(down.get('https://x.test/', { preHeaders: { a: 'b' } })).rejects.toBeInstanceOf(AffaldDKNoConnection);
  });

  it('times out when the body stalls', async () => {
    const server = http.createServer((_req, res) => { res.writeHead(200); res.write('{'); });
    await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
    try {
      const c = new HttpClient();
      c.retryDelayMs = 0;
      c.timeoutMs = 50;
      await expect(c.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)).rejects.toBeInstanceOf(AffaldDKNoConnection);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
