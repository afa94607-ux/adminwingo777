import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { masterAccounts, masterCustomers, users } from '../db/schema.ts';

export const MASTER_1_INVITE_CODE = 'M1B9S7ZF';

export function isMaster1InviteCode(code: string | null | undefined): boolean {
  return String(code || '').trim().toUpperCase() === MASTER_1_INVITE_CODE;
}

export interface ResolvedInvite {
  valid: boolean;
  type: 'master1' | 'player' | null;
  kind:
    | 'none'
    | 'master1_direct'
    | 'master1_combined'
    | 'master1_customer_code'
    | 'other_master_direct'
    | 'player_direct'
    | 'invalid';
  inviteCode?: string;
  label?: string;
  reason?: string;
  attributedMaster?: {
    id: number;
    username: string;
    inviteCode: string;
  } | null;
  referredById: number | null;
  immediateInviterCode: string | null;
  referralLevel: number;
  referralSource: string;
  inviteCodeUsed: string | null;
}

export async function resolveInvitationCode(rawInput: string | null | undefined): Promise<ResolvedInvite> {
  const rawCode = String(rawInput || '').trim();
  if (!rawCode) {
    return {
      valid: true,
      type: null,
      kind: 'none',
      attributedMaster: null,
      referredById: null,
      immediateInviterCode: null,
      referralLevel: 1,
      referralSource: 'direct',
      inviteCodeUsed: null,
    };
  }

  // Combined invitation link format: <MASTER_1_CODE>-<CUST_CODE> (Master 1 ONLY)
  if (rawCode.includes('-')) {
    const parts = rawCode.split('-').map((p) => p.trim()).filter(Boolean);
    if (parts.length !== 2) {
      return {
        valid: false,
        type: null,
        kind: 'invalid',
        reason: 'Invalid combined invitation code format.',
        referredById: null,
        immediateInviterCode: null,
        referralLevel: 1,
        referralSource: 'invalid',
        inviteCodeUsed: null,
      };
    }

    const [masterPart, custPart] = parts;
    const [master] = await db
      .select({
        id: masterAccounts.id,
        username: masterAccounts.username,
        inviteCode: masterAccounts.inviteCode,
        status: masterAccounts.status,
      })
      .from(masterAccounts)
      .where(sql`LOWER(${masterAccounts.inviteCode}) = LOWER(${masterPart})`)
      .limit(1);

    if (!master || !isMaster1InviteCode(master.inviteCode)) {
      return {
        valid: false,
        type: null,
        kind: 'invalid',
        reason: 'Combined invitation links are exclusively valid for Master 1.',
        referredById: null,
        immediateInviterCode: null,
        referralLevel: 1,
        referralSource: 'invalid',
        inviteCodeUsed: null,
      };
    }

    if (master.status !== 'active') {
      return {
        valid: false,
        type: 'master1',
        kind: 'invalid',
        reason: 'This Master invitation code is currently inactive.',
        referredById: null,
        immediateInviterCode: null,
        referralLevel: 1,
        referralSource: 'invalid',
        inviteCodeUsed: null,
      };
    }

    const [inviter] = await db
      .select({
        id: users.id,
        inviteCode: users.inviteCode,
        status: users.status,
      })
      .from(users)
      .where(sql`UPPER(${users.inviteCode}) = UPPER(${custPart})`)
      .limit(1);

    if (!inviter || inviter.status === 'suspended') {
      return {
        valid: false,
        type: null,
        kind: 'invalid',
        reason: 'Inviter referral code not found or suspended.',
        referredById: null,
        immediateInviterCode: null,
        referralLevel: 1,
        referralSource: 'invalid',
        inviteCodeUsed: null,
      };
    }

    const [inviterMc] = await db
      .select({
        id: masterCustomers.id,
        referralLevel: masterCustomers.referralLevel,
        attributionStatus: masterCustomers.attributionStatus,
      })
      .from(masterCustomers)
      .where(and(eq(masterCustomers.playerId, inviter.id), eq(masterCustomers.masterId, master.id)))
      .limit(1);

    if (!inviterMc || inviterMc.attributionStatus !== 'active') {
      return {
        valid: false,
        type: null,
        kind: 'invalid',
        reason: 'Tampered or invalid Master 1 combined invitation link.',
        referredById: null,
        immediateInviterCode: null,
        referralLevel: 1,
        referralSource: 'invalid',
        inviteCodeUsed: null,
      };
    }

    const combinedCode = `${master.inviteCode}-${inviter.inviteCode}`;
    return {
      valid: true,
      type: 'master1',
      kind: 'master1_combined',
      inviteCode: combinedCode,
      label: `Master 1 Network · Invited by ${inviter.inviteCode}`,
      attributedMaster: {
        id: master.id,
        username: master.username,
        inviteCode: master.inviteCode,
      },
      referredById: inviter.id,
      immediateInviterCode: inviter.inviteCode,
      referralLevel: (inviterMc.referralLevel || 1) + 1,
      referralSource: 'master1_combined',
      inviteCodeUsed: combinedCode,
    };
  }

  // Direct Master invitation code
  const [master] = await db
    .select({
      id: masterAccounts.id,
      username: masterAccounts.username,
      inviteCode: masterAccounts.inviteCode,
      status: masterAccounts.status,
    })
    .from(masterAccounts)
    .where(sql`LOWER(${masterAccounts.inviteCode}) = LOWER(${rawCode})`)
    .limit(1);

  if (master) {
    if (master.status !== 'active') {
      return {
        valid: false,
        type: 'master1',
        kind: 'invalid',
        reason: 'This Master invitation code is currently inactive.',
        referredById: null,
        immediateInviterCode: null,
        referralLevel: 1,
        referralSource: 'invalid',
        inviteCodeUsed: null,
      };
    }
    const isM1 = isMaster1InviteCode(master.inviteCode);
    return {
      valid: true,
      type: 'master1',
      kind: isM1 ? 'master1_direct' : 'other_master_direct',
      inviteCode: master.inviteCode,
      label: isM1 ? 'Official Master 1 Invitation' : 'Official Master Invitation',
      attributedMaster: {
        id: master.id,
        username: master.username,
        inviteCode: master.inviteCode,
      },
      referredById: null,
      immediateInviterCode: null,
      referralLevel: 1,
      referralSource: isM1 ? 'master1_direct' : 'master_direct',
      inviteCodeUsed: master.inviteCode,
    };
  }

  // Plain customer invite code (could be Master 1 customer code like CUST1001, or regular player WG...)
  const [referrer] = await db
    .select({
      id: users.id,
      inviteCode: users.inviteCode,
      status: users.status,
    })
    .from(users)
    .where(sql`UPPER(${users.inviteCode}) = UPPER(${rawCode})`)
    .limit(1);

  if (!referrer || referrer.status === 'suspended') {
    return {
      valid: false,
      type: null,
      kind: 'invalid',
      reason: 'Invalid or inactive invitation code.',
      referredById: null,
      immediateInviterCode: null,
      referralLevel: 1,
      referralSource: 'invalid',
      inviteCodeUsed: null,
    };
  }

  // Check if referrer belongs to Master 1 network -> retain Master 1 attribution automatically
  const [refMc] = await db
    .select({
      masterId: masterCustomers.masterId,
      referralLevel: masterCustomers.referralLevel,
      attributionStatus: masterCustomers.attributionStatus,
      masterUsername: masterAccounts.username,
      masterInviteCode: masterAccounts.inviteCode,
      masterStatus: masterAccounts.status,
    })
    .from(masterCustomers)
    .innerJoin(masterAccounts, eq(masterCustomers.masterId, masterAccounts.id))
    .where(eq(masterCustomers.playerId, referrer.id))
    .limit(1);

  if (refMc && isMaster1InviteCode(refMc.masterInviteCode) && refMc.masterStatus === 'active') {
    return {
      valid: true,
      type: 'master1',
      kind: 'master1_customer_code',
      inviteCode: `${refMc.masterInviteCode}-${referrer.inviteCode}`,
      label: `Master 1 Network · Invited by ${referrer.inviteCode}`,
      attributedMaster: {
        id: refMc.masterId,
        username: refMc.masterUsername,
        inviteCode: refMc.masterInviteCode,
      },
      referredById: referrer.id,
      immediateInviterCode: referrer.inviteCode,
      referralLevel: (refMc.referralLevel || 1) + 1,
      referralSource: 'master1_customer_code',
      inviteCodeUsed: `${refMc.masterInviteCode}-${referrer.inviteCode}`,
    };
  }

  // Ordinary player / other master: preserve exact existing behavior
  return {
    valid: true,
    type: 'player',
    kind: 'player_direct',
    inviteCode: referrer.inviteCode,
    attributedMaster: null,
    referredById: referrer.id,
    immediateInviterCode: referrer.inviteCode,
    referralLevel: 1,
    referralSource: 'player_direct',
    inviteCodeUsed: referrer.inviteCode,
  };
}

