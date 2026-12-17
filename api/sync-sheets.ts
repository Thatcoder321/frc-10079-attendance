import { createPrivateKey, createSign } from 'node:crypto';

interface VercelRequestLike {
  method?: string;
  body?: unknown;
}

interface VercelResponseLike {
  status: (code: number) => VercelResponseLike;
  json: (body: unknown) => void;
}

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
}

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

interface FirestoreListResponse {
  documents?: FirestoreDocument[];
  nextPageToken?: string;
}

interface ParsedAttendanceDoc {
  id: string;
  date: string;
  memberKey: string;
  memberName: string;
  status: string;
  enteredAt: number | null;
  leftAt: number | null;
  actualLeftAt: number | null;
  durationMinutes: number | null;
  method: string;
  forceSignedOut: boolean;
  arrivedLate: boolean;
  imported: boolean;
}

const SUMMARY_TAB = 'Summary';
const LOG_TAB = 'Attendance Log';
const GOOGLE_SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

// Pre-website paper sign-in hours (Sept 10 – Nov 12, 2026; check-outs capped/defaulted to 17:30).
// Keep in sync with src/data/preWebsiteAttendance.ts.
const PRE_WEBSITE_END_DATE = '2026-11-12';
// Dates on or before Dec 7, 2026 predated the unacknowledged force sign-out rule.
// Keep in sync with UNACKNOWLEDGED_FORCE_SIGNOUT_CUTOFF_DATE in src/lib/dateUtils.ts.
const FORCE_SIGNOUT_FLAG_CUTOFF_DATE = '2026-12-07';
// Competition eligibility window (Dec 1 – Feb 13, 24 meetings, 50% minimum).
// Keep in sync with COMPETITION_WINDOW_* in src/lib/memberStats.ts.
const COMPETITION_WINDOW_START = '2026-12-01';
const COMPETITION_WINDOW_END = '2027-02-13';
const COMPETITION_WINDOW_TOTAL_MEETINGS = 24;
const COMPETITION_MIN_PERCENT = 50;
const SUMMARY_COMPETITION_PERCENT_COL_INDEX = 7; // Column H
const SHEET_GREEN_BG = { red: 0.718, green: 0.882, blue: 0.804 };
const SHEET_WHITE_BG = { red: 1, green: 1, blue: 1 };
// Keep in sync with LATE_CHECKOUT_*_THRESHOLD_MS in src/lib/dateUtils.ts.
const LATE_CHECKOUT_RECORD_THRESHOLD_MS = 60_000;
const LATE_CHECKOUT_FLAG_THRESHOLD_MS = 10 * 60_000;
const PRE_WEBSITE_MINUTES_BY_MEMBER: Readonly<Record<string, number>> = {
  aaryan: 1114,
  abby: 1511,
  alex: 504,
  alyson: 747,
  arye: 633,
  asher: 369,
  ashura: 956,
  avyukt: 1045,
  'brianna-b': 464,
  'brianna-d': 1633,
  carson: 97,
  cole: 115,
  'daniel-g': 778,
  'daniel-p': 638,
  dhruv: 985,
  donald: 1182,
  dunuang: 210,
  ehanthina: 191,
  ekisha: 321,
  elianna: 820,
  elijah: 1505,
  eloise: 812,
  henry: 243,
  howard: 1100,
  jace: 1740,
  jackson: 1523,
  jake: 766,
  jensen: 1632,
  jonathan: 1869,
  jordan: 1122,
  justin: 1448,
  kamil: 422,
  katherina: 504,
  keagan: 916,
  kiet: 133,
  krish: 60,
  kyle: 242,
  lia: 992,
  linnea: 391,
  megan: 544,
  micah: 805,
  muhammad: 394,
  nethul: 673,
  noah: 1339,
  rena: 1344,
  rhea: 67,
  risith: 85,
  seth: 777,
  varun: 885,
};

function readSpreadsheetId(): string {
  const raw = process.env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim() ?? '';
  if (!raw) return '';
  const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : raw;
}

