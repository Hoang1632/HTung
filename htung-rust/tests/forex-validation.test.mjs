// REAL Unit Tests directly importing production src/core/forex/forexValidation.ts (P2-13)
// Run: node --test tests/forex-validation.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatEventTime,
  groupEventsByDay,
  normalizeForexResponse,
  validateCalendarEvents,
} from '../src/core/forex/forexValidation.ts';

test('P2-13: Validates each item, safely handles null/missing impact, drops malformed dates, and sorts chronologically', () => {
  const raw = [
    {
      title: 'Later Event',
      country: 'USD',
      date: '2026-12-25T15:00:00Z',
      impact: 'High',
      forecast: '2.5%',
      previous: '2.4%',
    },
    {
      title: 'Null Impact Event',
      country: 'EUR',
      date: '2026-12-25T09:30:00Z',
      impact: null,
      forecast: null,
      previous: undefined,
    },
    {
      title: 'Malformed Date',
      country: 'GBP',
      date: 'not-a-valid-date',
      impact: 'Medium',
    },
    {
      title: '',
      country: 'JPY',
      date: '2026-12-25T08:00:00Z',
      impact: 'Low',
    },
    null,
  ];

  const { events, droppedCount } = validateCalendarEvents(raw);
  assert.equal(events.length, 2);
  assert.equal(droppedCount, 3);
  // Sorted chronologically: 09:30 before 15:00
  assert.equal(events[0].title, 'Null Impact Event');
  assert.equal(events[0].impact, 'Non-Economic');
  assert.equal(events[0].forecast, '');
  assert.equal(events[1].title, 'Later Event');
});

test('P2-13: 00:00 timestamp is NEVER falsely labeled "Cả ngày" unless explicit allDay=true from source', () => {
  const { events } = validateCalendarEvents([
    {
      title: 'Midnight Exact Release',
      country: 'JPY',
      date: '2026-12-25T00:00:00Z',
      impact: 'Medium',
    },
    {
      title: 'Bank Holiday Explicit',
      country: 'USD',
      date: '2026-12-25T00:00:00Z',
      impact: 'Holiday',
      allDay: true,
    },
  ]);

  const midnight = events.find((e) => e.title === 'Midnight Exact Release');
  const holiday = events.find((e) => e.title === 'Bank Holiday Explicit');

  assert.equal(formatEventTime(midnight, 'UTC'), '00:00');
  assert.equal(formatEventTime(midnight, 'Asia/Ho_Chi_Minh'), '07:00');
  assert.equal(formatEventTime(holiday, 'UTC'), 'Cả ngày');
});

test('P2-13: Offline/stale fallback envelope preserves cachedAt, stale=true, source and error without pretending live', () => {
  const normalized = normalizeForexResponse({
    events: [
      {
        title: 'Yesterday Cached NFP',
        country: 'USD',
        date: '2026-12-24T13:30:00Z',
        impact: 'High',
        forecast: '180K',
        previous: '170K',
      },
    ],
    fetchedAt: null,
    cachedAt: 1700000000000,
    stale: true,
    source: 'ForexFactory.com',
    error: 'Network error: offline',
  });

  assert.equal(normalized.stale, true);
  assert.equal(normalized.cachedAt, 1700000000000);
  assert.equal(normalized.source, 'ForexFactory.com');
  assert.equal(normalized.error, 'Network error: offline');
  assert.equal(normalized.events.length, 1);

  const grouped = groupEventsByDay(normalized.events, 'UTC');
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].dateKey, '2026-12-24');
});
