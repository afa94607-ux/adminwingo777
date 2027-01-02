import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCustomerSummaryFromRows, isEligibleCustomerRole } from '../src/server/customerStats.ts';

test('Customer summary includes only eligible player/agent roles and excludes admin/master accounts', () => {
  const sampleUsers = [
    { role: 'player', status: 'active', vipLevel: 0 },
    { role: 'player', status: 'active', vipLevel: 2 },
    { role: 'player', status: 'suspended', vipLevel: 1 },
    { role: 'player', status: 'pending_verification', vipLevel: 0 },
    { role: 'player', status: 'rejected', vipLevel: 0 },
    { role: 'agent', status: 'active', vipLevel: 0 },
    { role: 'super_admin', status: 'active', vipLevel: 5 },
    { role: 'admin', status: 'active', vipLevel: 0 },
    { role: 'finance', status: 'active', vipLevel: 0 },
    { role: 'master', status: 'active', vipLevel: 0 },
  ];

  assert.equal(isEligibleCustomerRole('player'), true);
  assert.equal(isEligibleCustomerRole('agent'), true);
  assert.equal(isEligibleCustomerRole('super_admin'), false);
  assert.equal(isEligibleCustomerRole('admin'), false);
  assert.equal(isEligibleCustomerRole('master'), false);

  const summary = computeCustomerSummaryFromRows(sampleUsers);
  assert.equal(summary.totalUsers, 6);
  assert.equal(summary.activePlayers, 3);
  assert.equal(summary.suspendedUsers, 1);
  assert.equal(summary.vipMembers, 2);
  assert.equal(summary.pendingUsers, 1);
  assert.equal(summary.rejectedUsers, 1);
});