export function normalizePrivateKey(raw: string): string {
  let value = raw.trim();
  if (!value) return '';

  // Handle full JSON object pasted into PRIVATE_KEY
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value) as { private_key?: string };
      if (parsed.private_key) {
        value = parsed.private_key;
      }
    } catch {
      // Continue with string cleanup
    }
  }

  // Strip optional `"private_key":` prefix, trailing comma, and surrounding quotes
  value = value
    .replace(/^["']?private_key["']?\s*:\s*/i, '')
    .trim()
    .replace(/,\s*$/, '')
    .replace(/^["']|["']$/g, '')
    .trim();

  // Handle double-escaped or single-escaped newlines (`\\n`, `\n`, `\r\n`)
  value = value
    .replace(/\\\\r\\\\n/g, '\n')
    .replace(/\\\\n/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n');

  // If the entire PEM itself was base64-encoded (without BEGIN header), decode it
  if (!value.includes('BEGIN') && /^[A-Za-z0-9+/=\s]+$/.test(value) && value.length > 100) {
    try {
      const decoded = Buffer.from(value.replace(/\s+/g, ''), 'base64').toString('utf8');
      if (decoded.includes('-----BEGIN') && decoded.includes('PRIVATE KEY-----')) {
        value = decoded.replace(/\r\n/g, '\n').trim();
      }
    } catch {
      // Ignore decode failure
    }
  }

  // Re-wrap PEM cleanly at 64 chars per line in case spaces replaced newlines during copy/paste
  const pemMatch = value.match(
    /(-----BEGIN [A-Z0-9 ]+-----)([\s\S]+?)(-----END [A-Z0-9 ]+-----)/
  );
  if (pemMatch) {
    const begin = pemMatch[1].trim();
    const bodyClean = pemMatch[2].replace(/[^A-Za-z0-9+/=]/g, '');
    const end = pemMatch[3].trim();
    const wrapped = bodyClean.match(/.{1,64}/g)?.join('\n') ?? bodyClean;
    return `${begin}\n${wrapped}\n${end}\n`;
  }

  return value;
}

export function isValidPemPrivateKey(key: string): boolean {
  return (
    key.includes('-----BEGIN') &&
    key.includes('PRIVATE KEY-----') &&
    key.includes('-----END')
  );
}

function readServiceAccountCredentials(): { email: string; privateKey: string } {
  const jsonRaw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (jsonRaw) {
    try {
      const parsed = JSON.parse(jsonRaw) as {
        client_email?: string;
        private_key?: string;
      };
      if (parsed.client_email && parsed.private_key) {
        return {
          email: parsed.client_email.trim(),
          privateKey: normalizePrivateKey(parsed.private_key),
        };
      }
    } catch {
      // Fall through to individual env vars
    }
  }

  return {
    email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim() ?? '',
    privateKey: normalizePrivateKey(process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ?? ''),
  };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getGoogleAccessToken(email: string, privateKey: string): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: email,
      scope: GOOGLE_SHEETS_SCOPE,
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const unsignedJwt = `${header}.${claimSet}`;
  let keyObj;
  try {
    keyObj = createPrivateKey({ key: privateKey, format: 'pem' });
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Invalid Google service account private key (${detail}). Paste the full "private_key" value (including -----BEGIN PRIVATE KEY----- ... -----END PRIVATE KEY-----) or use GOOGLE_SERVICE_ACCOUNT_JSON.`
    );
  }
  const signer = createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(keyObj));
  const assertion = `${unsignedJwt}.${signature}`;

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Google OAuth token exchange failed (${response.status}): ${detail}`);
  }

  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('Google OAuth response did not include an access token.');
  }
  return data.access_token;
}

function getStringField(fields: Record<string, FirestoreValue>, key: string): string {
  return fields[key]?.stringValue?.trim() ?? '';
}

function getNumberField(fields: Record<string, FirestoreValue>, key: string): number | null {
  const v = fields[key];
  if (!v || v.nullValue !== undefined) return null;
  if (v.integerValue !== undefined) {
    const parsed = Number(v.integerValue);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof v.doubleValue === 'number' && Number.isFinite(v.doubleValue)) {
    return v.doubleValue;
  }
  return null;
}

function getBooleanField(fields: Record<string, FirestoreValue>, key: string): boolean {
  return fields[key]?.booleanValue === true;
}

async function fetchAllFirestoreCollection(
  projectId: string,
  collectionName: string
): Promise<FirestoreDocument[]> {
  const docs: FirestoreDocument[] = [];
  let pageToken = '';

  do {
    const url = new URL(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${encodeURIComponent(collectionName)}`
    );
    url.searchParams.set('pageSize', '300');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const response = await fetch(url.toString());
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Firestore read failed for ${collectionName} (${response.status}): ${detail}`);
    }

    const data = (await response.json()) as FirestoreListResponse;
    if (Array.isArray(data.documents)) {
      docs.push(...data.documents);
    }
    pageToken = data.nextPageToken ?? '';
  } while (pageToken);

  return docs;
}

function formatClockTime(ms: number | null, timeZone: string): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  });
}

