/** Multi-day civic decision process for public works.
 * Each settlement's meeting roster debates a proposal over several
 * distinct game-days. Votes are refreshed from the participants'
 * current traits; workers are selected only after approval. */
export interface CivicResident {
  id: number;
  name: string;
  traits: { cooperation: number; intelligence: number; ambition: number; curiosity: number; strength: number };
  militaryPost?: unknown;
  journey?: unknown;
  pregnant?: unknown;
}
export interface CivicProposal {
  phase: string;
  createdDay: number;
  deliberationDays: number;
  lastDeliberationDay: number;
  meetingIds: number[];
  votesFor: number;
  votesAgainst: number;
  workerIds: number[];
}
export type DeliberationResult = 'pending' | 'approved' | 'rejected';

/** Advance at most once per game-day. A proposal needs three days
 * of discussion and a majority (at least three votes) to pass.
 * After seven discussion days without a majority it is rejected. */
export function advanceCivicDeliberation(
  proposal: CivicProposal,
  day: number,
  residents: CivicResident[],
): DeliberationResult {
  if (proposal.phase !== 'proposed') return proposal.phase === 'rejected' ? 'rejected' : 'approved';
  if (day <= proposal.lastDeliberationDay) return 'pending';
  proposal.lastDeliberationDay = day;
  proposal.deliberationDays = Math.max(0, proposal.deliberationDays) + 1;
  const roster = new Map(residents.map(person => [person.id, person]));
  const meeting = proposal.meetingIds.map(id => roster.get(id)).filter((p): p is CivicResident => !!p);
  proposal.votesFor = meeting.filter(p =>
    p.traits.cooperation + p.traits.intelligence + p.traits.ambition + p.traits.curiosity > 175
  ).length;
  proposal.votesAgainst = meeting.length - proposal.votesFor;
  const quorum = Math.max(3, Math.ceil(meeting.length * 0.5));
  if (proposal.deliberationDays >= 3 && proposal.votesFor >= quorum) return 'approved';
  if (proposal.deliberationDays >= 7) return 'rejected';
  return 'pending';
}
