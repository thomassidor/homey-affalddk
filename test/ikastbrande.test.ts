/** Ikast-Brande holiday stars and the extra restaffald container (upstream #490/#491). */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { GarbageCollection } from '../lib/affalddk/collection';
import { cleanFractionString, getGarbageTypes } from '../lib/affalddk/fractions';
import { IkastBrandeAPI, nextUpcomingDayMonth } from '../lib/affalddk/providers/scrapers';
import { fractionSummaries, nextPickup } from '../lib/affalddk/summary';

const FIX = path.join(__dirname, 'fixtures');
const TODAY = '2026-12-11';

describe('Ikast-Brande dates', () => {
  it.each([
    ['plain', TODAY, '22-12, 7-1, 21-1', '2026-12-22'],
    ['one-star', TODAY, '22-12*, 7-1, 21-1', '2026-12-22'],
    ['two-stars', TODAY, '22-12**', '2026-12-22'],
    ['four-stars', TODAY, '20-12**** , 12-1, 2-2', '2026-12-20'],
    ['spaced-stars', TODAY, ' 22-12 *  , 7-1 ', '2026-12-22'],
    ['same-day', TODAY, '11-12*', '2026-12-11'],
    ['next-year', TODAY, '7-1, 21-1', '2027-01-07'],
    ['unsorted', TODAY, '21-1, 7-1, 22-12*', '2026-12-22'],
    ['empty-separators', TODAY, ' , 22-12*, , ', '2026-12-22'],
    ['leap-day-next-year', '2027-12-11', '29-2*', '2028-02-29'],
    ['leap-day-current-year', '2028-02-28', '29-2**', '2028-02-29'],
  ])('%s', (_name, today, dates, expected) => {
    expect(nextUpcomingDayMonth(dates, today)).toBe(expected);
  });

  it.each(['***', '', '   ', ', , '])('unreadable %j gives no date', (dates) => {
    expect(nextUpcomingDayMonth(dates, TODAY)).toBeNull();
  });

  it('an unreadable part keeps the others', () => {
    expect(nextUpcomingDayMonth('unreadable, 7-1', TODAY)).toBe('2027-01-07');
  });
});

describe('Ikast-Brande fractions', () => {
  it.each([
    '240 L Enkeltbeholder - Ekstra - Restaffald ( Vis vejninger )',
    '240 L Enkeltbeholder - Ekstra - Restaffald',
    'Skelordning 240 L Enkeltbeholder - Ekstra - Restaffald ( Vis vejninger )',
    '240 L Enkeltbeholder  -  Ekstra  -  Restaffald ( Vis vejninger )',
  ])('extra restaffald: %s', (material) => {
    expect(cleanFractionString(material)[0]).toBe('enkeltbeholder - restaffald');
    expect(getGarbageTypes(material, 'Ikast-Brande')).toEqual(['restaffald']);
  });

  it('an extra recycling container is not residual waste', () => {
    expect(getGarbageTypes('240 L Dobbelt Genbrugsbeholder - Ekstra', 'Ikast-Brande')).toEqual(['plastmdkglasmetal']);
  });
});

describe('Ikast-Brande table', () => {
  const gc = new GarbageCollection('Ikast-Brande', { today: () => TODAY });
  const api = gc.api as IkastBrandeAPI;
  const table = (f: string) => api.parseTable(fs.readFileSync(path.join(FIX, f), 'utf8'));

  it('reads starred dates and the extra restaffald row', () => {
    expect(table('ikastbrande_1.data')).toEqual([
      { Materiel: '240 L Dobbelt Genbrugsbeholder - Ekstra', 'Tømningsdag': '2026-12-20' },
      { Materiel: '240 L Dobbeltbeholder Mad og Rest ( Vis vejninger )', 'Tømningsdag': '2026-12-22' },
      { Materiel: '240 L Enkeltbeholder - Ekstra - Restaffald ( Vis vejninger )', 'Tømningsdag': '2026-12-22' },
      { Materiel: '240 L Genbrugsbeholder, genbrugsplads, miljøøer m.v.', 'Tømningsdag': '2026-12-20' },
    ]);
    expect(table('ikastbrande_2.data')).toEqual([
      { Materiel: 'Skelordning 240 L Dobbeltbeholder - Mad og Rest ( Vis vejninger )', 'Tømningsdag': '2026-12-21' },
      { Materiel: 'Skelordning 240 L Enkeltbeholder - Ekstra - Restaffald ( Vis vejninger )', 'Tømningsdag': '2026-12-21' },
      { Materiel: 'Skelordning 240 L Genbrugsbeholder, genbrugsplads, miljøøer m.v.', 'Tømningsdag': '2026-12-21' },
    ]);
  });

  it('the extra restaffald container reaches the summaries', () => {
    const events = gc.normalize(api.parse(table('ikastbrande_2.data')), 'test-address');
    const summaries = Object.fromEntries(fractionSummaries(events, TODAY).map((s) => [s.key, s]));
    expect(Object.keys(summaries).sort()).toEqual(['plastmdkglasmetal', 'restaffald', 'restaffaldmadaffald']);
    expect(summaries.restaffald.date).toBe('2026-12-21');
    expect(summaries.restaffald.description).toBe('Skelordning 240 L Enkeltbeholder - Ekstra - Restaffald ( Vis vejninger )');
    const next = nextPickup(events, { today: TODAY, hour: 0, dynamicIcon: true });
    expect(next?.date).toBe('2026-12-21');
    expect(next?.keys).toEqual(['plastmdkglasmetal', 'restaffald', 'restaffaldmadaffald']);
  });
});
