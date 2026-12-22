import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  ShieldCheck,
  Download,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  FileText,
  Lock,
  KeyRound,
} from 'lucide-react';
import { checkTwoFactorProof, verifyTwoFactorCode } from '../lib/api';
import {
  adminFetchOverview,
  adminRespondSupportTicket,
  adminReviewRefund,
  adminReviewWithdrawal,
  adminToggleUserStatus,
  adminUpdateAlertStatus,
  getTotpSecurity,
  saveTotpSecurity,
  writeAuditLog,
} from '../lib/firestoreService';
import {
  downloadCsv,
  formatDateTime,
  formatKes,
  formatShortDate,
  formatUsd,
  methodLabel,
  statusLabel,
} from '../lib/format';
import type {
  AdminRosterRecord,
  AppView,
  AuditLogRecord,
  DepositRecord,
  RefundRequestRecord,
  SecurityAlertRecord,
  SupportTicketRecord,
  TotpSecurityRecord,
  UserProfile,
  WithdrawalRecord,
} from '../types';

type AdminTab = 'analytics' | 'transactions' | 'withdrawals' | 'users' | 'refunds' | 'support' | 'audit';

interface AdminDashboardViewProps {
  currentUser: UserProfile;
  isAdmin: boolean;
  adminProofToken: string | null;
  onAdminProofIssued: (token: string) => void;
  onViewReceipt: (deposit: DepositRecord) => void;
  onNavigate: (view: AppView) => void;
}

const PIE_COLORS = ['#1d4ed8', '#0d1a33', '#3b82f6'];

