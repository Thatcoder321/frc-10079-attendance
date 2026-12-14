export type AttendanceStatus = 'in' | 'left' | 'absent' | 'none';

export type VerificationMethod = 'QR' | 'PIN' | 'Admin';

export interface TeamMember {
  id: string;
  name: string;
  subteam: string;
  fullName?: string;
  pastMeetingsCount?: number;
  deviceLockResetBefore?: number;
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
  actualLeftAt?: number | null; // Raw check-out time when signed out past meeting endTime
  method: VerificationMethod | null;
  forceSignedOut?: boolean;
  arrivedLate?: boolean;
  durationMinutes?: number | null;
  imported?: boolean;
  absenceReason?: string;
  absenceNote?: string;
  updatedAt: number;
}

export type AbsenceReportType = 'absence' | 'tardy';

export interface AbsenceRecord {
  id: string;
  date: string; // YYYY-MM-DD
  memberKey: string;
  memberName: string;
  subteam: string;
  reportType?: AbsenceReportType; // Defaults to 'absence' for existing records
  expectedArrivalTime?: string; // Optional "HH:MM" for tardies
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

export interface DateRangeOverride {
  startDate: string; // YYYY-MM-DD (inclusive)
  endDate: string; // YYYY-MM-DD (inclusive)
  label?: string;
}

export interface WeekdayTimeOverride {
  startTime: string; // "HH:MM"
  endTime?: string; // If omitted, startTime + regular meeting duration
  forceSignOutTime?: string; // If omitted, endTime + regular grace duration
}

export interface DateScheduleOverride {
  date: string; // YYYY-MM-DD
  isMeeting: boolean;
  label?: string;
  startTime?: string;
  endTime?: string;
  forceSignOutTime?: string;
}

export interface SchedulePhase {
  effectiveFrom: string; // YYYY-MM-DD (inclusive)
  meetingDays: number[]; // 0=Sun .. 6=Sat
  weekdayTimes?: Record<string, WeekdayTimeOverride>; // key = "0".."6"
}

export interface MeetingSchedule {
  meetingDays: number[]; // 0=Sun .. 6=Sat
  startTime: string; // "HH:MM"
  endTime: string; // "HH:MM" (max counted attendance time)
  forceSignOutTime: string; // "HH:MM" (auto force sign-out cutoff)
  openAllDayOverride?: boolean;
  noSchoolRanges?: DateRangeOverride[];
  schedulePhases?: SchedulePhase[];
  dateOverrides?: DateScheduleOverride[];
  forceSignOutPolicyVersion?: number;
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