export async function allocateMaster1CustomerCodeTx(tx: any): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const res = await tx.execute(sql`SELECT nextval('master1_customer_seq')::bigint AS seq`);
    const seqVal = Number((res as any)?.rows?.[0]?.seq ?? 1001 + i);
    const candidate = `CUST${seqVal}`;
    const [exists] = await tx
      .select({ id: users.id })
      .from(users)
      .where(sql`UPPER(${users.inviteCode}) = UPPER(${candidate})`)
      .limit(1);
    if (!exists) return candidate;
  }
  return `CUST${Date.now().toString().slice(-6)}`;
}

export async function getMaster1NetworkReport(params: {
  masterId: number;
  search?: string;
  level?: string;
  status?: string;
  relation?: 'all' | 'direct' | 'indirect';
  dateFrom?: string;
  dateTo?: string;
}) {
  const [master] = await db
    .select({
      id: masterAccounts.id,
      username: masterAccounts.username,
      inviteCode: masterAccounts.inviteCode,
      status: masterAccounts.status,
    })
    .from(masterAccounts)
    .where(eq(masterAccounts.id, params.masterId))
    .limit(1);

  if (!master) {
    throw Object.assign(new Error('Master account not found.'), { statusCode: 404 });
  }

  const allRows = await db
    .select({
      id: masterCustomers.id,
      playerId: users.id,
      username: users.username,
      displayName: users.displayName,
      accountStatus: users.status,
      isVerified: users.isVerified,
      customerReferralCode: users.inviteCode,
      registeredAt: users.createdAt,
      attributedAt: masterCustomers.attributedAt,
      inviteCodeUsed: masterCustomers.inviteCodeUsed,
      originalMasterCode: masterCustomers.originalMasterCode,
      immediateInviterId: masterCustomers.immediateInviterId,
      immediateInviterCode: masterCustomers.immediateInviterCode,
      storedCustomerCode: masterCustomers.customerReferralCode,
      combinedInviteCode: masterCustomers.combinedInviteCode,
      referralLevel: masterCustomers.referralLevel,
      referralSource: masterCustomers.referralSource,
      attributionStatus: masterCustomers.attributionStatus,
    })
    .from(masterCustomers)
    .innerJoin(users, eq(masterCustomers.playerId, users.id))
    .where(eq(masterCustomers.masterId, master.id))
    .orderBy(desc(users.createdAt));

  const userMap = new Map(allRows.map((r) => [r.playerId, r]));
  const now = new Date();
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));

  const enriched = allRows.map((r) => {
    const inviter = r.immediateInviterId ? userMap.get(r.immediateInviterId) : null;
    const custCode = r.storedCustomerCode || r.customerReferralCode;
    const combined =
      r.combinedInviteCode ||
      (isMaster1InviteCode(master.inviteCode) ? `${master.inviteCode}-${custCode}` : custCode);
    return {
      playerId: r.playerId,
      username: r.username || r.displayName || `player_${r.playerId}`,
      displayName: r.displayName,
      immediateInviterId: r.immediateInviterId,
      immediateInviterUsername: inviter
        ? inviter.username || inviter.displayName || `player_${inviter.playerId}`
        : `Master 1 (${master.inviteCode})`,
      immediateInviterCode: r.immediateInviterCode || master.inviteCode,
      originalMasterId: master.id,
      originalMasterUsername: master.username,
      originalMasterCode: r.originalMasterCode || master.inviteCode,
      customerReferralCode: custCode,
      combinedInviteCode: combined,
      inviteCodeUsed: r.inviteCodeUsed,
      referralLevel: r.referralLevel || 1,
      referralSource: r.referralSource || 'direct',
      attributionStatus: r.attributionStatus || 'active',
      registeredAt: r.registeredAt.toISOString(),
      attributedAt: r.attributedAt.toISOString(),
      accountStatus: r.accountStatus,
      isVerified: Boolean(r.isVerified),
    };
  });

  const summary = {
    totalCustomers: enriched.length,
    directReferrals: enriched.filter((c) => c.referralLevel === 1).length,
    indirectReferrals: enriched.filter((c) => c.referralLevel > 1).length,
    level1Count: enriched.filter((c) => c.referralLevel === 1).length,
    level2Count: enriched.filter((c) => c.referralLevel === 2).length,
    level3Count: enriched.filter((c) => c.referralLevel === 3).length,
    otherLevelsCount: enriched.filter((c) => c.referralLevel > 3).length,
    newToday: enriched.filter((c) => new Date(c.registeredAt) >= todayStart).length,
    newThisMonth: enriched.filter((c) => new Date(c.registeredAt) >= monthStart).length,
  };

  // Build hierarchical tree rooted at Master 1
  type TreeNode = {
    id: string;
    playerId: number | null;
    label: string;
    referralCode: string;
    combinedCode: string;
    level: number;
    status: string;
    isVerified: boolean;
    registeredAt: string | null;
    children: TreeNode[];
  };

  const nodeMap = new Map<number, TreeNode>();
  for (const c of enriched) {
    nodeMap.set(c.playerId, {
      id: `cust-${c.playerId}`,
      playerId: c.playerId,
      label: c.username,
      referralCode: c.customerReferralCode,
      combinedCode: c.combinedInviteCode,
      level: c.referralLevel,
      status: c.accountStatus,
      isVerified: c.isVerified,
      registeredAt: c.registeredAt,
      children: [],
    });
  }

  const rootChildren: TreeNode[] = [];
  for (const c of enriched) {
    const node = nodeMap.get(c.playerId)!;
    if (c.immediateInviterId && nodeMap.has(c.immediateInviterId) && c.immediateInviterId !== c.playerId) {
      nodeMap.get(c.immediateInviterId)!.children.push(node);
    } else {
      rootChildren.push(node);
    }
  }

  const tree: TreeNode = {
    id: `master-${master.id}`,
    playerId: null,
    label: `Master ${master.username} (${master.inviteCode})`,
    referralCode: master.inviteCode,
    combinedCode: master.inviteCode,
    level: 0,
    status: master.status,
    isVerified: true,
    registeredAt: null,
    children: rootChildren,
  };

  // Apply optional filters for table view
  const q = String(params.search || '').trim().toLowerCase();
  const lvl = params.level && params.level !== 'all' ? Number(params.level) : null;
  const st = params.status && params.status !== 'all' ? params.status : null;
  const fromDate = params.dateFrom && !Number.isNaN(Date.parse(params.dateFrom)) ? new Date(params.dateFrom) : null;
  const toDate = params.dateTo && !Number.isNaN(Date.parse(params.dateTo)) ? new Date(params.dateTo) : null;
  if (toDate) toDate.setUTCHours(23, 59, 59, 999);

  const filtered = enriched.filter((c) => {
    if (params.relation === 'direct' && c.referralLevel !== 1) return false;
    if (params.relation === 'indirect' && c.referralLevel <= 1) return false;
    if (lvl && c.referralLevel !== lvl) return false;
    if (st && c.accountStatus !== st) return false;
    if (fromDate && new Date(c.registeredAt) < fromDate) return false;
    if (toDate && new Date(c.registeredAt) > toDate) return false;
    if (q) {
      const hay = `${c.playerId} ${c.username} ${c.customerReferralCode} ${c.combinedInviteCode} ${c.immediateInviterUsername}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    master: {
      id: master.id,
      username: master.username,
      inviteCode: master.inviteCode,
      status: master.status,
      isMaster1: isMaster1InviteCode(master.inviteCode),
    },
    summary,
    items: filtered,
    tree,
  };
}
