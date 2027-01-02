import { sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

export const ELIGIBLE_CUSTOMER_ROLES = ['player', 'agent'] as const;

export interface CustomerSummaryStats {
  totalUsers: number;
  activePlayers: number;
  suspendedUsers: number;
  vipMembers: number;
  pendingUsers: number;
  rejectedUsers: number;
}

export function isEligibleCustomerRole(role: string | null | undefined): boolean {
  return role === 'player' || role === 'agent';
}

export function computeCustomerSummaryFromRows(
  rows: Array<{ role?: string | null; status?: string | null; vipLevel?: number | null }>
): CustomerSummaryStats {
  let totalUsers = 0;
  let activePlayers = 0;
  let suspendedUsers = 0;
  let vipMembers = 0;
  let pendingUsers = 0;
  let rejectedUsers = 0;

  for (const row of rows) {
    if (!isEligibleCustomerRole(row.role)) continue;
    totalUsers += 1;
    if (row.status === 'active') activePlayers += 1;
    else if (row.status === 'suspended') suspendedUsers += 1;
    else if (row.status === 'pending_approval' || row.status === 'pending_verification') pendingUsers += 1;
    else if (row.status === 'rejected') rejectedUsers += 1;
    if ((row.vipLevel || 0) > 0) vipMembers += 1;
  }

  return {
    totalUsers,
    activePlayers,
    suspendedUsers,
    vipMembers,
    pendingUsers,
    rejectedUsers,
  };
}

/**
 * Authoritative single source of truth for Admin Panel customer summary KPIs.
 * Queries the `users` table directly without joins to avoid double-counting.
 */
export async function getCustomerSummaryStats(): Promise<CustomerSummaryStats> {
  const [row] = await db
    .select({
      totalUsers: sql<number>`count(*)::int`,
      activePlayers: sql<number>`count(*) filter (where ${users.status} = 'active')::int`,
      suspendedUsers: sql<number>`count(*) filter (where ${users.status} = 'suspended')::int`,
      vipMembers: sql<number>`count(*) filter (where ${users.vipLevel} > 0)::int`,
      pendingUsers: sql<number>`count(*) filter (where ${users.status} IN ('pending_approval', 'pending_verification'))::int`,
      rejectedUsers: sql<number>`count(*) filter (where ${users.status} = 'rejected')::int`,
    })
    .from(users)
    .where(sql`${users.role} IN ('player', 'agent')`);

  return {
    totalUsers: row?.totalUsers || 0,
    activePlayers: row?.activePlayers || 0,
    suspendedUsers: row?.suspendedUsers || 0,
    vipMembers: row?.vipMembers || 0,
    pendingUsers: row?.pendingUsers || 0,
    rejectedUsers: row?.rejectedUsers || 0,
  };
}
