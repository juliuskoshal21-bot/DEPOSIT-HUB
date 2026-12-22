import { useMemo } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { ArrowRight, FileText, ShieldCheck, CheckCircle2, Clock, XCircle } from 'lucide-react';
import type { AppView, DepositRecord, PaymentCapabilities, UserProfile, WithdrawalRecord } from '../types';
import { formatDateTime, formatKes, formatShortDate, formatUsd, methodLabel, statusLabel } from '../lib/format';

interface DashboardHomeViewProps {
  userProfile: UserProfile;
  deposits: DepositRecord[];
  withdrawals: WithdrawalRecord[];
  capabilities: PaymentCapabilities | null;
  loading: boolean;
  onNavigate: (view: AppView) => void;
  onViewReceipt: (deposit: DepositRecord) => void;
}

export function DashboardHomeView({
  userProfile,
  deposits,
  withdrawals,
  capabilities,
  loading,
  onNavigate,
  onViewReceipt,
}: DashboardHomeViewProps) {
  const stats = useMemo(() => {
    let verifiedTotal = 0;
    let verifiedCount = 0;
    let pendingCount = 0;
    let failedCount = 0;
    const byDay = new Map<string, number>();

    for (const d of deposits) {
      if (d.status === 'verified' || d.status === 'refund_requested') {
        verifiedTotal += d.amountKes;
        verifiedCount += 1;
        const day = d.createdAt.slice(0, 10);
        byDay.set(day, (byDay.get(day) || 0) + d.amountKes);
      } else if (d.status === 'pending') {
        pendingCount += 1;
      } else if (d.status === 'failed') {
        failedCount += 1;
      }
    }

    const committedWithdrawalsKes = withdrawals
      .filter((w) => w.status !== 'rejected')
      .reduce((sum, w) => sum + w.amountKes, 0);
    const availableKes = Math.max(0, verifiedTotal - committedWithdrawalsKes);
    const weekCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const weeklyUsedUsd = withdrawals
      .filter((w) => w.status !== 'rejected' && new Date(w.createdAt).getTime() >= weekCutoff)
      .reduce((sum, w) => sum + w.amountUsd, 0);
    const weeklyLimitUsd = capabilities?.weeklyWithdrawalLimitUsd || 1000;
    const remainingWeeklyUsd = Math.max(0, weeklyLimitUsd - weeklyUsedUsd);

    const chartData = Array.from(byDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([day, total]) => ({
        date: formatShortDate(day),
        amount: total,
      }));

    return {
      verifiedTotal,
      availableKes,
      weeklyUsedUsd,
      weeklyLimitUsd,
      remainingWeeklyUsd,
      verifiedCount,
      pendingCount,
      failedCount,
      chartData,
    };
  }, [deposits, withdrawals, capabilities]);

  const recent = deposits.slice(0, 6);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
            Welcome back, {userProfile.displayName}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Weekly withdrawal limit: {formatUsd(stats.remainingWeeklyUsd)} remaining ·{' '}
            {userProfile.twoFactorEnabled ? '2FA active' : '2FA recommended'}
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('withdraw')}
            className="px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            Withdraw
          </button>
          <button
            type="button"
            onClick={() => onNavigate('deposit')}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
          >
            <span>Make a Deposit</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-950 text-white border border-slate-800 rounded-xl p-5">
          <p className="text-xs text-slate-300">Available Balance</p>
          <p className="font-mono text-2xl font-semibold tabular-nums mt-2 tracking-tight">
            {loading ? '—' : formatKes(stats.availableKes)}
          </p>
          <p className="text-xs text-blue-300 mt-2">
            Verified: {formatKes(stats.verifiedTotal)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Weekly Withdrawals Used</p>
          <p className="font-mono text-2xl font-semibold text-slate-950 tabular-nums mt-2">
            {loading ? '—' : formatUsd(stats.weeklyUsedUsd)}
          </p>
          <p className="text-xs text-slate-500 mt-2">of {formatUsd(stats.weeklyLimitUsd)} / 7 days</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Pending Verification</p>
          <p className="font-mono text-2xl font-semibold text-slate-950 tabular-nums mt-2">
            {loading ? '—' : stats.pendingCount}
          </p>
          <p className="text-xs text-slate-500 mt-2">Awaiting confirmation</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Failed Attempts</p>
          <p className="font-mono text-2xl font-semibold text-slate-950 tabular-nums mt-2">
            {loading ? '—' : stats.failedCount}
          </p>
          <p className="text-xs text-slate-500 mt-2">No funds credited</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Deposit Trend Chart */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-base font-semibold text-slate-950">Verified Deposit Activity</h2>
              <p className="text-xs text-slate-500 mt-0.5">Daily verified totals in KES</p>
            </div>
          </div>
          {stats.chartData.length === 0 ? (
            <div className="h-60 flex flex-col items-center justify-center text-center bg-slate-50 rounded-lg border border-dashed border-slate-200 p-6">
              <p className="text-sm font-medium text-slate-800">No verified deposit data yet</p>
              <p className="text-xs text-slate-500 mt-1 max-w-xs">
                Once a deposit passes server verification, your deposit trend will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dhAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#1d4ed8" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#1d4ed8" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(val: unknown) => [formatKes(Number(val)), 'Verified']}
                    contentStyle={{
                      backgroundColor: '#0d1a33',
                      border: 'none',
                      borderRadius: '8px',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="amount"
                    stroke="#1d4ed8"
                    strokeWidth={2}
                    fill="url(#dhAreaGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Policy & Security Card */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-slate-950 font-semibold">
              <ShieldCheck className="w-5 h-5 text-blue-700" />
              <h2>Account Safeguards</h2>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Withdrawals are capped at {formatUsd(stats.weeklyLimitUsd)} USD per rolling 7-day week and reviewed by
              an administrator before payout.
            </p>
            <div className="pt-2 space-y-2 text-xs text-slate-600 border-t border-slate-100">
              <p className="flex justify-between">
                <span>Email verification</span>
                <span className={userProfile.emailVerified ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                  {userProfile.emailVerified ? 'Verified' : 'Pending'}
                </span>
              </p>
              <p className="flex justify-between">
                <span>Two-factor authentication</span>
                <span className={userProfile.twoFactorEnabled ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                  {userProfile.twoFactorEnabled ? 'Enabled' : 'Not enabled'}
                </span>
              </p>
              <p className="flex justify-between">
                <span>Weekly withdrawal cap</span>
                <span className="text-slate-900 font-medium">{formatUsd(stats.weeklyLimitUsd)} / week</span>
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {!userProfile.twoFactorEnabled && (
              <button
                type="button"
                onClick={() => onNavigate('security')}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors"
              >
                Enable Two-Factor Security
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('policies')}
              className="w-full py-2 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
            >
              Review Terms & Refunds
            </button>
          </div>
        </div>
      </div>

      {/* Recent Transactions */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-950">Recent Deposits</h2>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="text-xs font-medium text-blue-700 hover:underline"
          >
            View All History
          </button>
        </div>

        {recent.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">
            No deposits recorded yet. Use <strong>Make a Deposit</strong> to begin.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <tr>
                  <th className="py-3 px-4">Transaction ID</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recent.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                      {d.txId}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">{methodLabel(d.method)}</td>
                    <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(d.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {d.status === 'verified' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        ) : d.status === 'failed' ? (
                          <XCircle className="w-3.5 h-3.5 text-red-600" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-amber-600" />
                        )}
                        <span>{statusLabel(d.status)}</span>
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs font-medium text-slate-950 tabular-nums whitespace-nowrap">
                      {formatKes(d.amountKes)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onViewReceipt(d)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
