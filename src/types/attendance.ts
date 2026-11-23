export type AttendanceStatus = 'in' | 'left' | 'absent' | 'none';

export type VerificationMethod = 'QR' | 'PIN' | 'Admin';

export interface TeamMember {
  id: string;
  name: string;
  subteam: string;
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
