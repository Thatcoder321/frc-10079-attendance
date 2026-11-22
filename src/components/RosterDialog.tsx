import { useEffect, useRef, useState, type FormEvent } from 'react';
import { addMember, removeMember } from '../lib/attendanceService';
import type { TeamMember } from '../types/attendance';

interface RosterDialogProps {
  open: boolean;
  onClose: () => void;
  members: TeamMember[];
}

const SUBTEAM_OPTIONS = [
  'Mechanical',
  'Controls & Java',
  'CAD & Prototyping',
  'Electrical',
  'Drive Team',
  'Strategy & Scouting',
  'Media & Business',
  'Mentor',
];

export function RosterDialog({ open, onClose, members }: RosterDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [subteam, setSubteam] = useState('Mechanical');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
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

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Enter a full name.');
      return;
    }
    setSaving(true);
    try {
      await addMember(name, subteam);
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
      className="m-auto w-[min(94vw,560px)] max-h-[88vh] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-hidden"
    >
      <div className="flex flex-col max-h-[88vh]">
        <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-center justify-between gap-gutter-md">
          <div>
            <h2 id="roster-dialog-title" className="font-title text-title-lg text-on-surface">
              Manage Team 10079 Roster
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              Add or remove members shown in the check-in dropdown.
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">Full Name</span>
              <input
                type="text"
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Maya Lin"
                className="w-full px-3 py-2 rounded bg-surface border border-outline text-body-md text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">Subteam</span>
              <select
                value={subteam}
                onChange={(e) => setSubteam(e.target.value)}
                className="w-full px-3 py-2 rounded bg-surface border border-outline text-body-md text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              >
                {SUBTEAM_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </label>
          </div>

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

        <div className="overflow-y-auto px-gutter-lg py-gutter-sm flex-1">
          {members.length === 0 ? (
            <p className="py-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
              No members on the roster yet. Add team members above.
            </p>
          ) : (
            <ul className="divide-y divide-outline">
              {members.map((member) => (
                <li key={member.id} className="py-3 flex items-center justify-between gap-gutter-sm">
                  <div>
                    <p className="font-body text-body-md font-medium text-on-surface">
                      {member.name}
                    </p>
                    <p className="font-body text-body-sm text-on-surface-variant">
                      {member.subteam}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeMember(member.id)}
                    className="px-3 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface-variant hover:text-on-surface font-label text-label-sm transition-colors duration-state-change"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  );
}
