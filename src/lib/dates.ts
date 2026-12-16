/** "Dec 14, 2026" from an ISO timestamp, or from SQLite's "2026-12-14 08:30:00", which is UTC. */
export function formatDate(dateString: string): string {
  const isoCandidate = dateString.includes('T') ? dateString : dateString.replace(' ', 'T') + 'Z';
  const parsed = new Date(isoCandidate);
  if (Number.isNaN(parsed.getTime())) return dateString;
  return parsed.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
