import assert from 'node:assert/strict';
import test from 'node:test';
import { authDomainFor } from '../src/lib/auth-domain.ts';

test('Google sign-in names our own address on the live site only', () => {
  assert.equal(authDomainFor('cinema-gate.vercel.app'), 'cinema-gate.vercel.app');
  for (const host of ['localhost', 'cinema-gate.onrender.com', 'cinema-gate-git-main-someone.vercel.app']) {
    assert.equal(authDomainFor(host), 'cinema-gate-a0d5f.firebaseapp.com');
  }
});
