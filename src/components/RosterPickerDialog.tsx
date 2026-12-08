import { useEffect, useMemo, useRef, useState } from 'react';
import { StatusBadge } from './StatusBadge';
import type { AttendanceStatus, TeamMember } from '../types/attendance';

interface RosterPickerDialogProps {
  open: boolean;
  onClose: () => void;
  members: TeamMember[];
  selectedMemberId?: string;
  onSelectMember: (member: TeamMember) => void;
  onChooseManual?: () => void;
  allowManual?: boolean;
  title?: string;
  getStatus?: (
    member: TeamMember
  ) => { status: AttendanceStatus; forceSignedOut?: boolean; arrivedLate?: boolean };
}

export function RosterPickerDialog({
  open,
  onClose,
  members,
  selectedMemberId,
  onSelectMember,
  onChooseManual,
  allowManual = true,
  title = 'Pick Your Name',
  getStatus,
}: RosterPickerDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      setSearch('');
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };

    // Safari backdrop-click fallback
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [onClose]);

  const canEnterManually = allowManual && Boolean(onChooseManual);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.fullName?.toLowerCase().includes(q) ?? false)
    );
  }, [members, search]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="roster-picker-title"
      className="m-auto w-[min(94vw,500px)] max-h-[85vh] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-hidden"
    >
      <div className="flex flex-col max-h-[85vh]">
        {/* Header */}
        <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-center justify-between gap-gutter-md shrink-0">
          <div>
            <h2 id="roster-picker-title" className="font-title text-title-lg text-on-surface">
              {title}
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              {members.length} {members.length === 1 ? 'member' : 'members'} on roster
            </p>
          </div>
          <button
            type="button"
            aria-label="Close roster picker"
            onClick={() => dialogRef.current?.close()}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {/* Search Input */}
        <div className="px-gutter-lg py-gutter-sm border-b border-outline bg-surface-canvas shrink-0">
          <div className="relative flex items-center">
            <span
              className="material-symbols-outlined text-[20px] text-on-surface-variant absolute left-3.5 pointer-events-none"
              aria-hidden="true"
            >
              search
            </span>
            <input
              type="search"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name..."
              aria-label="Search roster"
              className="w-full pl-11 pr-gutter-md py-2.5 rounded-full bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
            />
          </div>
        </div>

        {/* Scrollable Roster List */}
        <div className="overflow-y-auto p-gutter-sm flex-1">
          {filteredMembers.length === 0 ? (
            <div className="py-gutter-xl px-gutter-md text-center flex flex-col items-center gap-gutter-sm">
              <p className="font-body text-body-md text-on-surface-variant">
                {members.length === 0
                  ? 'No members have been added to the roster yet.'
                  : `No roster member matches "${search.trim()}".`}
              </p>
              {canEnterManually && onChooseManual ? (
                <button
                  type="button"
                  onClick={() => {
                    onChooseManual();
                    dialogRef.current?.close();
                  }}
                  className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    edit
                  </span>
                  <span>Enter name manually</span>
                </button>
              ) : (
                <p className="font-body text-body-sm text-on-surface-variant">
                  Don’t see your name? Ask a mentor or admin to add you to the roster.
                </p>
              )}
            </div>
          ) : (
            <ul className="flex flex-col gap-1" role="listbox" aria-label="Team 10079 Roster">
              {filteredMembers.map((member) => {
                const isSelected = member.id === selectedMemberId;
                const statusInfo = getStatus ? getStatus(member) : null;

                return (
                  <li key={member.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onSelectMember(member);
                        dialogRef.current?.close();
                      }}
                      className={`w-full px-gutter-md py-3 rounded-md border text-left flex items-center justify-between gap-gutter-md transition-colors duration-state-change ${
                        isSelected
                          ? 'bg-primary-container border-primary text-on-surface'
                          : 'bg-surface border-transparent hover:bg-surface-hover text-on-surface'
                      }`}
                    >
                      <span className="font-body text-body-md font-medium text-on-surface truncate">
                        {member.name}
                      </span>

                      <div className="flex items-center gap-gutter-sm shrink-0">
                        {statusInfo && (
                          <StatusBadge
                            status={statusInfo.status}
                            forceSignedOut={statusInfo.forceSignedOut}
                            arrivedLate={statusInfo.arrivedLate}
                            compact
                          />
                        )}
                        {isSelected && (
                          <span
                            className="material-symbols-outlined text-[20px] text-primary"
                            aria-hidden="true"
                          >
                            check_circle
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <footer className="px-gutter-lg py-gutter-md border-t border-outline bg-surface-canvas flex flex-wrap items-center justify-between gap-gutter-sm shrink-0">
          {canEnterManually && onChooseManual ? (
            <>
              <span className="font-body text-body-sm text-on-surface-variant">
                Not on the roster?
              </span>
              <button
                type="button"
                onClick={() => {
                  onChooseManual();
                  dialogRef.current?.close();
                }}
                className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  edit
                </span>
                <span>Enter name manually</span>
              </button>
            </>
          ) : (
            <span className="font-body text-body-sm text-on-surface-variant">
              Don’t see your name? Ask a mentor or admin to add you to the roster.
            </span>
          )}
        </footer>
      </div>
    </dialog>
  );
}
