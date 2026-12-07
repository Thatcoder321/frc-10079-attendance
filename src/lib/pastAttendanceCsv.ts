import { slugifyMemberKey } from './dateUtils';
import type { TeamMember } from '../types/attendance';

export interface ParsedPastAttendance {
  date: string; // YYYY-MM-DD
  memberName: string;
  memberKey: string;
  enteredAt: number | null;
  leftAt: number | null;
  durationMinutes: number | null;
}

export interface ParsedPastMeetingCount {
  memberName: string;
  fullName: string;
  memberKey: string;
  pastMeetingsCount: number;
}

export interface PastAttendanceParseResult {
  format: 'matrix' | 'log' | 'summary' | 'unknown';
  records: ParsedPastAttendance[];
  summaryCounts: ParsedPastMeetingCount[];
  uniqueStudents: number;
  uniqueDates: number;
  minDate: string | null;
  maxDate: string | null;
  skippedRows: number;
  warnings: string[];
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const NON_ATTENDANCE_VALUES = new Set([
  '',
  '0',
  'a',
  'absent',
  'ab',
  'no',
  'n',
  'false',
  '-',
  '\u2014',
  'n/a',
  'na',
  'excused',
  'unexcused',
]);

const PRESENT_TOKENS = new Set(['1', 'x', 'p', 'present', 'yes', 'y', 'true', '✓', '✔', 'here']);

/** RFC-4180 CSV parser handling quotes, escaped double quotes, and CRLF/LF newlines. */
export function parseCsvGrid(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((v) => v.length > 0));
}

function toDateKey(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(year, month - 1, day, 12, 0, 0);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getSuggestedSeasonYear(now: Date = new Date()): number {
  return now.getFullYear();
}

export function parseFlexibleDate(raw: string, defaultYear: number): string | null {
  const cleaned = raw
    .trim()
    .replace(/^(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)[a-z]*[,\s]+/i, '');
  if (!cleaned) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = cleaned.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    return toDateKey(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // M/D/YYYY or M/D/YY or M/D (or hyphenated M-D / M-D-YYYY)
  const slashMatch = cleaned.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/);
  if (slashMatch) {
    const month = Number(slashMatch[1]);
    const day = Number(slashMatch[2]);
    let year = defaultYear;
    if (slashMatch[3]) {
      const yNum = Number(slashMatch[3]);
      year = yNum < 100 ? 2000 + yNum : yNum;
    }
    return toDateKey(year, month, day);
  }

  // Month name + day (+ optional year), e.g., "Sept 10", "September 10, 2026"
  const monthMatch = cleaned.match(/^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:[,\s]+(\d{2,4}))?$/i);
  if (monthMatch) {
    const month = MONTH_MAP[monthMatch[1].toLowerCase()];
    if (!month) return null;
    const day = Number(monthMatch[2]);
    let year = defaultYear;
    if (monthMatch[3]) {
      const yNum = Number(monthMatch[3]);
      year = yNum < 100 ? 2000 + yNum : yNum;
    }
    return toDateKey(year, month, day);
  }

  return null;
}

function parseTimeOnDate(dateKey: string, rawTime: string): number | null {
  const trimmed = rawTime.trim();
  if (!trimmed || NON_ATTENDANCE_VALUES.has(trimmed.toLowerCase())) return null;

  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.toLowerCase();

  if (minutes < 0 || minutes > 59 || hours < 0 || hours > 23) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'pm' && hours < 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
  }

  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, hours, minutes, 0, 0).getTime();
}

function parseDurationValue(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || NON_ATTENDANCE_VALUES.has(trimmed)) return null;

  // "2h 15m" or "2h" or "45m"
  const hmMatch = trimmed.match(/^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:ins?|inutes?)?)?$/);
  if (hmMatch && (hmMatch[1] || hmMatch[2])) {
    const hours = hmMatch[1] ? Number(hmMatch[1]) : 0;
    const mins = hmMatch[2] ? Number(hmMatch[2]) : 0;
    return Math.round(hours * 60 + mins);
  }

  // "2:15" -> 2h 15m duration
  const colonMatch = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (colonMatch) {
    return Number(colonMatch[1]) * 60 + Number(colonMatch[2]);
  }

  // Plain decimal hours e.g. "2.25"
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric > 0) {
    // Values <= 16 are hours (standard meeting lengths); larger values are likely minutes
    return numeric <= 16 ? Math.round(numeric * 60) : Math.round(numeric);
  }

  return null;
}