function formatMinutesLabel(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return '—';
  const rounded = Math.round(minutes);
  if (rounded < 1) return '< 1m';
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

function computeDurationMinutes(rec: ParsedAttendanceDoc): number | null {
  if (rec.enteredAt !== null && rec.leftAt !== null) {
    return Math.max(0, Math.floor((rec.leftAt - rec.enteredAt) / 60000));
  }
  if (rec.durationMinutes !== null && rec.durationMinutes >= 0) {
    return Math.round(rec.durationMinutes);
  }
  return null;
}

function isUnacknowledgedForceSignOut(rec: ParsedAttendanceDoc): boolean {
  return Boolean(
    rec.status === 'left' &&
      rec.forceSignedOut &&
      /^\d{4}-\d{2}-\d{2}$/.test(rec.date) &&
      rec.date > FORCE_SIGNOUT_FLAG_CUTOFF_DATE
  );
}

function hasSelfCheckOutAfterCap(
  rec: ParsedAttendanceDoc,
  thresholdMs: number
): boolean {
  return Boolean(
    rec.status === 'left' &&
      !rec.forceSignedOut &&
      rec.actualLeftAt !== null &&
      rec.leftAt !== null &&
      rec.actualLeftAt >= rec.leftAt + thresholdMs
  );
}

function isSelfCheckOutAfterCap(rec: ParsedAttendanceDoc): boolean {
  return hasSelfCheckOutAfterCap(rec, LATE_CHECKOUT_RECORD_THRESHOLD_MS);
}

function isLateSelfCheckOut(rec: ParsedAttendanceDoc): boolean {
  return hasSelfCheckOutAfterCap(rec, LATE_CHECKOUT_FLAG_THRESHOLD_MS);
}

function formatStatusLabel(rec: ParsedAttendanceDoc): string {
  const base =
    rec.status === 'in'
      ? 'In Building'
      : isUnacknowledgedForceSignOut(rec)
        ? 'Did Not Sign Out (Forced 11:59 PM)'
        : isLateSelfCheckOut(rec)
          ? 'Checked Out Late (Capped)'
          : rec.imported
            ? 'Imported (Past)'
            : 'Checked Out';
  return rec.arrivedLate ? `${base} (Late)` : base;
}

interface SheetTabInfo {
  sheetId: number;
  rowCount: number;
  columnCount: number;
}

interface ParsedAbsenceDoc {
  date: string;
  memberKey: string;
  reportType: string;
  reason: string;
  createdAt: number;
}

export function getDateKeyInTimeZone(timeZone: string, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fall back to UTC ISO date if timezone string is invalid
  }
  return now.toISOString().slice(0, 10);
}

export function isExcusedAbsenceReason(reason: string): boolean {
  return /^excused\s*[:\-\u2014]\s*/i.test(reason.trim());
}

export function isInCompetitionWindow(dateKey: string, todayKey: string): boolean {
  return Boolean(
    dateKey &&
      dateKey >= COMPETITION_WINDOW_START &&
      dateKey <= COMPETITION_WINDOW_END &&
      dateKey <= todayKey
  );
}

export function computeCompetitionSeasonPercent(attendedCount: number): number {
  return Math.min(
    100,
    Math.round((attendedCount / COMPETITION_WINDOW_TOTAL_MEETINGS) * 100)
  );
}

