import type { TeamMember } from '../types/attendance';

const SAVED_MEMBER_STORAGE_KEY = 'frc10079_selected_member_v1';
const LOCKED_MEMBER_STORAGE_KEY = 'frc10079_locked_member_v1';
const DEVICE_LOCK_EVENT = 'frc10079:device-member-lock-change';

export interface SavedMemberSelection {
  isManualMode: boolean;
  selectedMemberId: string;
  manualName: string;
}

export interface LockedDeviceMember {
  memberId: string;
  memberName: string;
  lockedAt: number;
  lockedBy: 'check-in' | 'absence';
}

export function loadSavedMember(): SavedMemberSelection | null {
  try {
    const raw = localStorage.getItem(SAVED_MEMBER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedMemberSelection>;
    const rawMemberId = typeof parsed.selectedMemberId === 'string' ? parsed.selectedMemberId : '';
    return {
      isManualMode: Boolean(parsed.isManualMode),
      selectedMemberId: rawMemberId === 'aaron' ? 'aaryan' : rawMemberId,
      manualName: typeof parsed.manualName === 'string' ? parsed.manualName : '',
    };
  } catch {
    return null;
  }
}

export function saveSelectedMember(selection: SavedMemberSelection): void {
  try {
    localStorage.setItem(SAVED_MEMBER_STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

export function loadLockedDeviceMember(): LockedDeviceMember | null {
  try {
    const raw = localStorage.getItem(LOCKED_MEMBER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LockedDeviceMember>;
    const rawMemberId = typeof parsed.memberId === 'string' ? parsed.memberId.trim() : '';
    const rawMemberName = typeof parsed.memberName === 'string' ? parsed.memberName.trim() : '';
    if (!rawMemberId || !rawMemberName) return null;
    const memberId = rawMemberId === 'aaron' ? 'aaryan' : rawMemberId;
    const memberName =
      rawMemberId === 'aaron' && rawMemberName.toLowerCase() === 'aaron'
        ? 'Aaryan'
        : rawMemberName;
    return {
      memberId,
      memberName,
      lockedAt:
        typeof parsed.lockedAt === 'number' && Number.isFinite(parsed.lockedAt)
          ? parsed.lockedAt
          : 0,
      lockedBy: parsed.lockedBy === 'absence' ? 'absence' : 'check-in',
    };
  } catch {
    return null;
  }
}

export function lockDeviceMember(input: {
  memberId: string;
  memberName: string;
  lockedBy: 'check-in' | 'absence';
  minLockedAt?: number;
}): LockedDeviceMember {
  const existing = loadLockedDeviceMember();
  if (existing) {
    return existing;
  }

  const nextLock: LockedDeviceMember = {
    memberId: input.memberId.trim(),
    memberName: input.memberName.trim(),
    lockedAt: Math.max(Date.now(), input.minLockedAt ?? 0),
    lockedBy: input.lockedBy,
  };

  try {
    localStorage.setItem(LOCKED_MEMBER_STORAGE_KEY, JSON.stringify(nextLock));
    localStorage.setItem(
      SAVED_MEMBER_STORAGE_KEY,
      JSON.stringify({
        isManualMode: false,
        selectedMemberId: nextLock.memberId,
        manualName: '',
      } satisfies SavedMemberSelection)
    );
    window.dispatchEvent(new CustomEvent(DEVICE_LOCK_EVENT));
  } catch {
    // Ignore storage quota / private mode restrictions
  }

  return nextLock;
}

export function clearLockedDeviceMember(): void {
  try {
    localStorage.removeItem(LOCKED_MEMBER_STORAGE_KEY);
    localStorage.removeItem(SAVED_MEMBER_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(DEVICE_LOCK_EVENT));
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

export function reconcileRemoteDeviceLock(
  lockedMember: LockedDeviceMember | null,
  members: TeamMember[]
): boolean {
  if (!lockedMember || members.length === 0) return false;
  const rosterMember = members.find((m) => m.id === lockedMember.memberId);
  if (
    !rosterMember ||
    typeof rosterMember.deviceLockResetBefore !== 'number' ||
    !Number.isFinite(rosterMember.deviceLockResetBefore)
  ) {
    return false;
  }
  if (lockedMember.lockedAt <= rosterMember.deviceLockResetBefore) {
    clearLockedDeviceMember();
    return true;
  }
  return false;
}

export function subscribeLockedDeviceMember(
  cb: (locked: LockedDeviceMember | null) => void
): () => void {
  const emit = () => cb(loadLockedDeviceMember());
  emit();

  const onLocal = () => emit();
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === LOCKED_MEMBER_STORAGE_KEY) {
      emit();
    }
  };

  window.addEventListener(DEVICE_LOCK_EVENT, onLocal);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(DEVICE_LOCK_EVENT, onLocal);
    window.removeEventListener('storage', onStorage);
  };
}
