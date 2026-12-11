import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OWNER_ADMIN_USERNAME,
  extractCookieToken,
  isAuthorizedOwnerAdmin,
  type UserRecord,
} from '../src/server/auth.ts';
import { hashPassword, verifyPassword } from '../src/server/crypto.ts';

function makeUser(overrides: Partial<UserRecord>): UserRecord {
  return {
    id: 1,
    uid: 'u_1',
    username: 'Afa',
    countryCode: '+855',
    phone: null,
    email: null,
    displayName: 'Afa',
    passwordHash: null,
    role: 'super_admin',
    status: 'active',
    isVerified: true,
    verificationChannel: null,
    verificationCode: null,
    verifiedAt: null,
    approvedByUserId: null,
    approvedAt: null,
    rejectionReason: null,
    ageConfirmed: true,
    jurisdictionCode: 'GLOBAL',
    inviteCode: 'TESTCODE',
    referredById: null,
    vipLevel: 0,
    language: 'en',
    lastLoginAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

test('Owner-only Big Admin gate accepts ONLY active super_admin username Afa', () => {
  assert.equal(OWNER_ADMIN_USERNAME, 'Afa');
  assert.equal(isAuthorizedOwnerAdmin(makeUser({ username: 'Afa', role: 'super_admin', status: 'active' })), true);

  // Reject any other username, even with super_admin role
  assert.equal(isAuthorizedOwnerAdmin(makeUser({ username: 'sbxrmadm53482', role: 'super_admin', status: 'active' })), false);
  assert.equal(isAuthorizedOwnerAdmin(makeUser({ username: 'sbxrmadm32250', role: 'super_admin', status: 'active' })), false);
  assert.equal(isAuthorizedOwnerAdmin(makeUser({ username: 'aa001', role: 'finance', status: 'active' })), false);
  assert.equal(isAuthorizedOwnerAdmin(makeUser({ username: 'afa', role: 'super_admin', status: 'active' })), false);

  // Reject suspended or non-super_admin Afa
  assert.equal(isAuthorizedOwnerAdmin(makeUser({ username: 'Afa', role: 'super_admin', status: 'suspended' })), false);
  assert.equal(isAuthorizedOwnerAdmin(makeUser({ username: 'Afa', role: 'admin', status: 'active' })), false);
  assert.equal(isAuthorizedOwnerAdmin(makeUser({ username: 'Afa', role: 'player', status: 'active' })), false);
  assert.equal(isAuthorizedOwnerAdmin(null), false);
});

test('extractCookieToken parses wingo_admin_session HttpOnly cookie safely', () => {
  const token = 'a'.repeat(64);
  assert.equal(extractCookieToken(`foo=bar; wingo_admin_session=${token}; baz=1`, 'wingo_admin_session'), token);
  assert.equal(extractCookieToken('foo=bar', 'wingo_admin_session'), null);
  assert.equal(extractCookieToken(undefined, 'wingo_admin_session'), null);
});

test('Password hashing uses unique random salt and rejects wrong passwords', () => {
  const h1 = hashPassword('OwnerPrivatePass123!');
  const h2 = hashPassword('OwnerPrivatePass123!');
  assert.notEqual(h1, h2);
  assert.equal(h1.startsWith('scrypt:'), true);
  assert.equal(verifyPassword('OwnerPrivatePass123!', h1), true);
  assert.equal(verifyPassword('WrongPassword123!', h1), false);
  assert.equal(verifyPassword('OwnerPrivatePass123!', null), false);
});
