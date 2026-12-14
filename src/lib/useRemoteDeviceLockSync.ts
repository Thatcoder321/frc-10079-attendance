import { useEffect } from 'react';
import { reconcileRemoteDeviceLock, type LockedDeviceMember } from './memberStorage';
import type { TeamMember } from '../types/attendance';

/**
 * Clears the local device name lock if an admin remotely invalidated locks
 * for the locked member after this browser's lock was created.
 */
export function useRemoteDeviceLockSync(
  lockedMember: LockedDeviceMember | null,
  members: TeamMember[]
): void {
  useEffect(() => {
    reconcileRemoteDeviceLock(lockedMember, members);
  }, [lockedMember, members]);
}