function buildRosterLookup(roster: TeamMember[]): Map<string, TeamMember> {
  const map = new Map<string, TeamMember>();
  for (const member of roster) {
    const normalizedName = member.name.trim().toLowerCase().replace(/\s+/g, ' ');
    map.set(normalizedName, member);
    map.set(slugifyMemberKey(member.name), member);
    if (member.id) {
      map.set(member.id.toLowerCase(), member);
    }
  }
  return map;
}

function resolveMemberName(
  rawName: string,
  lookup: Map<string, TeamMember>
): { memberName: string; memberKey: string } {
  const cleanName = rawName.trim().replace(/\s+/g, ' ');
  const slug = slugifyMemberKey(cleanName);
  const matched = lookup.get(cleanName.toLowerCase()) ?? lookup.get(slug);
  if (matched) {
    return {
      memberName: matched.name,
      memberKey: slugifyMemberKey(matched.name),
    };
  }
  return {
    memberName: cleanName,
    memberKey: slug,
  };
}

function interpretMatrixCell(
  dateKey: string,
  cellRaw: string
): {
  present: boolean;
  enteredAt: number | null;
  leftAt: number | null;
  durationMinutes: number | null;
} {
  const trimmed = cellRaw.trim();
  const lower = trimmed.toLowerCase();

  if (NON_ATTENDANCE_VALUES.has(lower)) {
    return { present: false, enteredAt: null, leftAt: null, durationMinutes: null };
  }

  if (PRESENT_TOKENS.has(lower)) {
    return { present: true, enteredAt: null, leftAt: null, durationMinutes: null };
  }

  // Time range e.g. "3:15 - 5:30" or "3:15pm-5:30pm"
  const rangeMatch = trimmed.match(/^(.+?)\s*[-–to]+\s*(.+)$/i);
  if (rangeMatch) {
    let startMs = parseTimeOnDate(dateKey, rangeMatch[1]);
    let endMs = parseTimeOnDate(dateKey, rangeMatch[2]);
    if (startMs !== null && endMs !== null) {
      // Handle afternoon range typed without AM/PM where end wraps e.g. "12:00-2:00"
      if (endMs < startMs) {
        endMs += 12 * 60 * 60 * 1000;
      }
      if (endMs >= startMs && endMs - startMs <= 16 * 60 * 60 * 1000) {
        return {
          present: true,
          enteredAt: startMs,
          leftAt: endMs,
          durationMinutes: Math.max(0, Math.floor((endMs - startMs) / 60000)),
        };
      }
    }
  }

  const durationMinutes = parseDurationValue(trimmed);
  if (durationMinutes !== null) {
    return { present: true, enteredAt: null, leftAt: null, durationMinutes };
  }

  // Any other non-empty marker treated as present
  return { present: true, enteredAt: null, leftAt: null, durationMinutes: null };
}

function finalizeResult(
  format: 'matrix' | 'log' | 'summary' | 'unknown',
  rawRecords: ParsedPastAttendance[],
  skippedRows: number,
  warnings: string[],
  rawSummaryCounts: ParsedPastMeetingCount[] = []
): PastAttendanceParseResult {
  const deduped = new Map<string, ParsedPastAttendance>();
  for (const rec of rawRecords) {
    const key = `${rec.date}_${rec.memberKey}`;
    deduped.set(key, rec);
  }

  const records = Array.from(deduped.values()).sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    return dateCmp !== 0 ? dateCmp : a.memberName.localeCompare(b.memberName);
  });

  const summaryDeduped = new Map<string, ParsedPastMeetingCount>();
  for (const sc of rawSummaryCounts) {
    summaryDeduped.set(sc.memberKey, sc);
  }
  const summaryCounts = Array.from(summaryDeduped.values()).sort((a, b) =>
    a.fullName.localeCompare(b.fullName)
  );

  const students =
    format === 'summary'
      ? new Set(summaryCounts.map((s) => s.memberKey))
      : new Set(records.map((r) => r.memberKey));
  const dates = Array.from(new Set(records.map((r) => r.date))).sort();

  return {
    format,
    records,
    summaryCounts,
    uniqueStudents: students.size,
    uniqueDates: dates.length,
    minDate: dates[0] ?? null,
    maxDate: dates[dates.length - 1] ?? null,
    skippedRows,
    warnings,
  };
}

