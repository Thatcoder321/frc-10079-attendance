const SAVED_MEMBER_STORAGE_KEY = 'frc10079_selected_member_v1';

export interface SavedMemberSelection {
  isManualMode: boolean;
  selectedMemberId: string;
  manualName: string;
}

export function loadSavedMember(): SavedMemberSelection | null {
  try {
    const raw = localStorage.getItem(SAVED_MEMBER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedMemberSelection>;
    return {
      isManualMode: Boolean(parsed.isManualMode),
      selectedMemberId: typeof parsed.selectedMemberId === 'string' ? parsed.selectedMemberId : '',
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
