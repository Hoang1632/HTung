// Pure, testable Forex Economic Calendar validation & formatting module (P2-13)
// Validates schema per item, quarantines malformed records, sorts chronologically,
// preserves stale/cache metadata, and never falsely labels 00:00 as "All Day".

export interface CalendarEvent {
  title: string;
  country: string;
  date: string;
  timestamp: number;
  impact: string;
  forecast: string;
  previous: string;
  allDay?: boolean;
}

export interface ForexCalendarPayload {
  events: CalendarEvent[];
  fetchedAt: number | null;
  cachedAt: number | null;
  stale: boolean;
  source: string;
  droppedCount: number;
  error?: string;
}

export interface GroupedDay {
  dateKey: string;
  dateLabel: string;
  events: CalendarEvent[];
}

const WEEKDAY_VI: Record<number, string> = {
  0: 'Chủ Nhật',
  1: 'Thứ Hai',
  2: 'Thứ Ba',
  3: 'Thứ Tư',
  4: 'Thứ Năm',
  5: 'Thứ Sáu',
  6: 'Thứ Bảy',
};

function normalizeImpact(raw: unknown): string {
  if (typeof raw !== 'string') return 'Non-Economic';
  const trimmed = raw.trim();
  if (!trimmed) return 'Non-Economic';
  const lower = trimmed.toLowerCase();
  if (lower === 'high') return 'High';
  if (lower === 'medium' || lower === 'med') return 'Medium';
  if (lower === 'low') return 'Low';
  if (lower === 'holiday') return 'Holiday';
  return trimmed;
}

function asOptionalString(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return '';
}

function isExplicitAllDay(rec: Record<string, unknown>): boolean {
  if (rec.allDay === true || rec.all_day === true) return true;
  if (typeof rec.time === 'string' && rec.time.trim().toLowerCase() === 'all day') {
    return true;
  }
  return false;
}

export function validateCalendarEvents(rawList: unknown): {
  events: CalendarEvent[];
  droppedCount: number;
} {
  if (!Array.isArray(rawList)) {
    return { events: [], droppedCount: 0 };
  }

  const events: CalendarEvent[] = [];
  let droppedCount = 0;

  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      droppedCount += 1;
      continue;
    }
    const rec = item as Record<string, unknown>;
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    const country = typeof rec.country === 'string' ? rec.country.trim() : '';
    const dateStr = typeof rec.date === 'string' ? rec.date.trim() : '';

    if (!title || !country || !dateStr) {
      droppedCount += 1;
      continue;
    }

    const ts = Date.parse(dateStr);
    if (!Number.isFinite(ts)) {
      droppedCount += 1;
      continue;
    }

    events.push({
      title,
      country,
      date: dateStr,
      timestamp: ts,
      impact: normalizeImpact(rec.impact),
      forecast: asOptionalString(rec.forecast),
      previous: asOptionalString(rec.previous),
      allDay: isExplicitAllDay(rec),
    });
  }

  events.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    const cCmp = a.country.localeCompare(b.country);
    if (cCmp !== 0) return cCmp;
    return a.title.localeCompare(b.title);
  });

  return { events, droppedCount };
}

export function normalizeForexResponse(raw: unknown): ForexCalendarPayload {
  const defaultSource = 'ForexFactory.com';

  if (Array.isArray(raw)) {
    const { events, droppedCount } = validateCalendarEvents(raw);
    const now = Date.now();
    return {
      events,
      fetchedAt: now,
      cachedAt: now,
      stale: false,
      source: defaultSource,
      droppedCount,
    };
  }

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    const rawEvents = Array.isArray(rec.events) ? rec.events : [];
    const { events, droppedCount: clientDropped } = validateCalendarEvents(rawEvents);
    const serverDropped =
      typeof rec.droppedCount === 'number' && Number.isFinite(rec.droppedCount) && rec.droppedCount > 0
        ? Math.floor(rec.droppedCount)
        : 0;
    const fetchedAt =
      typeof rec.fetchedAt === 'number' && Number.isFinite(rec.fetchedAt) ? rec.fetchedAt : null;
    const cachedAt =
      typeof rec.cachedAt === 'number' && Number.isFinite(rec.cachedAt) ? rec.cachedAt : fetchedAt;
    const stale = Boolean(rec.stale);
    const source =
      typeof rec.source === 'string' && rec.source.trim().length > 0
        ? rec.source.trim()
        : defaultSource;
    const error = typeof rec.error === 'string' && rec.error.trim().length > 0 ? rec.error.trim() : undefined;

    return {
      events,
      fetchedAt,
      cachedAt,
      stale: stale || (Boolean(error) && events.length > 0),
      source,
      droppedCount: serverDropped + clientDropped,
      ...(error ? { error } : {}),
    };
  }

  return {
    events: [],
    fetchedAt: null,
    cachedAt: null,
    stale: true,
    source: defaultSource,
    droppedCount: 0,
    error: 'Dữ liệu lịch kinh tế không đúng định dạng.',
  };
}

function getDatePartsInTimeZone(
  timestamp: number,
  timeZone?: string
): { year: number; month: number; day: number; hour: number; minute: number; weekday: number } {
  const d = new Date(timestamp);
  if (!timeZone) {
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      weekday: d.getDay(),
    };
  }

  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(d);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(pick('year')),
    month: Number(pick('month')),
    day: Number(pick('day')),
    hour: Number(pick('hour')) % 24,
    minute: Number(pick('minute')),
    weekday: wdMap[pick('weekday')] ?? d.getDay(),
  };
}

export function formatEventDayLabel(ev: Pick<CalendarEvent, 'timestamp'>, timeZone?: string): string {
  const p = getDatePartsInTimeZone(ev.timestamp, timeZone);
  const wd = WEEKDAY_VI[p.weekday] || '';
  const day = String(p.day).padStart(2, '0');
  const month = String(p.month).padStart(2, '0');
  return `${wd} – Ngày ${day}/${month}/${p.year}`;
}

/**
 * Formats an event's time in 24-hour HH:mm format.
 * NEVER auto-labels 00:00 as "Cả ngày" unless `ev.allDay === true` explicitly from the feed.
 */
export function formatEventTime(
  ev: Pick<CalendarEvent, 'timestamp' | 'allDay'>,
  timeZone?: string
): string {
  if (ev.allDay === true) {
    return 'Cả ngày';
  }
  const p = getDatePartsInTimeZone(ev.timestamp, timeZone);
  const hh = String(p.hour).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function groupEventsByDay(events: CalendarEvent[], timeZone?: string): GroupedDay[] {
  const map = new Map<string, GroupedDay>();
  for (const ev of events) {
    const p = getDatePartsInTimeZone(ev.timestamp, timeZone);
    const key = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    if (!map.has(key)) {
      map.set(key, {
        dateKey: key,
        dateLabel: formatEventDayLabel(ev, timeZone),
        events: [],
      });
    }
    map.get(key)!.events.push(ev);
  }
  return Array.from(map.values());
}

export function getLocalTimezoneLabel(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const offsetMin = -new Date().getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const absH = Math.floor(Math.abs(offsetMin) / 60);
    const absM = Math.abs(offsetMin) % 60;
    const gmt = absM === 0 ? `GMT${sign}${absH}` : `GMT${sign}${absH}:${String(absM).padStart(2, '0')}`;
    return tz ? `${gmt} (${tz})` : gmt;
  } catch {
    return 'Giờ hệ thống';
  }
}