export function parsePastAttendanceCsv(
  csvText: string,
  roster: TeamMember[] = [],
  defaultYear: number = getSuggestedSeasonYear()
): PastAttendanceParseResult {
  const grid = parseCsvGrid(csvText);
  if (grid.length < 2) {
    return finalizeResult('unknown', [], 0, [
      'CSV needs a header row and at least one attendance row.',
    ]);
  }

  const headers = grid[0].map((h) => h.trim());
  const headersLower = headers.map((h) => h.toLowerCase());
  const lookup = buildRosterLookup(roster);
  const warnings: string[] = [];

  // Check for Matrix format (columns parsed as dates)
  const dateColumns: Array<{ index: number; dateKey: string }> = [];
  headers.forEach((header, idx) => {
    const parsedDate = parseFlexibleDate(header, defaultYear);
    if (parsedDate) {
      dateColumns.push({ index: idx, dateKey: parsedDate });
    }
  });

  const nameColIdx = headersLower.findIndex((h) =>
    /^(student\s*name|member\s*name|full\s*name|name|student|member)$/i.test(h)
  );
  const logDateColIdx = headersLower.findIndex((h) => /^(date|meeting\s*date|day)$/i.test(h));

  // Prefer log format when both explicit Date and Name columns exist
  if (logDateColIdx !== -1 && nameColIdx !== -1) {
    const clockInIdx = headersLower.findIndex((h) =>
      /(clock\s*in|check\s*in|entered|time\s*in|start)/i.test(h)
    );
    const clockOutIdx = headersLower.findIndex((h) =>
      /(clock\s*out|check\s*out|left|time\s*out|end)/i.test(h)
    );
    const durationIdx = headersLower.findIndex((h) =>
      /(duration|time\s*here|total\s*time|hours|minutes)/i.test(h)
    );
    const statusIdx = headersLower.findIndex((h) => /^(status|present|attendance)$/i.test(h));

    const records: ParsedPastAttendance[] = [];
    let skippedRows = 0;

    for (let r = 1; r < grid.length; r++) {
      const row = grid[r];
      const rawDate = row[logDateColIdx] ?? '';
      const rawName = row[nameColIdx] ?? '';
      const dateKey = parseFlexibleDate(rawDate, defaultYear);
      if (!dateKey || !rawName.trim()) {
        skippedRows++;
        continue;
      }

      if (statusIdx !== -1) {
        const statusVal = (row[statusIdx] ?? '').trim().toLowerCase();
        if (
          statusVal &&
          (NON_ATTENDANCE_VALUES.has(statusVal) || statusVal.includes('absent'))
        ) {
          skippedRows++;
          continue;
        }
      }

      const { memberName, memberKey } = resolveMemberName(rawName, lookup);
      if (!memberKey) {
        skippedRows++;
        continue;
      }

      let enteredAt = clockInIdx !== -1 ? parseTimeOnDate(dateKey, row[clockInIdx] ?? '') : null;
      let leftAt = clockOutIdx !== -1 ? parseTimeOnDate(dateKey, row[clockOutIdx] ?? '') : null;
      if (enteredAt !== null && leftAt !== null && leftAt < enteredAt) {
        leftAt += 12 * 60 * 60 * 1000;
      }

      let durationMinutes =
        durationIdx !== -1 ? parseDurationValue(row[durationIdx] ?? '') : null;
      if (durationMinutes === null && enteredAt !== null && leftAt !== null) {
        durationMinutes = Math.max(0, Math.floor((leftAt - enteredAt) / 60000));
      }

      records.push({
        date: dateKey,
        memberName,
        memberKey,
        enteredAt,
        leftAt,
        durationMinutes,
      });
    }

    if (records.length === 0) {
      warnings.push('No present attendance rows were found in the log columns.');
    }

    return finalizeResult('log', records, skippedRows, warnings);
  }

  // Matrix format: each date column is a meeting day
  if (dateColumns.length > 0) {
    const matrixNameIdx = nameColIdx !== -1 ? nameColIdx : 0;
    const records: ParsedPastAttendance[] = [];
    let skippedRows = 0;

    for (let r = 1; r < grid.length; r++) {
      const row = grid[r];
      const rawName = (row[matrixNameIdx] ?? '').trim();
      if (
        !rawName ||
        /^(total|totals|summary|count|average|date)$/i.test(rawName)
      ) {
        skippedRows++;
        continue;
      }

      const { memberName, memberKey } = resolveMemberName(rawName, lookup);
      if (!memberKey) {
        skippedRows++;
        continue;
      }

      for (const col of dateColumns) {
        const cellVal = row[col.index] ?? '';
        const interpreted = interpretMatrixCell(col.dateKey, cellVal);
        if (!interpreted.present) continue;
        records.push({
          date: col.dateKey,
          memberName,
          memberKey,
          enteredAt: interpreted.enteredAt,
          leftAt: interpreted.leftAt,
          durationMinutes: interpreted.durationMinutes,
        });
      }
    }

    if (records.length === 0) {
      warnings.push(
        `Detected ${dateColumns.length} date column(s), but no attendance checkmarks or hours were found.`
      );
    }

    return finalizeResult('matrix', records, skippedRows, warnings);
  }

  // Summary / Count format (e.g., First Name + Last Name + "# of meetings attended..." or Name + Count)
  const firstNameColIdx = headersLower.findIndex((h) => /^first\s*name$/i.test(h));
  const lastNameColIdx = headersLower.findIndex((h) => /^last\s*name$/i.test(h));
  const summaryCountIdx = headersLower.findIndex((h) =>
    /(#\s*of\s*meetings|meetings\s*attended|past\s*meetings|total\s*to\s*date|count)/i.test(h)
  );
  // Also handle blank first 2 headers where rows have FirstName, LastName, IntegerCount (like exported summary sheet)
  const blankTwoNameColsWithCount =
    headers.length >= 3 &&
    headers[0] === '' &&
    headers[1] === '' &&
    summaryCountIdx >= 2;

  if (
    summaryCountIdx !== -1 &&
    (nameColIdx !== -1 || (firstNameColIdx !== -1 && lastNameColIdx !== -1) || blankTwoNameColsWithCount)
  ) {
    const firstCol = blankTwoNameColsWithCount ? 0 : firstNameColIdx;
    const lastCol = blankTwoNameColsWithCount ? 1 : lastNameColIdx;
    const summaryCounts: ParsedPastMeetingCount[] = [];
    let skippedRows = 0;

    // Detect duplicate first names within the CSV so roster short names preserve initials cleanly
    const rawNames: Array<{ first: string; last: string; count: number }> = [];
    for (let r = 1; r < grid.length; r++) {
      const row = grid[r];
      const countRaw = (row[summaryCountIdx] ?? '').trim();
      const countNum = Number(countRaw);
      if (!countRaw || !Number.isFinite(countNum) || countNum < 0) {
        skippedRows++;
        continue;
      }
      if (firstCol !== -1 && lastCol !== -1) {
        const first = (row[firstCol] ?? '').trim();
        const last = (row[lastCol] ?? '').trim();
        if (!first && !last) {
          skippedRows++;
          continue;
        }
        rawNames.push({ first: first || last, last: first ? last : '', count: Math.round(countNum) });
      } else if (nameColIdx !== -1) {
        const full = (row[nameColIdx] ?? '').trim().replace(/\s+/g, ' ');
        if (!full) {
          skippedRows++;
          continue;
        }
        const parts = full.split(' ');
        rawNames.push({ first: parts[0], last: parts.slice(1).join(' '), count: Math.round(countNum) });
      }
    }

    const firstCounts = new Map<string, number>();
    for (const item of rawNames) {
      const key = item.first.toLowerCase();
      firstCounts.set(key, (firstCounts.get(key) ?? 0) + 1);
    }

    for (const item of rawNames) {
      const fullName = item.last ? `${item.first} ${item.last}` : item.first;
      const existingFull = lookup.get(fullName.toLowerCase());
      const duplicateFirst = (firstCounts.get(item.first.toLowerCase()) ?? 0) > 1;
      const defaultShort =
        duplicateFirst && item.last ? `${item.first} ${item.last[0].toUpperCase()}` : item.first;
      const existingByShort = !duplicateFirst ? lookup.get(item.first.toLowerCase()) : undefined;
      const matched = existingFull ?? existingByShort;
      const memberName = matched?.name ?? defaultShort;
      const memberKey = matched?.id || slugifyMemberKey(memberName);
      summaryCounts.push({
        memberName,
        fullName,
        memberKey,
        pastMeetingsCount: item.count,
      });
    }

    if (summaryCounts.length === 0) {
      warnings.push('No valid student meeting counts were found.');
    }

    return finalizeResult('summary', [], skippedRows, warnings, summaryCounts);
  }

  return finalizeResult('unknown', [], grid.length - 1, [
    'Could not detect date headers (e.g. "9/10" or "Sept 10"), a "Date" + "Name" log, or a summary count column.',
  ]);
}