export function AdminDashboardView({
  currentUser,
  isAdmin,
  adminProofToken,
  onAdminProofIssued,
  onViewReceipt,
  onNavigate,
}: AdminDashboardViewProps) {
  const [totpRecord, setTotpRecord] = useState<TotpSecurityRecord | null>(null);
  const [gateChecking, setGateChecking] = useState(true);
  const [unlocked, setUnlocked] = useState(false);
  const [challengeCode, setChallengeCode] = useState('');
  const [challengeError, setChallengeError] = useState('');
  const [challengeBusy, setChallengeBusy] = useState(false);

  const [tab, setTab] = useState<AdminTab>('analytics');
  const [loading, setLoading] = useState(false);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRecord[]>([]);
  const [refunds, setRefunds] = useState<RefundRequestRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [alerts, setAlerts] = useState<SecurityAlertRecord[]>([]);
  const [admins, setAdmins] = useState<AdminRosterRecord[]>([]);
  const [searchTx, setSearchTx] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [actionError, setActionError] = useState('');

  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isAdmin) {
      setGateChecking(false);
      return;
    }
    let active = true;
    (async () => {
      try {
        const rec = await getTotpSecurity(currentUser.uid);
        if (!active) return;
        setTotpRecord(rec);
        if (rec?.enabled && adminProofToken) {
          const valid = await checkTwoFactorProof(adminProofToken);
          if (active && valid) setUnlocked(true);
        }
      } finally {
        if (active) setGateChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isAdmin, currentUser.uid, adminProofToken]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setActionError('');
    try {
      const data = await adminFetchOverview();
      setUsers(data.users);
      setDeposits(data.deposits);
      setWithdrawals(data.withdrawals);
      setRefunds(data.refunds);
      setTickets(data.tickets);
      setAuditLogs(data.auditLogs);
      setAlerts(data.alerts);
      setAdmins(data.admins);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load administrator records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (unlocked) {
      void loadData();
    }
  }, [unlocked, loadData]);

  async function handleAdmin2faChallenge(e: FormEvent) {
    e.preventDefault();
    if (!totpRecord) return;
    setChallengeError('');
    setChallengeBusy(true);
    try {
      const res = await verifyTwoFactorCode({
        encryptedSecret: totpRecord.encryptedSecret,
        code: challengeCode.trim(),
        recoveryCodeHashes: totpRecord.recoveryCodeHashes,
        purpose: 'admin',
      });
      if (res.usedRecoveryCode) {
        await saveTotpSecurity({
          ...totpRecord,
          recoveryCodeHashes: res.remainingRecoveryHashes,
          updatedAt: new Date().toISOString(),
        });
      }
      await writeAuditLog({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: 'admin',
        action: 'admin_console_unlocked',
        severity: 'info',
        targetType: 'admin',
        targetId: currentUser.uid,
        summary: `Administrator passed 2FA verification${res.usedRecoveryCode ? ' using recovery code' : ''}`,
      });
      onAdminProofIssued(res.proofToken);
      setChallengeCode('');
      setUnlocked(true);
    } catch (err) {
      setChallengeError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setChallengeBusy(false);
    }
  }

  const metrics = useMemo(() => {
    let verifiedVolume = 0;
    let verifiedCount = 0;
    let pendingCount = 0;
    let failedCount = 0;
    const byDay = new Map<string, number>();
    const byMethod = new Map<string, number>();

    for (const d of deposits) {
      if (d.status === 'verified' || d.status === 'refund_requested') {
        verifiedVolume += d.amountKes;
        verifiedCount += 1;
        const day = d.createdAt.slice(0, 10);
        byDay.set(day, (byDay.get(day) || 0) + d.amountKes);
        byMethod.set(d.method, (byMethod.get(d.method) || 0) + d.amountKes);
      } else if (d.status === 'pending') {
        pendingCount += 1;
      } else if (d.status === 'failed') {
        failedCount += 1;
      }
    }

    const dailyChart = Array.from(byDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([day, amount]) => ({ date: formatShortDate(day), amount }));

    const methodChart = Array.from(byMethod.entries()).map(([method, value]) => ({
      name: methodLabel(method as 'mpesa' | 'card' | 'bank'),
      value,
    }));

    const openAlerts = alerts.filter((a) => a.status === 'open').length;

    return { verifiedVolume, verifiedCount, pendingCount, failedCount, dailyChart, methodChart, openAlerts };
  }, [deposits, alerts]);

  const filteredTx = useMemo(() => {
    const q = searchTx.trim().toLowerCase();
    if (!q) return deposits;
    return deposits.filter(
      (d) =>
        d.txId.toLowerCase().includes(q) ||
        d.userEmail.toLowerCase().includes(q) ||
        (d.gatewayReceiptNumber || '').toLowerCase().includes(q)
    );
  }, [deposits, searchTx]);

  if (!isAdmin) {
    return (
      <div className="max-w-lg mx-auto bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
        <Lock className="w-8 h-8 text-slate-400 mx-auto" />
        <h1 className="text-xl font-semibold text-slate-950">Administrator Access Restricted</h1>
        <p className="text-sm text-slate-600">
          This area is protected by role-based access control and is only accessible to verified Deposit Hub
          administrators.
        </p>
      </div>
    );
  }

  if (gateChecking) {
    return <div className="p-8 text-sm text-slate-500">Verifying administrator security clearance...</div>;
  }

  // Mandatory 2FA enrollment for administrators
  if (!totpRecord?.enabled) {
    return (
      <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-xl p-8 space-y-5">
        <div className="flex items-center gap-2.5 text-blue-700">
          <ShieldCheck className="w-6 h-6" />
          <h1 className="text-xl font-semibold text-slate-950">Two-Factor Authentication Required</h1>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed">
          Administrator policy requires TOTP two-factor authentication before accessing user accounts, financial
          reports, refund reviews, or security audit logs. Enable 2FA on your account first to unlock the Administrator
          Dashboard.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('security')}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
        >
          <KeyRound className="w-4 h-4" />
          Set Up 2FA in Security
        </button>
      </div>
    );
  }

  // Step-up 2FA challenge for administrator console
  if (!unlocked) {
    return (
      <div className="max-w-md mx-auto bg-white border border-slate-200 rounded-xl p-8 space-y-5">
        <div>
          <p className="text-xs font-medium text-blue-700">Administrator Step-Up Check</p>
          <h1 className="text-xl font-semibold text-slate-950 mt-1">Verify Two-Factor Code</h1>
          <p className="text-sm text-slate-600 mt-1">
            Enter the 6-digit code from your authenticator app or a recovery code to access sensitive admin functions.
          </p>
        </div>
        {challengeError && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{challengeError}</span>
          </div>
        )}
        <form onSubmit={handleAdmin2faChallenge} className="space-y-4">
          <input
            type="text"
            value={challengeCode}
            onChange={(e) => setChallengeCode(e.target.value)}
            placeholder="6-digit code or XXXX-XXXX"
            required
            autoFocus
            className="w-full px-3.5 py-2.5 text-base font-mono tracking-wider tabular-nums border border-slate-300 rounded-lg bg-white text-slate-950 focus:border-blue-700 focus:outline-none"
          />
          <button
            type="submit"
            disabled={challengeBusy || challengeCode.trim().length < 6}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors"
          >
            {challengeBusy ? 'Verifying...' : 'Unlock Administrator Dashboard'}
          </button>
        </form>
      </div>
    );
  }

  function exportFinancialReport() {
    downloadCsv(
      `deposit-hub-financial-report-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Transaction ID', 'User Email', 'Amount (KES)', 'Method', 'Status', 'Gateway Receipt', 'Verification Mode', 'Created At', 'Verified At'],
      deposits.map((d) => [
        d.txId,
        d.userEmail,
        d.amountKes,
        methodLabel(d.method),
        statusLabel(d.status),
        d.gatewayReceiptNumber || '',
        d.verificationMode,
        formatDateTime(d.createdAt),
        d.verifiedAt ? formatDateTime(d.verifiedAt) : '',
      ])
    );
  }

  function exportAuditCsv() {
    downloadCsv(
      `deposit-hub-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Log ID', 'Timestamp', 'Actor Email', 'Role', 'Action', 'Severity', 'Target', 'Summary'],
      auditLogs.map((l) => [
        l.logId,
        formatDateTime(l.createdAt),
        l.actorEmail,
        l.actorRole,
        l.action,
        l.severity,
        `${l.targetType}:${l.targetId}`,
        l.summary,
      ])
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Administrator Console</h1>
          <p className="text-sm text-slate-600 mt-1">
            Role-based oversight · 2FA verified session · {admins.length || 1} authorized admin(s)
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={exportFinancialReport}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Financial Report
          </button>
        </div>
      </div>

      {actionError && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}
      {actionNotice && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{actionNotice}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-slate-950 text-white border border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-300">Total Successful Deposits</p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-2">{formatKes(metrics.verifiedVolume)}</p>
          <p className="text-xs text-blue-300 mt-1">{metrics.verifiedCount} verified</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Registered Users</p>
          <p className="font-mono text-2xl font-semibold text-slate-950 tabular-nums mt-2">{users.length}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Pending Transactions</p>
          <p className="font-mono text-2xl font-semibold text-slate-950 tabular-nums mt-2">{metrics.pendingCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Failed Transactions</p>
          <p className="font-mono text-2xl font-semibold text-slate-950 tabular-nums mt-2">{metrics.failedCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Open Security Alerts</p>
          <p className={`font-mono text-2xl font-semibold tabular-nums mt-2 ${metrics.openAlerts > 0 ? 'text-red-700' : 'text-slate-950'}`}>
            {metrics.openAlerts}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {(
          [
            { id: 'analytics', label: 'Analytics' },
            { id: 'transactions', label: `Transactions (${deposits.length})` },
            { id: 'withdrawals', label: `Withdrawals (${withdrawals.length})` },
            { id: 'users', label: `Users (${users.length})` },
            { id: 'refunds', label: `Refunds (${refunds.length})` },
            { id: 'support', label: `Support (${tickets.length})` },
            { id: 'audit', label: `Audit & Alerts (${auditLogs.length})` },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === item.id ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-950'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'analytics' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-950 mb-1">Daily Verified Deposit Volume</h2>
            <p className="text-xs text-slate-500 mb-5">Last 14 active settlement days (KES)</p>
            {metrics.dailyChart.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-slate-500 bg-slate-50 rounded-lg border border-dashed border-slate-200">
                No verified deposits yet to chart.
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={metrics.dailyChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val: unknown) => [formatKes(Number(val)), 'Deposits']} />
                    <Bar dataKey="amount" fill="#1d4ed8" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-950 mb-1">Channel Mix</h2>
            <p className="text-xs text-slate-500 mb-5">Verified volume by payment method</p>
            {metrics.methodChart.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-slate-500 bg-slate-50 rounded-lg border border-dashed border-slate-200">
                No data yet.
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={metrics.methodChart} dataKey="value" nameKey="name" innerRadius={52} outerRadius={84} paddingAngle={3}>
                      {metrics.methodChart.map((entry, idx) => (
                        <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val: unknown) => formatKes(Number(val))} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'transactions' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-slate-950">All Deposit Transactions</h2>
            <input
              type="text"
              value={searchTx}
              onChange={(e) => setSearchTx(e.target.value)}
              placeholder="Search ID, email, or receipt"
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white w-64"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4">TX ID</th>
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Mode</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTx.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-900">{d.txId}</td>
                    <td className="py-3 px-4 text-slate-700">{d.userEmail}</td>
                    <td className="py-3 px-4 text-slate-700">{methodLabel(d.method)}</td>
                    <td className="py-3 px-4 font-medium">{statusLabel(d.status)}</td>
                    <td className="py-3 px-4 text-slate-500">{d.verificationMode === 'live' ? 'Live' : 'Sandbox'}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-950">{formatKes(d.amountKes)}</td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onViewReceipt(d)}
                        className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Email Verified</th>
                  <th className="py-3 px-4">2FA</th>
                  <th className="py-3 px-4 text-right">Total Deposited</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50/80">
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{u.displayName}</p>
                      <p className="text-slate-500">{u.email}</p>
                    </td>
                    <td className="py-3 px-4 capitalize text-slate-700">{u.role}</td>
                    <td className="py-3 px-4">{u.emailVerified ? 'Yes' : 'No'}</td>
                    <td className="py-3 px-4">{u.twoFactorEnabled ? 'Enabled' : 'Disabled'}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatKes(u.totalDepositedKes)}
                    </td>
                    <td className="py-3 px-4">
                      <span className={u.status === 'active' ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
                        {u.status === 'active' ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {u.uid !== currentUser.uid && (
                        <button
                          type="button"
                          onClick={async () => {
                            const next = u.status === 'active' ? 'suspended' : 'active';
                            await adminToggleUserStatus(u, next, currentUser);
                            setActionNotice(`Updated ${u.email} to ${next}.`);
                            await loadData();
                          }}
                          className="text-blue-700 hover:underline font-medium"
                        >
                          {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'withdrawals' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {withdrawals.length === 0 ? (
            <p className="p-8 text-sm text-slate-500">No withdrawal requests submitted yet.</p>
          ) : (
            withdrawals.map((w) => (
              <div key={w.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-950">
                      <span className="font-mono">{w.wdId}</span> · {formatUsd(w.amountUsd)} ({formatKes(w.amountKes)}) · {w.userEmail}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {methodLabel(w.method)} · {w.destinationMasked} · {formatDateTime(w.createdAt)}
                    </p>
                    {w.note && <p className="text-xs text-slate-700 mt-1.5">Note: {w.note}</p>}
                    {w.adminNote && (
                      <p className="text-xs text-slate-600 mt-1">Review note: {w.adminNote}</p>
                    )}
                  </div>
                  <span className="text-xs font-semibold text-slate-700">{statusLabel(w.status)}</span>
                </div>
                {(w.status === 'pending' || w.status === 'approved') && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={noteDrafts[w.id] || ''}
                      onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [w.id]: e.target.value }))}
                      placeholder="Compliance payout note"
                      className="flex-1 min-w-[220px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    {w.status === 'pending' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await adminReviewWithdrawal(w, 'approved', noteDrafts[w.id] || 'Approved within weekly $1,000 limit.', currentUser);
                          setActionNotice(`Withdrawal ${w.wdId} approved.`);
                          await loadData();
                        }}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
                      >
                        Approve
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await adminReviewWithdrawal(w, 'completed', noteDrafts[w.id] || 'Payout completed.', currentUser);
                        setActionNotice(`Withdrawal ${w.wdId} marked completed.`);
                        await loadData();
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
                    >
                      Mark Completed
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await adminReviewWithdrawal(w, 'rejected', noteDrafts[w.id] || 'Rejected after review.', currentUser);
                        setActionNotice(`Withdrawal ${w.wdId} rejected.`);
                        await loadData();
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'refunds' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {refunds.length === 0 ? (
            <p className="p-8 text-sm text-slate-500">No refund requests to review.</p>
          ) : (
            refunds.map((r) => (
              <div key={r.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-950">
                      {r.txId} · {formatKes(r.amountKes)} · {r.userEmail}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {r.requestId} · {r.reason.replace(/_/g, ' ')} · {formatDateTime(r.createdAt)}
                    </p>
                    <p className="text-sm text-slate-700 mt-2">{r.details}</p>
                  </div>
                  <span className="text-xs font-semibold text-slate-700">{statusLabel(r.status)}</span>
                </div>
                {(r.status === 'submitted' || r.status === 'under_review') && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={noteDrafts[r.id] || ''}
                      onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))}
                      placeholder="Compliance review note"
                      className="flex-1 min-w-[220px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        await adminReviewRefund(r, 'approved', noteDrafts[r.id] || 'Approved after compliance review.', currentUser);
                        setActionNotice(`Refund ${r.requestId} approved.`);
                        await loadData();
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await adminReviewRefund(r, 'rejected', noteDrafts[r.id] || 'Does not qualify under refund policy.', currentUser);
                        setActionNotice(`Refund ${r.requestId} rejected.`);
                        await loadData();
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'support' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {tickets.length === 0 ? (
            <p className="p-8 text-sm text-slate-500">No support tickets submitted.</p>
          ) : (
            tickets.map((t) => (
              <div key={t.id} className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-950">{t.subject}</p>
                    <p className="text-xs text-slate-500">
                      {t.ticketId} · {t.userEmail} · {formatDateTime(t.createdAt)}
                    </p>
                    <p className="text-sm text-slate-700 mt-1.5">{t.message}</p>
                  </div>
                  <span className="text-xs font-semibold text-slate-700">{statusLabel(t.status)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={noteDrafts[t.id] ?? t.adminResponse ?? ''}
                    onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))}
                    placeholder="Write support response..."
                    className="flex-1 min-w-[220px] px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await adminRespondSupportTicket(t, 'resolved', noteDrafts[t.id] || 'Resolved by support.', currentUser);
                      setActionNotice(`Ticket ${t.ticketId} resolved.`);
                      await loadData();
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800"
                  >
                    Reply & Resolve
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-6">
          {alerts.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-950">Suspicious Activity Alerts</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {alerts.map((a) => (
                  <div key={a.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {a.type} · <span className={a.severity === 'critical' ? 'text-red-700' : 'text-amber-700'}>{a.severity}</span>
                      </p>
                      <p className="text-slate-600 mt-0.5">{a.message}</p>
                    </div>
                    {a.status === 'open' ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await adminUpdateAlertStatus(a, 'resolved', currentUser);
                          setActionNotice(`Alert ${a.alertId} resolved.`);
                          await loadData();
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-blue-700 border border-blue-200 rounded-md hover:bg-blue-50"
                      >
                        Mark Resolved
                      </button>
                    ) : (
                      <span className="text-slate-500 capitalize">{a.status}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-950">Immutable Audit Log</h2>
              <button
                type="button"
                onClick={exportAuditCsv}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Timestamp</th>
                    <th className="py-2.5 px-4">Actor</th>
                    <th className="py-2.5 px-4">Action</th>
                    <th className="py-2.5 px-4">Severity</th>
                    <th className="py-2.5 px-4">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTime(l.createdAt)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-800 whitespace-nowrap">{l.actorEmail}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">{l.action}</td>
                      <td className="py-2.5 px-4 capitalize">
                        <span className={l.severity === 'critical' ? 'text-red-700 font-medium' : l.severity === 'warning' ? 'text-amber-700 font-medium' : 'text-slate-600'}>
                          {l.severity}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">{l.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
