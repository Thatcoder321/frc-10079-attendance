import { slugifyMemberKey } from './dateUtils';
import type { TeamMember } from '../types/attendance';

export function getLastName(fullName: string): string {
  const parts = fullName.trim().replace(/\s+/g, ' ').split(' ');
  return parts.length > 1 ? parts.slice(1).join(' ') : '';
}

export function getLastInitial(fullName: string): string {
  const last = getLastName(fullName);
  return last ? last[0].toUpperCase() : '';
}

export type MemberMatchResult =
  | { kind: 'empty' }
  | { kind: 'roster'; member: TeamMember }
  | {
      kind: 'ambiguous';
      firstName: string;
      candidates: TeamMember[];
      needsFullLastName: boolean;
    }
  | { kind: 'guest'; displayName: string; memberKey: string };

export function resolveTypedMember(
  input: string,
  lastInitial: string,
  members: TeamMember[]
): MemberMatchResult {
  const trimmed = input.trim().replace(/\s+/g, ' ');
  if (!trimmed) {
    return { kind: 'empty' };
  }

  const normalizedInput = trimmed.toLowerCase();
  const inputSlug = slugifyMemberKey(trimmed);

  // 1. Exact full-name match (case-insensitive or matching roster ID)
  const exactMatch = members.find(
    (m) => m.name.trim().toLowerCase() === normalizedInput || m.id === inputSlug
  );
  if (exactMatch) {
    return { kind: 'roster', member: exactMatch };
  }

  // 2. Split into first word + optional last-name/initial part
  const parts = trimmed.split(' ');
  const firstRaw = parts[0];
  const firstLower = firstRaw.toLowerCase();
  const lastPartFromInput = parts.slice(1).join(' ').trim().replace(/\.$/, '').toLowerCase();
  const cleanInitial = lastInitial.trim().replace(/\.$/, '').toLowerCase();
  const effectiveLastPrefix = lastPartFromInput || cleanInitial;

  const firstNameMatches = members.filter((m) => {
    const mFirst = m.name.trim().replace(/\s+/g, ' ').split(' ')[0]?.toLowerCase() || '';
    return mFirst === firstLower;
  });

  if (firstNameMatches.length === 0) {
    const displayName =
      !lastPartFromInput && cleanInitial
        ? `${firstRaw} ${cleanInitial.toUpperCase()}.`
        : trimmed;
    return {
      kind: 'guest',
      displayName,
      memberKey: slugifyMemberKey(displayName),
    };
  }

  // Unique first name on the roster: last name doesn't matter
  if (firstNameMatches.length === 1) {
    return { kind: 'roster', member: firstNameMatches[0] };
  }

  // Multiple roster members share this first name -> last initial (or full last name) is expected
  if (!effectiveLastPrefix) {
    return {
      kind: 'ambiguous',
      firstName: firstRaw,
      candidates: firstNameMatches,
      needsFullLastName: false,
    };
  }

  let matched = firstNameMatches.filter((m) =>
    getLastName(m.name).toLowerCase().startsWith(effectiveLastPrefix)
  );

  // Also allow matching by first letter of last name when the roster entry stores an initial (e.g. "Alex C" vs "Alex Chen")
  if (matched.length === 0 && effectiveLastPrefix.length >= 1) {
    const targetInitial = effectiveLastPrefix[0];
    matched = firstNameMatches.filter(
      (m) => getLastInitial(m.name).toLowerCase() === targetInitial
    );
  }

  if (matched.length === 1) {
    return { kind: 'roster', member: matched[0] };
  }

  if (matched.length > 1) {
    return {
      kind: 'ambiguous',
      firstName: firstRaw,
      candidates: matched,
      needsFullLastName: true,
    };
  }

  const displayName =
    !lastPartFromInput && cleanInitial
      ? `${firstRaw} ${cleanInitial.toUpperCase()}.`
      : trimmed;
  return {
    kind: 'guest',
    displayName,
    memberKey: slugifyMemberKey(displayName),
  };
}
