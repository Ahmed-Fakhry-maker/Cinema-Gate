const LIVE_HOST = 'cinema-gate.vercel.app';

/**
 * The address Google names in its sign-in window. The live site uses its own, which vercel.json forwards to
 * Firebase. Anywhere else would be refused: Google accepts only the addresses listed for this project.
 */
export function authDomainFor(hostname: string): string {
  return hostname === LIVE_HOST ? LIVE_HOST : 'cinema-gate-a0d5f.firebaseapp.com';
}
