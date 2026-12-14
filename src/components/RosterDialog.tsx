import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { addMember, removeMember, resetMemberDeviceLock } from '../lib/attendanceService';
import { slugifyMemberKey } from '../lib/dateUtils';
import { getLastName } from '../lib/memberMatcher';
import type { TeamMember } from '../types/attendance';

interface RosterDialogProps {
  open: boolean;
  onClose: () => void;
  members: TeamMember[];
}

export function RosterDialog({ open, onClose, members }: RosterDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setResetNotice('');
      setError('');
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
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  const duplicateFirstWarning = useMemo(() => {
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (!trimmed) return '';
    const firstLower = trimmed.split(' ')[0]?.toLowerCase() || '';
    const hasLast = Boolean(getLastName(trimmed));
    const sameFirst = members.filter(
      (m) => (m.name.trim().split(' ')[0]?.toLowerCase() || '') === firstLower
    );
    if (sameFirst.length > 0 && !hasLast) {
      return `"${sameFirst[0].name}" is already on the roster. Add a last initial (e.g., ${trimmed} K) so both people stay distinct.`;
    }
    return '';
  }, [members, name]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.fullName?.toLowerCase().includes(q) ?? false)
    );
  }, [memberSearch, members]);

  const handleResetMemberLock = async (member: TeamMember) => {
    if (
      !window.confirm(
        `Clear the device name lock for ${member.name}? Any device locked to ${member.name} before right now will be unlocked the next time it opens the site.`
      )
    ) {
      return;
    }

    setError('');
    setResetNotice('');
    setResettingId(member.id);
    try {
      await resetMemberDeviceLock(member);
      setResetNotice(
        `Device lock cleared for ${member.name}. The affected device will unlock the next time it loads or checks the site.`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to clear device lock.');
    } finally {
      setResettingId(null);
    }
  };

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmed = name.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
      setError('Enter a name.');
      return;
    }

    const newSlug = slugifyMemberKey(trimmed);
    if (members.some((m) => m.id === newSlug)) {
      setError(`"${trimmed}" is already on the roster. Include a last initial if this is a different person.`);
      return;
    }

    setSaving(true);
    try {
      await addMember(trimmed, '');
      setName('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to add member.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="roster-dialog-title"
      className="m-auto w-[min(94vw,520px)] max-h-[88vh] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-hidden"
    >
      <div className="flex flex-col max-h-[88vh]">
        <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-center justify-between gap-gutter-md">
          <div>
            <h2 id="roster-dialog-title" className="font-title text-title-lg text-on-surface">
              Manage Team 10079 Roster
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              First names are enough, add a last initial only if two members share a first name.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close roster dialog"
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        <form onSubmit={handleAdd} className="p-gutter-lg border-b border-outline flex flex-col gap-gutter-sm bg-surface-canvas">
          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface">Member Name</span>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError('');
              }}
              placeholder="e.g., Nethul (or Alex C if two share a first name)"
              className="w-full px-3 py-2.5 rounded bg-surface border border-outline text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
            />
          </label>

          {duplicateFirstWarning && !error && (
            <p className="font-body text-body-sm text-on-primary-container">
              {duplicateFirstWarning}
            </p>
          )}

          {error && (
            <p role="alert" className="font-body text-body-sm text-on-surface">
              {error}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                person_add
              </span>
              <span>{saving ? 'Adding...' : 'Add Member'}</span>
            </button>
          </div>
        </form>

         <div className="overflow-y-auto px-gutter-lg py-gutter-sm flex-1 flex flex-col gap-gutter-xs">
          {members.length > 0 && (
            <div className="pt-1 pb-1 sticky top-0 bg-surface z-10 flex flex-col gap-gutter-xs">
              <div className="relative flex items-center">
                <span
                  className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3 pointer-events-none"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  type="search"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder={`Search ${members.length} members...`}
                  aria-label="Search roster members"
                  className="w-full pl-9 pr-3 py-1.5 rounded-full bg-surface-canvas border border-outline text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                />
              </div>
              {resetNotice && (
                <div
                  role="status"
                  className="rounded-md bg-primary-container/60 border border-primary/30 px-gutter-md py-2 flex items-start gap-gutter-xs text-on-primary-container"
                >
                  <span className="material-symbols-outlined text-[17px] shrink-0 mt-0.5" aria-hidden="true">
                    lock_open
                  </span>
                  <span className="font-body text-body-sm">{resetNotice}</span>
                </div>
              )}
            </div>
          )}

          {members.length === 0 ? (
            <p className="py-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
              No members on the roster yet. Add team members above. 
            </p>
          ) : filteredMembers.length === 0 ? (
            <p className="py-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
              No roster member matches “{memberSearch.trim()}”.
            </p>
          ) : (
            <ul className="divide-y divide-outline">
              {filteredMembers.map((member) => (
                <li key={member.id} className="py-3 flex items-center justify-between gap-gutter-sm">
                  <div className="min-w-0">
                    <p className="font-body text-body-md font-medium text-on-surface truncate">
                      {member.name}
                    </p>
                    {member.fullName && member.fullName !== member.name && (
                      <p className="font-body text-body-sm text-on-surface-variant truncate">
                        {member.fullName}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-gutter-xs shrink-0">
                    <button
                      type="button"
                      disabled={resettingId === member.id}
                      onClick={() => handleResetMemberLock(member)}
                      title={`Remotely clear any device locked to ${member.name}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface-variant hover:text-on-surface font-label text-label-sm transition-colors duration-state-change disabled:opacity-50"
                    >
                      <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                        lock_open
                      </span>
                      <span>{resettingId === member.id ? 'Clearing...' : 'Reset Lock'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeMember(member.id)}
                      className="px-3 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface-variant hover:text-on-surface font-label text-label-sm transition-colors duration-state-change"
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  );
}