async function ensureTabsExist(
  spreadsheetId: string,
  accessToken: string,
  tabTitles: string[]
): Promise<Map<string, SheetTabInfo>> {
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!metaRes.ok) {
    const detail = await metaRes.text();
    throw new Error(`Unable to read Google Sheet metadata (${metaRes.status}): ${detail}`);
  }

  const meta = (await metaRes.json()) as {
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  };
  const tabInfoMap = new Map<string, SheetTabInfo>();
  for (const sheet of meta.sheets ?? []) {
    const title = sheet.properties?.title;
    const sheetId = sheet.properties?.sheetId;
    if (title && typeof sheetId === 'number') {
      tabInfoMap.set(title, {
        sheetId,
        rowCount: sheet.properties?.gridProperties?.rowCount ?? 1000,
        columnCount: sheet.properties?.gridProperties?.columnCount ?? 26,
      });
    }
  }

  const missing = tabTitles.filter((title) => !tabInfoMap.has(title));
  if (missing.length === 0) return tabInfoMap;

  const createRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: missing.map((title) => ({
          addSheet: {
            properties: {
              title,
              gridProperties: { frozenRowCount: 1 },
            },
          },
        })),
      }),
    }
  );

  if (!createRes.ok) {
    const detail = await createRes.text();
    throw new Error(`Unable to create Google Sheet tabs (${createRes.status}): ${detail}`);
  }

  const createData = (await createRes.json()) as {
    replies?: Array<{
      addSheet?: {
        properties?: {
          sheetId?: number;
          title?: string;
          gridProperties?: { rowCount?: number; columnCount?: number };
        };
      };
    }>;
  };
  for (const reply of createData.replies ?? []) {
    const props = reply.addSheet?.properties;
    if (props?.title && typeof props.sheetId === 'number') {
      tabInfoMap.set(props.title, {
        sheetId: props.sheetId,
        rowCount: props.gridProperties?.rowCount ?? 1000,
        columnCount: props.gridProperties?.columnCount ?? 26,
      });
    }
  }

  return tabInfoMap;
}

async function applySummaryCompetitionFormatting(params: {
  spreadsheetId: string;
  accessToken: string;
  summaryTab: SheetTabInfo;
  rowStates: Array<{ meetsCut: boolean }>;
}): Promise<void> {
  const { spreadsheetId, accessToken, summaryTab, rowStates } = params;
  const requests: unknown[] = [];

  if (rowStates.length > 0) {
    requests.push({
      updateCells: {
        range: {
          sheetId: summaryTab.sheetId,
          startRowIndex: 1,
          endRowIndex: 1 + rowStates.length,
          startColumnIndex: SUMMARY_COMPETITION_PERCENT_COL_INDEX,
          endColumnIndex: SUMMARY_COMPETITION_PERCENT_COL_INDEX + 1,
        },
        rows: rowStates.map((row) => ({
          values: [
            {
              userEnteredFormat: {
                backgroundColor: row.meetsCut ? SHEET_GREEN_BG : SHEET_WHITE_BG,
                numberFormat: { type: 'PERCENT', pattern: '0%' },
              },
            },
          ],
        })),
        fields: 'userEnteredFormat(backgroundColor,numberFormat)',
      },
    });
  }

  if (
    summaryTab.rowCount > 1 + rowStates.length &&
    summaryTab.columnCount > SUMMARY_COMPETITION_PERCENT_COL_INDEX
  ) {
    requests.push({
      repeatCell: {
        range: {
          sheetId: summaryTab.sheetId,
          startRowIndex: 1 + rowStates.length,
          endRowIndex: summaryTab.rowCount,
          startColumnIndex: SUMMARY_COMPETITION_PERCENT_COL_INDEX,
          endColumnIndex: SUMMARY_COMPETITION_PERCENT_COL_INDEX + 1,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: SHEET_WHITE_BG,
          },
        },
        fields: 'userEnteredFormat.backgroundColor',
      },
    });
  }

  if (requests.length === 0) return;

  const formatRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    }
  );

  if (!formatRes.ok) {
    const detail = await formatRes.text();
    throw new Error(`Unable to format Google Sheet cells (${formatRes.status}): ${detail}`);
  }
}

