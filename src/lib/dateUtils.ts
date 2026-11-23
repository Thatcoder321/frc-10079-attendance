import { useEffect, useState } from 'react';

// Set to false to restore strict Mon & Thu · 3:15 PM – 5:30 PM (6:00 PM auto force sign-out)
export const TEST_OPEN_ALL_DAY = false;

export const MEETING_DAYS = [1, 4] as const; // Monday (1) & Thursday (4)
export const MEETING_START_HOUR = 15; // 3:15 PM
export const MEETING_START_MINUTE = 15;
export const MEETING_END_HOUR = 17; // 5:30 PM (max counted attendance time)
export const MEETING_END_MINUTE = 30;
export const FORCE_SIGNOUT_HOUR = 18; // 6:00 PM (auto force sign-out cutoff)
export const FORCE_SIGNOUT_MINUTE = 0;
export const MEETING_SCHEDULE_LABEL = 'Mon & Thu · 3:15 PM – 5:30 PM';

export type MeetingSessionState = 'no-meeting' | 'before' | 'active' | 'grace' | 'ended';

export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function isMeetingDay(dateKey: string): boolean {
  const day = parseDateKey(dateKey).getDay();
  return day === 1 || day === 4;
}

export function getMeetingWindow(dateKey: string): {
  startMs: number;
  endMs: number;
  forceSignOutMs: number;
} {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (TEST_OPEN_ALL_DAY) {
    const start = new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
    const end = new Date(y, (m || 1) - 1, d || 1, 23, 59, 0, 0);
    const forceSignOut = new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999);
    return {
      startMs: start.getTime(),
      endMs: end.getTime(),
      forceSignOutMs: forceSignOut.getTime(),
    };
  }
  const start = new Date(y, (m || 1) - 1, d || 1, MEETING_START_HOUR, MEETING_START_MINUTE, 0, 0);
  const end = new Date(y, (m || 1) - 1, d || 1, MEETING_END_HOUR, MEETING_END_MINUTE, 0, 0);
  const forceSignOut = new Date(
    y,
    (m || 1) - 1,
    d || 1,
    FORCE_SIGNOUT_HOUR,
    FORCE_SIGNOUT_MINUTE,
    0,
    0
  );
  return {
    startMs: start.getTime(),
    endMs: end.getTime(),
    forceSignOutMs: forceSignOut.getTime(),
  };
}

export function getMeetingSessionState(
  dateKey: string,
  now: Date = new Date()
): MeetingSessionState {
  if (!TEST_OPEN_ALL_DAY && !isMeetingDay(dateKey)) {
    return 'no-meeting';
  }
  const { startMs, endMs, forceSignOutMs } = getMeetingWindow(dateKey);
  const nowMs = now.getTime();
  if (nowMs < startMs) return 'before';
  if (nowMs <= endMs) return 'active';
  if (nowMs < forceSignOutMs) return 'grace';
  return 'ended';
}

export function formatDisplayDate(dateKey: string): string {
  const date = parseDateKey(dateKey);
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

export function formatShortDate(dateKey: string): string {
  const todayKey = getLocalDateKey();
  const date = parseDateKey(dateKey);
  if (dateKey === todayKey) {
    const monthDay = date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
    return `Today, ${monthDay}`;
  }
  return date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** Returns the next Monday or Thursday strictly after `fromDate`. */
export function getNextMeetingDateKey(fromDate: Date = new Date()): string {
  const cursor = new Date(fromDate);
  for (let i = 1; i <= 7; i++) {
    cursor.setDate(cursor.getDate() + 1);
    const day = cursor.getDay();
    if (day === 1 || day === 4) {
      return getLocalDateKey(cursor);
    }
  }
  cursor.setDate(fromDate.getDate() + 3);
  return getLocalDateKey(cursor);
}

/** Returns today if today is Mon/Thu and not yet past 5:30 PM; otherwise the next Mon/Thu. */
export function getUpcomingMeetingDateKey(fromDate: Date = new Date()): string {
  const todayKey = getLocalDateKey(fromDate);
  const state = getMeetingSessionState(todayKey, fromDate);
  if (state === 'before' || state === 'active') {
    return todayKey;
  }
  return getNextMeetingDateKey(fromDate);
}

/** Returns the next Monday or Thursday strictly after `dateKey`. */
export function getFollowingMeetingDateKey(dateKey: string): string {
  return getNextMeetingDateKey(parseDateKey(dateKey));
}

export function formatTime(ms: number | null): string {
  if (!ms) return '—';
  const d = new Date(ms);
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDuration(
  enteredAt: number | null,
  leftAt: number | null,
  nowMs: number = Date.now()
): string {
  if (!enteredAt) return '—';
  const end = leftAt ?? nowMs;
  const diffMin = Math.max(0, Math.floor((end - enteredAt) / 60000));
  if (diffMin < 1) return '< 1m';
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export function getTimeUntilMidnight(now: Date = new Date()): string {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const diffMs = Math.max(0, midnight.getTime() - now.getTime());
  const totalMin = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return `${hours}h ${mins}m`;
}

export function slugifyMemberKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'guest-member';
}

export function generateSixDigitPin(): string {
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  return String(array[0] % 1000000).padStart(6, '0');
}

export function formatSpacedPin(pin: string): string {
  const clean = pin.replace(/\D/g, '').padStart(6, '0').slice(0, 6);
  return `${clean.slice(0, 3)} ${clean.slice(3, 6)}`;
}

export function generateQrToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function useCurrentDateKey(): string {
  const [dateKey, setDateKey] = useState<string>(() => getLocalDateKey());

  useEffect(() => {
    const checkDate = () => {
      const latest = getLocalDateKey();
      setDateKey((prev) => (prev === latest ? prev : latest));
    };
    const interval = window.setInterval(checkDate, 15000);
    const onVisibility = () => {
      if (!document.hidden) checkDate();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return dateKey;
}
