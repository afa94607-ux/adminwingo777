import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Copy,
  Check,
  Plus,
  Search,
  Users,
  KeyRound,
  Edit3,
  ShieldAlert,
  ShieldCheck,
  Ban,
  RefreshCw,
  FileSearch,
  X,
  GitBranch,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';

interface AdminNetworkTreeNode {
  id: string;
  playerId: number | null;
  label: string;
  referralCode: string;
  combinedCode: string;
  level: number;
  status: string;
  isVerified: boolean;
  registeredAt: string | null;
  children: AdminNetworkTreeNode[];
}

function AdminTreeBranch({
  node,
  expanded,
  onToggle,
  depth = 0,
}: {
  node: AdminNetworkTreeNode;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  depth?: number;
}) {
  const hasChildren = node.children && node.children.length > 0;
  const isOpen = expanded.has(node.id);
  return (
    <div className={depth > 0 ? 'ml-5 pl-3 border-l border-slate-200' : ''}>
      <div className="py-1 flex items-center gap-1.5 text-xs">
        {hasChildren ? (
          <button
            type="button"
            onClick={() => onToggle(node.id)}
            className="w-5 h-5 rounded hover:bg-slate-100 flex items-center justify-center text-slate-500 shrink-0"
          >
            {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
        ) : (
          <span className="w-5 h-5 inline-block shrink-0" />
        )}
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
            node.level === 0
              ? 'bg-[#D92D20] text-white'
              : node.level === 1
                ? 'bg-orange-100 text-[#B90808]'
                : 'bg-slate-100 text-slate-700'
          }`}
        >
          {node.level === 0 ? 'MASTER' : `L${node.level}`}
        </span>
        <span className="font-semibold text-slate-900">{node.label}</span>
        <span className="font-mono text-[11px] text-slate-500">({node.combinedCode})</span>
      </div>
      {hasChildren && isOpen && node.children.map((c) => (
        <AdminTreeBranch key={c.id} node={c} expanded={expanded} onToggle={onToggle} depth={depth + 1} />
      ))}
    </div>
  );
}

interface MasterRecord {
  id: number;
  username: string;
  inviteCode: string;
  status: 'active' | 'disabled' | 'suspended';
  createdByAdminId: number | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  totalCustomers: number;
  activeCustomers: number;
}

interface MasterCustomerRecord {
  id: number;
  username: string | null;
  displayName: string | null;
  email: string | null;
  status: string;
  inviteCodeUsed: string;
  registeredAt: string;
  attributedAt: string;
}

interface MasterAuditRecord {
  id: number;
  adminId: number | null;
  masterId: number | null;
  adminUsername: string | null;
  masterUsername: string | null;
  action: string;
  detailsJson: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

const GAME_INVITE_BASE = 'https://wingo777.win/?invite=';

function generateRandomInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'M1';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function statusBadge(status: string) {
  switch (status) {
    case 'active':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'disabled':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'suspended':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export function AdminMasterPanel({
  currentUserRole,
  onNotify,
}: {
  currentUserRole: string;
  onNotify: (msg: string, isError?: boolean) => void;
}) {
  const isAuthorized = currentUserRole === 'super_admin' || currentUserRole === 'admin';

  const [masters, setMasters] = useState<MasterRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [networkModal, setNetworkModal] = useState<any>(null);
  const [networkLoading, setNetworkLoading] = useState(false);
  const [networkSearch, setNetworkSearch] = useState('');
  const [networkLevel, setNetworkLevel] = useState('all');
  const [networkExpanded, setNetworkExpanded] = useState<Set<string>>(() => new Set());

  const collectTreeIds = (n: AdminNetworkTreeNode | undefined, out = new Set<string>()): Set<string> => {
    if (!n) return out;
    out.add(n.id);
    n.children.forEach((c) => collectTreeIds(c, out));
    return out;
  };

  const openReferralNetwork = useCallback(async (masterId: number, searchVal = '', levelVal = 'all') => {
    setNetworkLoading(true);
    try {
      const qs = new URLSearchParams();
      if (searchVal.trim()) qs.set('search', searchVal.trim());
      if (levelVal !== 'all') qs.set('level', levelVal);
      const res = await apiFetch(`/api/admin/masters/${masterId}/referral-network?${qs.toString()}`);
      setNetworkModal(res);
      setNetworkExpanded(collectTreeIds(res.tree));
    } catch (err: any) {
      onNotify(err?.message || 'Unable to load Master referral network', true);
    } finally {
      setNetworkLoading(false);
    }
  }, [onNotify]);

  // Create Master modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState({
    username: '',
    password: '',
    confirmPassword: '',
    inviteCode: generateRandomInviteCode(),
    status: 'active' as 'active' | 'disabled',
  });

  // View Customers modal
  const [customersModalMaster, setCustomersModalMaster] = useState<MasterRecord | null>(null);
  const [customers, setCustomers] = useState<MasterCustomerRecord[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);

  // Edit Invite Code modal
  const [editCodeMaster, setEditCodeMaster] = useState<MasterRecord | null>(null);
  const [newInviteCode, setNewInviteCode] = useState('');
  const [savingCode, setSavingCode] = useState(false);

  // Reset Password modal
  const [resetPassMaster, setResetPassMaster] = useState<MasterRecord | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingPass, setSavingPass] = useState(false);

  // Audit logs view
  const [showAuditLogs, setShowAuditLogs] = useState(false);
  const [auditLogs, setAuditLogs] = useState<MasterAuditRecord[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const loadMasters = useCallback(async () => {
    if (!isAuthorized) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      const res = await apiFetch<{ items: MasterRecord[] }>(
        `/api/admin/masters${params.toString() ? `?${params.toString()}` : ''}`
      );
      const list = res.items || [];
      setMasters(
        statusFilter === 'all' ? list : list.filter((m) => m.status === statusFilter)
      );
    } catch (err: any) {
      onNotify(err.message || 'Failed to load Master 1 accounts.', true);
    } finally {
      setLoading(false);
    }
  }, [isAuthorized, searchQuery, statusFilter, onNotify]);

  useEffect(() => {
    loadMasters();
  }, [loadMasters]);

  const loadAuditLogs = async () => {
    setLoadingAudit(true);
    try {
      const res = await apiFetch<{ items: MasterAuditRecord[] }>('/api/admin/masters/audit-logs?limit=100');
      setAuditLogs(res.items || []);
    } catch (err: any) {
      onNotify(err.message || 'Failed to load Master audit logs.', true);
    } finally {
      setLoadingAudit(false);
    }
  };

  const handleToggleAudit = () => {
    const next = !showAuditLogs;
    setShowAuditLogs(next);
    if (next) {
      loadAuditLogs();
    }
  };

  const handleCopyInviteLink = async (master: MasterRecord) => {
    const link = `${GAME_INVITE_BASE}${encodeURIComponent(master.inviteCode)}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(master.id);
      onNotify(`Copied invite link for ${master.username}.`);
      setTimeout(() => setCopiedId((prev) => (prev === master.id ? null : prev)), 2000);
    } catch {
      onNotify(`Invite link: ${link}`);
    }
  };

  const handleCreateMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createForm.password !== createForm.confirmPassword) {
      onNotify('Password and confirm password do not match.', true);
      return;
    }
    setCreating(true);
    try {
      await apiFetch('/api/admin/masters', {
        method: 'POST',
        body: JSON.stringify({
          username: createForm.username.trim(),
          password: createForm.password,
          confirmPassword: createForm.confirmPassword,
          inviteCode: createForm.inviteCode.trim() || undefined,
          status: createForm.status,
        }),
      });
      onNotify(`Master 1 account "${createForm.username.trim()}" created.`);
      setShowCreateModal(false);
      setCreateForm({
        username: '',
        password: '',
        confirmPassword: '',
        inviteCode: generateRandomInviteCode(),
        status: 'active',
      });
      await loadMasters();
      if (showAuditLogs) await loadAuditLogs();
    } catch (err: any) {
      onNotify(err.message || 'Failed to create Master 1 account.', true);
    } finally {
      setCreating(false);
    }
  };

  const handleViewCustomers = async (master: MasterRecord) => {
    setCustomersModalMaster(master);
    setCustomers([]);
    setLoadingCustomers(true);
    try {
      const res = await apiFetch<{ items: MasterCustomerRecord[] }>(
        `/api/admin/masters/${master.id}/customers`
      );
      setCustomers(res.items || []);
    } catch (err: any) {
      onNotify(err.message || 'Failed to load Master customers.', true);
    } finally {
      setLoadingCustomers(false);
    }
  };

  const handleSaveInviteCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCodeMaster) return;
    setSavingCode(true);
    try {
      await apiFetch(`/api/admin/masters/${editCodeMaster.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ inviteCode: newInviteCode.trim() }),
      });
      onNotify(`Updated invite code for ${editCodeMaster.username}.`);
      setEditCodeMaster(null);
      await loadMasters();
      if (showAuditLogs) await loadAuditLogs();
    } catch (err: any) {
      onNotify(err.message || 'Failed to update invite code.', true);
    } finally {
      setSavingCode(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPassMaster) return;
    if (newPassword !== confirmNewPassword) {
      onNotify('New password and confirm password do not match.', true);
      return;
    }
    setSavingPass(true);
    try {
      await apiFetch(`/api/admin/masters/${resetPassMaster.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          newPassword,
          confirmPassword: confirmNewPassword,
        }),
      });
      onNotify(`Password reset for ${resetPassMaster.username}. Active sessions revoked.`);
      setResetPassMaster(null);
      setNewPassword('');
      setConfirmNewPassword('');
      if (showAuditLogs) await loadAuditLogs();
    } catch (err: any) {
      onNotify(err.message || 'Failed to reset password.', true);
    } finally {
      setSavingPass(false);
    }
  };

  const handleStatusChange = async (
    master: MasterRecord,
    nextStatus: 'active' | 'disabled' | 'suspended'
  ) => {
    try {
      await apiFetch(`/api/admin/masters/${master.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      onNotify(`${master.username} is now ${nextStatus}.`);
      await loadMasters();
      if (showAuditLogs) await loadAuditLogs();
    } catch (err: any) {
      onNotify(err.message || 'Failed to update Master status.', true);
    }
  };

  if (!isAuthorized) {
    return (
      <div className="bg-white rounded-2xl border border-rose-200 p-6 text-rose-700 flex items-center gap-3">
        <ShieldAlert className="w-5 h-5 shrink-0" />
        <span className="text-sm font-medium">
          Only Super Admin or Admin accounts can manage Master 1 accounts.
        </span>
      </div>
    );
  }

  const totalMasters = masters.length;
  const activeMasters = masters.filter((m) => m.status === 'active').length;
  const totalCustomers = masters.reduce((sum, m) => sum + (m.totalCustomers || 0), 0);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-[#F25C2A]" />
            <h2 className="text-lg font-bold text-slate-900">Master 1 Management</h2>
            <span className="text-[11px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-orange-50 text-[#F25C2A] border border-orange-200">
              Master 1 Only
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Create and manage authorized WinGo777 Master 1 accounts, invitation codes, and attributed customers.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleToggleAudit}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            <FileSearch className="w-4 h-4" />
            {showAuditLogs ? 'Hide Audit Logs' : 'Audit Logs'}
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F25C2A] hover:bg-[#d94d20] text-white text-xs font-bold shadow-sm transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Create Master 1
          </button>
        </div>
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Total Master 1 Accounts</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{totalMasters}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Active Master 1 Accounts</p>
          <p className="text-2xl font-bold text-emerald-600 mt-1">{activeMasters}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Attributed Customers</p>
          <p className="text-2xl font-bold text-[#F25C2A] mt-1">{totalCustomers}</p>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by username or invitation code..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-[#F25C2A]"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white text-slate-700 focus:outline-none focus:border-[#F25C2A]"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
          <option value="suspended">Suspended</option>
        </select>
        <button
          onClick={loadMasters}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Masters Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Master Username</th>
                <th className="py-3 px-4">Invitation Code & Link</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Customers</th>
                <th className="py-3 px-4">Created / Last Login</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400 text-xs">
                    Loading Master 1 accounts...
                  </td>
                </tr>
              )}
              {!loading && masters.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-400 text-xs">
                    No Master 1 accounts found.
                  </td>
                </tr>
              )}
              {!loading &&
                masters.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-3.5 px-4 font-semibold text-slate-900">
                      <div>{m.username}</div>
                      <div className="text-[11px] text-slate-400 font-normal">ID #{m.id}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-xs px-2.5 py-1 rounded-lg bg-orange-50 text-[#F25C2A] border border-orange-200">
                          {m.inviteCode}
                        </span>
                        <button
                          onClick={() => handleCopyInviteLink(m)}
                          title="Copy full invite link"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-[11px] font-medium text-slate-600 cursor-pointer"
                        >
                          {copiedId === m.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          Copy Link
                        </button>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border uppercase ${statusBadge(
                          m.status
                        )}`}
                      >
                        {m.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <button
                        onClick={() => handleViewCustomers(m)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5 text-[#F25C2A]" />
                        {m.totalCustomers}
                      </button>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500">
                      <div>Created: {new Date(m.createdAt).toLocaleDateString()}</div>
                      <div className="text-[11px] text-slate-400">
                        Last login: {m.lastLoginAt ? new Date(m.lastLoginAt).toLocaleString() : 'Never'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                        <button
                          onClick={() => {
                            setNetworkSearch('');
                            setNetworkLevel('all');
                            openReferralNetwork(m.id, '', 'all');
                          }}
                          title="Referral Network & Tree"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-orange-50 hover:bg-orange-100 text-[#D92D20] border border-orange-200 text-[11px] font-semibold cursor-pointer"
                        >
                          <GitBranch className="w-3.5 h-3.5" />
                          Network
                        </button>
                        <button
                          onClick={() => {
                            setEditCodeMaster(m);
                            setNewInviteCode(m.inviteCode);
                          }}
                          title="Edit Invitation Code"
                          className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => {
                            setResetPassMaster(m);
                            setNewPassword('');
                            setConfirmNewPassword('');
                          }}
                          title="Reset Password"
                          className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                        </button>
                        {m.status !== 'active' ? (
                          <button
                            onClick={() => handleStatusChange(m, 'active')}
                            title="Activate Master"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-semibold cursor-pointer"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Activate
                          </button>
                        ) : (
                          <>
                            <button
                              onClick={() => handleStatusChange(m, 'disabled')}
                              title="Disable Master"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 text-[11px] font-semibold cursor-pointer"
                            >
                              Disable
                            </button>
                            <button
                              onClick={() => handleStatusChange(m, 'suspended')}
                              title="Suspend Master"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-semibold cursor-pointer"
                            >
                              <Ban className="w-3 h-3" />
                              Suspend
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Logs Panel */}
      {showAuditLogs && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Master 1 Audit Logs</h3>
            <button
              onClick={loadAuditLogs}
              className="text-xs font-semibold text-[#F25C2A] hover:underline cursor-pointer"
            >
              {loadingAudit ? 'Refreshing...' : 'Refresh Logs'}
            </button>
          </div>
          <div className="overflow-x-auto max-h-72 overflow-y-auto border border-slate-100 rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="py-2 px-3">Time</th>
                  <th className="py-2 px-3">Actor</th>
                  <th className="py-2 px-3">Action</th>
                  <th className="py-2 px-3">Target</th>
                  <th className="py-2 px-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-800">
                      {log.adminUsername || 'System'}
                    </td>
                    <td className="py-2 px-3 font-mono text-[#F25C2A]">{log.action}</td>
                    <td className="py-2 px-3 text-slate-600">
                      {log.masterUsername || (log.masterId ? `Master #${log.masterId}` : '-')}
                    </td>
                    <td className="py-2 px-3 text-slate-500 font-mono text-[11px]">
                      {log.detailsJson ? JSON.stringify(log.detailsJson) : '-'}
                    </td>
                  </tr>
                ))}
                {auditLogs.length === 0 && !loadingAudit && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      No Master audit logs recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create Master 1 Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Create Master 1 Account</h3>
              <button
                onClick={() => setShowCreateModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateMaster} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Master Username
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={64}
                  value={createForm.username}
                  onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
                  placeholder="e.g. master_john"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#F25C2A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password (min 8 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={createForm.password}
                  onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#F25C2A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Confirm Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={createForm.confirmPassword}
                  onChange={(e) => setCreateForm({ ...createForm, confirmPassword: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#F25C2A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Invitation Code
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={32}
                    value={createForm.inviteCode}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, inviteCode: e.target.value.toUpperCase() })
                    }
                    className="flex-1 px-3 py-2 text-sm font-mono border border-slate-200 rounded-xl focus:outline-none focus:border-[#F25C2A]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setCreateForm({ ...createForm, inviteCode: generateRandomInviteCode() })
                    }
                    className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Generate
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Initial Status
                </label>
                <select
                  value={createForm.status}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, status: e.target.value as 'active' | 'disabled' })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-[#F25C2A]"
                >
                  <option value="active">Active</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-xl bg-[#F25C2A] hover:bg-[#d94d20] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                >
                  {creating ? 'Creating...' : 'Create Master 1'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Attributed Customers Modal */}
      {customersModalMaster && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Customers for {customersModalMaster.username}
                </h3>
                <p className="text-xs text-slate-500">
                  Invite Code: <span className="font-mono font-bold">{customersModalMaster.inviteCode}</span>
                </p>
              </div>
              <button
                onClick={() => setCustomersModalMaster(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                  <tr>
                    <th className="py-2.5 px-3">Player Username</th>
                    <th className="py-2.5 px-3">Email</th>
                    <th className="py-2.5 px-3">Code Used</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Registered At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadingCustomers && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        Loading customers...
                      </td>
                    </tr>
                  )}
                  {!loadingCustomers && customers.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        No customers registered under this Master yet.
                      </td>
                    </tr>
                  )}
                  {!loadingCustomers &&
                    customers.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          {c.username || c.displayName || `player_${c.id}`}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{c.email || '-'}</td>
                        <td className="py-2.5 px-3 font-mono text-[#F25C2A]">{c.inviteCodeUsed}</td>
                        <td className="py-2.5 px-3 uppercase font-semibold">{c.status}</td>
                        <td className="py-2.5 px-3 text-slate-500">
                          {new Date(c.registeredAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Edit Invite Code Modal */}
      {editCodeMaster && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Edit Invitation Code</h3>
              <button
                onClick={() => setEditCodeMaster(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Updating the invitation code for <strong>{editCodeMaster.username}</strong> preserves all
              existing customer attributions.
            </p>
            <form onSubmit={handleSaveInviteCode} className="space-y-3">
              <input
                type="text"
                required
                minLength={3}
                maxLength={32}
                value={newInviteCode}
                onChange={(e) => setNewInviteCode(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-xl focus:outline-none focus:border-[#F25C2A]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditCodeMaster(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCode}
                  className="px-4 py-2 rounded-xl bg-[#F25C2A] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                >
                  {savingCode ? 'Saving...' : 'Save Code'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetPassMaster && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Reset Password: {resetPassMaster.username}
              </h3>
              <button
                onClick={() => setResetPassMaster(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePassword} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  New Password (min 8 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#F25C2A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#F25C2A]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setResetPassMaster(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPass}
                  className="px-4 py-2 rounded-xl bg-[#F25C2A] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                >
                  {savingPass ? 'Resetting...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Master Referral Network & Tree Modal */}
      {networkModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden text-xs">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Master Referral Network — {networkModal.master.username} ({networkModal.master.inviteCode})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Authoritative shared hierarchy · Total: {networkModal.summary.totalCustomers} · Direct: {networkModal.summary.directReferrals} · Indirect: {networkModal.summary.indirectReferrals}
                </p>
              </div>
              <button
                onClick={() => setNetworkModal(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Original Invite Code</div>
                  <div className="font-mono font-bold text-[#D92D20] text-sm mt-0.5">{networkModal.master.inviteCode}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Total Network</div>
                  <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">{networkModal.summary.totalCustomers}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Direct Referrals (L1)</div>
                  <div className="font-mono font-bold text-emerald-700 text-sm mt-0.5">{networkModal.summary.directReferrals}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="text-slate-500">Indirect Referrals (L2+)</div>
                  <div className="font-mono font-bold text-blue-700 text-sm mt-0.5">{networkModal.summary.indirectReferrals}</div>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <GitBranch className="w-4 h-4 text-[#D92D20]" /> Complete Referral Tree
                </div>
                <div className="max-h-56 overflow-y-auto">
                  <AdminTreeBranch
                    node={networkModal.tree}
                    expanded={networkExpanded}
                    onToggle={(id) =>
                      setNetworkExpanded((prev) => {
                        const next = new Set(prev);
                        if (next.has(id)) next.delete(id);
                        else next.add(id);
                        return next;
                      })
                    }
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 items-center">
                <input
                  type="text"
                  value={networkSearch}
                  onChange={(e) => setNetworkSearch(e.target.value)}
                  placeholder="Search username, ID, or code..."
                  className="h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 flex-1 min-w-[200px]"
                />
                <select
                  value={networkLevel}
                  onChange={(e) => setNetworkLevel(e.target.value)}
                  className="h-9 px-3 rounded-lg bg-slate-50 border border-slate-200"
                >
                  <option value="all">Level: All</option>
                  <option value="1">Level 1</option>
                  <option value="2">Level 2</option>
                  <option value="3">Level 3</option>
                </select>
                <button
                  type="button"
                  disabled={networkLoading}
                  onClick={() => openReferralNetwork(networkModal.master.id, networkSearch, networkLevel)}
                  className="h-9 px-4 rounded-lg bg-[#D92D20] text-white font-semibold"
                >
                  {networkLoading ? '...' : 'Filter'}
                </button>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                      <th className="py-2.5 px-3 font-semibold">ID</th>
                      <th className="py-2.5 px-3 font-semibold">Username</th>
                      <th className="py-2.5 px-3 font-semibold">Immediate Inviter</th>
                      <th className="py-2.5 px-3 font-semibold">Original Master</th>
                      <th className="py-2.5 px-3 font-semibold">Combined Code</th>
                      <th className="py-2.5 px-3 font-semibold">Level</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                      <th className="py-2.5 px-3 font-semibold">Registered</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {networkModal.items.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-400">No customers match filter.</td>
                      </tr>
                    ) : (
                      networkModal.items.map((c: any) => (
                        <tr key={c.playerId} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono font-bold">#{c.playerId}</td>
                          <td className="py-2 px-3 font-semibold text-slate-900">{c.username}</td>
                          <td className="py-2 px-3">{c.immediateInviterUsername} ({c.immediateInviterCode})</td>
                          <td className="py-2 px-3 font-mono text-[#D92D20] font-semibold">{c.originalMasterCode}</td>
                          <td className="py-2 px-3 font-mono">{c.combinedInviteCode}</td>
                          <td className="py-2 px-3 font-bold">L{c.referralLevel}</td>
                          <td className="py-2 px-3">{c.accountStatus}</td>
                          <td className="py-2 px-3 text-slate-500">{new Date(c.registeredAt).toLocaleString()}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
