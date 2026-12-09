export type AttendanceStatus = 'in' | 'left' | 'absent' | 'none';

export type VerificationMethod = 'QR' | 'PIN' | 'Admin';

export interface TeamMember {
  id: string;
  name: string;
  subteam: string;
  fullName?: string;
  pastMeetingsCount?: number;
  createdAt: number;
}

export interface AttendanceRecord {
  id: string;
  date: string; // YYYY-MM-DD
  memberKey: string;
  memberName: string;
  subteam: string;
  status: AttendanceStatus;
  enteredAt: number | null;
  leftAt: number | null;
  method: VerificationMethod | null;
  forceSignedOut?: boolean;
  arrivedLate?: boolean;
  durationMinutes?: number | null;
  imported?: boolean;
  absenceReason?: string;
  absenceNote?: string;
  updatedAt: number;
}

export interface AbsenceRecord {
  id: string;
  date: string; // YYYY-MM-DD
  memberKey: string;
  memberName: string;
  subteam: string;
  reason: string;
  note: string;
  createdAt: number;
  excusedAt?: number;
  excusedBy?: string;
  previousReason?: string;
}

export interface DailyCode {
  date: string; // YYYY-MM-DD
  pin: string; // 6 digits e.g. "482917"
  qrToken: string; // random hex token
  createdAt: number;
  rotatedAt: number;
  rotatedBy: string;
}

export interface AdminUser {
  uid: string;
  email: string;
  displayName: string;
  isDemo: boolean;
}

export interface MeetingSchedule {
  meetingDays: number[]; // 0=Sun .. 6=Sat
  startTime: string; // "HH:MM"
  endTime: string; // "HH:MM" (max counted attendance time)
  forceSignOutTime: string; // "HH:MM" (auto force sign-out cutoff)
  openAllDayOverride?: boolean;
  updatedAt?: number;
  updatedBy?: string;
}

export type AbsenceEmailMode = 'digest' | 'individual';

export interface EmailNotificationSettings {
  mode: AbsenceEmailMode;
  testMode: boolean;
  testModeOnlyMe: boolean;
  updatedAt?: number;
  updatedBy?: string;
}