export default async function handler(req: VercelRequestLike, res: VercelResponseLike) {
  const spreadsheetId = readSpreadsheetId();
  const { email: serviceAccountEmail, privateKey } = readServiceAccountCredentials();
  const timeZone = process.env.SHEETS_TIMEZONE?.trim() || 'America/Los_Angeles';
  const configured = Boolean(spreadsheetId && serviceAccountEmail && privateKey);

  const privateKeyLooksValid = isValidPemPrivateKey(privateKey);

  if (req.method === 'GET') {
    res.status(200).json({
      ok: true,
      configured,
      hasSpreadsheetId: Boolean(spreadsheetId),
      hasServiceAccountEmail: Boolean(serviceAccountEmail),
      hasPrivateKey: Boolean(privateKey),
      privateKeyLooksValid,
      timezone: timeZone,
    });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ synced: false, error: 'Method not allowed' });
    return;
  }

  if (!configured) {
    console.warn('[sync-sheets] skipped: sheets_not_configured', {
      hasSpreadsheetId: Boolean(spreadsheetId),
      hasServiceAccountEmail: Boolean(serviceAccountEmail),
      hasPrivateKey: Boolean(privateKey),
    });
    res.status(200).json({ synced: false, reason: 'sheets_not_configured' });
    return;
  }

  if (!privateKeyLooksValid) {
    const message =
      'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY is not a valid PEM private key (it must start with "-----BEGIN PRIVATE KEY-----"). Check that you copied "private_key" (not "private_key_id") from the downloaded JSON file, or paste the entire JSON file into GOOGLE_SERVICE_ACCOUNT_JSON.';
    console.error('[sync-sheets] invalid private key format');
    res.status(500).json({ synced: false, error: message });
    return;
  }

  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
    'docs10079';

  try {
    const [accessToken, attendanceDocs, memberDocs, absenceDocs] = await Promise.all([
      getGoogleAccessToken(serviceAccountEmail, privateKey),
      fetchAllFirestoreCollection(projectId, 'attendance'),
      fetchAllFirestoreCollection(projectId, 'members'),
      fetchAllFirestoreCollection(projectId, 'absences'),
    ]);

    const parsedAbsences: ParsedAbsenceDoc[] = [];
    const earliestAbsenceByKeyDate = new Map<string, number>();
    for (const doc of absenceDocs) {
      const fields = doc.fields ?? {};
      const date = getStringField(fields, 'date');
      const memberKey = getStringField(fields, 'memberKey');
      if (!date || !memberKey) continue;
      const createdAt = getNumberField(fields, 'createdAt') ?? 0;
      parsedAbsences.push({
        date,
        memberKey,
        reportType: getStringField(fields, 'reportType'),
        reason: getStringField(fields, 'reason'),
        createdAt,
      });
      const key = `${date}_${memberKey}`;
      const existing = earliestAbsenceByKeyDate.get(key);
      if (existing === undefined || createdAt < existing) {
        earliestAbsenceByKeyDate.set(key, createdAt);
      }
    }

    interface RosterEntry {
      name: string;
      fullName: string;
      pastMeetingsCount: number;
    }

    const rosterMap = new Map<string, RosterEntry>();
    for (const doc of memberDocs) {
      const fields = doc.fields ?? {};
      const name = getStringField(fields, 'name');
      const fullName = getStringField(fields, 'fullName') || name;
      const pastCount = getNumberField(fields, 'pastMeetingsCount') ?? 0;
      const docId = doc.name.split('/').pop() ?? '';
      if (docId && name) {
        rosterMap.set(docId, {
          name,
          fullName,
          pastMeetingsCount: Math.max(0, Math.round(pastCount)),
        });
      }
    }

    const parsedAttendance: ParsedAttendanceDoc[] = attendanceDocs
      .map((doc) => {
        const fields = doc.fields ?? {};
        const docId = doc.name.split('/').pop() ?? doc.name;
        const date = getStringField(fields, 'date');
        const memberKey = getStringField(fields, 'memberKey');
        const rawName = getStringField(fields, 'memberName');
        const rosterEntry = rosterMap.get(memberKey);
        const canonicalName = rosterEntry?.fullName || rosterEntry?.name || rawName;
        const enteredAt = getNumberField(fields, 'enteredAt');
        const priorAbsenceCreatedAt =
          date && memberKey ? earliestAbsenceByKeyDate.get(`${date}_${memberKey}`) : undefined;
        const arrivedLate =
          getBooleanField(fields, 'arrivedLate') ||
          (priorAbsenceCreatedAt !== undefined &&
            (enteredAt === null || priorAbsenceCreatedAt <= enteredAt));

        return {
          id: docId,
          date,
          memberKey,
          memberName: canonicalName,
          status: getStringField(fields, 'status'),
          enteredAt,
          leftAt: getNumberField(fields, 'leftAt'),
          actualLeftAt: getNumberField(fields, 'actualLeftAt'),
          durationMinutes: getNumberField(fields, 'durationMinutes'),
          method: getStringField(fields, 'method'),
          forceSignedOut: getBooleanField(fields, 'forceSignedOut'),
          arrivedLate,
          imported: getBooleanField(fields, 'imported'),
        };
      })
      .filter(
        (rec) =>
          Boolean(rec.date) &&
          Boolean(rec.memberKey) &&
          Boolean(rec.memberName) &&
          (rec.status === 'in' || rec.status === 'left')
      );

    // Sort chronologically first so running tally grows meeting-by-meeting since Sept 10
    const chronological = [...parsedAttendance].sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      return (a.enteredAt ?? 0) - (b.enteredAt ?? 0);
    });

    const todayKey = getDateKeyInTimeZone(timeZone);

    interface StudentStats {
      displayName: string;
      pastMeetingsCount: number;
      dates: Set<string>;
      competitionOnSiteDates: Set<string>;
      competitionExcusedDates: Set<string>;
      totalMinutes: number;
      hasTrackedDuration: boolean;
      lastDate: string;
    }

    const statsByMember = new Map<string, StudentStats>();
    for (const [memberKey, member] of rosterMap.entries()) {
      const priorMinutes = PRE_WEBSITE_MINUTES_BY_MEMBER[memberKey] ?? 0;
      statsByMember.set(memberKey, {
        displayName: member.fullName || member.name,
        pastMeetingsCount: member.pastMeetingsCount,
        dates: new Set<string>(),
        competitionOnSiteDates: new Set<string>(),
        competitionExcusedDates: new Set<string>(),
        totalMinutes: priorMinutes,
        hasTrackedDuration: priorMinutes > 0,
        lastDate: '',
      });
    }

    const windowTeamDateSet = new Set<string>();
    const runningTallyByRecordId = new Map<string, number>();

    for (const rec of chronological) {
      const priorMinutes = PRE_WEBSITE_MINUTES_BY_MEMBER[rec.memberKey] ?? 0;
      let stats = statsByMember.get(rec.memberKey);
      if (!stats) {
        stats = {
          displayName: rec.memberName,
          pastMeetingsCount: 0,
          dates: new Set<string>(),
          competitionOnSiteDates: new Set<string>(),
          competitionExcusedDates: new Set<string>(),
          totalMinutes: priorMinutes,
          hasTrackedDuration: priorMinutes > 0,
          lastDate: '',
        };
        statsByMember.set(rec.memberKey, stats);
      }

      stats.dates.add(rec.date);
      runningTallyByRecordId.set(rec.id, stats.pastMeetingsCount + stats.dates.size);

      if (isInCompetitionWindow(rec.date, todayKey)) {
        windowTeamDateSet.add(rec.date);
        stats.competitionOnSiteDates.add(rec.date);
      }

      const mins = computeDurationMinutes(rec);
      const coveredPreWebsite = priorMinutes > 0 && rec.date <= PRE_WEBSITE_END_DATE;
      if (mins !== null && !coveredPreWebsite) {
        stats.totalMinutes += mins;
        stats.hasTrackedDuration = true;
      }
      if (!stats.lastDate || rec.date > stats.lastDate) {
        stats.lastDate = rec.date;
      }
    }

    // Excused absences on held team meeting dates in Dec 1 – Feb 13 count toward the 24-meeting
    // competition percentage (matching src/lib/memberStats.ts), never double-counted with attendance.
    for (const absence of parsedAbsences) {
      if (!isInCompetitionWindow(absence.date, todayKey)) continue;
      if (absence.reportType === 'tardy') continue;
      if (!isExcusedAbsenceReason(absence.reason)) continue;
      if (!windowTeamDateSet.has(absence.date)) continue;
      const stats = statsByMember.get(absence.memberKey);
      if (stats && !stats.competitionOnSiteDates.has(absence.date)) {
        stats.competitionExcusedDates.add(absence.date);
      }
    }

    const summaryHeader = [
      'Student Name',
      'Past Meetings (Sept 10 – Nov 20)',
      'Website Meetings',
      'Total Meetings Since Sept 10',
      'Total Time Here',
      'Total Hours (Decimal)',
      'Last Meeting',
      'Dec 1 – Feb 13 Attendance %',
    ];

    const sortedMemberStats = Array.from(statsByMember.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName)
    );

    const summaryCompetitionStates = sortedMemberStats.map((s) => {
      const counted = s.competitionOnSiteDates.size + s.competitionExcusedDates.size;
      const percent = computeCompetitionSeasonPercent(counted);
      return {
        percent,
        meetsCut: percent >= COMPETITION_MIN_PERCENT,
      };
    });

    const summaryBody = sortedMemberStats.map((s, idx) => [
      s.displayName,
      s.pastMeetingsCount,
      s.dates.size,
      s.pastMeetingsCount + s.dates.size,
      s.hasTrackedDuration ? formatMinutesLabel(s.totalMinutes) : s.dates.size > 0 ? '—' : '0m',
      s.hasTrackedDuration ? Number((s.totalMinutes / 60).toFixed(2)) : 0,
      s.lastDate || '—',
      `${summaryCompetitionStates[idx].percent}%`,
    ]);

    const logHeader = [
      'Date',
      'Name',
      'Clock In Time',
      'Clock Out Time',
      'Time Here',
      'Hours (Decimal)',
      'Running Tally (Meetings Since Sept 10)',
      'Status',
    ];

    const newestFirst = [...parsedAttendance].sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return a.memberName.localeCompare(b.memberName);
    });

    const logBody = newestFirst.map((rec) => {
      const mins = computeDurationMinutes(rec);
      const tally = runningTallyByRecordId.get(rec.id) ?? 1;
      const clockOutLabel =
        rec.status === 'in'
          ? 'In Building'
          : rec.leftAt
            ? isSelfCheckOutAfterCap(rec)
              ? `${formatClockTime(rec.leftAt, timeZone)} (actual ${formatClockTime(rec.actualLeftAt, timeZone)})`
              : formatClockTime(rec.leftAt, timeZone)
            : '—';

      return [
        rec.date,
        rec.memberName,
        formatClockTime(rec.enteredAt, timeZone),
        clockOutLabel,
        rec.status === 'in' ? 'In Progress' : formatMinutesLabel(mins),
        mins !== null ? Number((mins / 60).toFixed(2)) : '',
        tally,
        formatStatusLabel(rec),
      ];
    });

    const tabInfoMap = await ensureTabsExist(spreadsheetId, accessToken, [SUMMARY_TAB, LOG_TAB]);

    const clearRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ranges: [`${SUMMARY_TAB}!A:Z`, `'${LOG_TAB}'!A:Z`],
        }),
      }
    );
    if (!clearRes.ok) {
      const detail = await clearRes.text();
      throw new Error(`Unable to clear Google Sheet ranges (${clearRes.status}): ${detail}`);
    }

    const updateRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          valueInputOption: 'USER_ENTERED',
          data: [
            {
              range: `${SUMMARY_TAB}!A1`,
              values: [summaryHeader, ...summaryBody],
            },
            {
              range: `'${LOG_TAB}'!A1`,
              values: [logHeader, ...logBody],
            },
          ],
        }),
      }
    );

    if (!updateRes.ok) {
      const detail = await updateRes.text();
      throw new Error(`Unable to update Google Sheet values (${updateRes.status}): ${detail}`);
    }

    const summaryTab = tabInfoMap.get(SUMMARY_TAB);
    if (summaryTab) {
      await applySummaryCompetitionFormatting({
        spreadsheetId,
        accessToken,
        summaryTab,
        rowStates: summaryCompetitionStates,
      });
    }

    const updatedAt = Date.now();
    console.log('[sync-sheets] synced', {
      summaryRows: summaryBody.length,
      logRows: logBody.length,
    });

    res.status(200).json({
      synced: true,
      summaryRows: summaryBody.length,
      logRows: logBody.length,
      updatedAt,
    });
  } catch (err: unknown) {
    console.error('[sync-sheets] failed:', err);
    res.status(500).json({
      synced: false,
      error: err instanceof Error ? err.message : 'Google Sheets sync failed',
    });
  }
}
