import { useMemo, useState, type FormEvent } from 'react';
import {
  Smartphone,
  Landmark,
  AlertCircle,
  CheckCircle2,
  Clock,
  XCircle,
  ArrowUpRight,
  ShieldCheck,
} from 'lucide-react';
import type {
  AppView,
  DepositRecord,
  PaymentCapabilities,
  UserProfile,
  WithdrawalMethod,
  WithdrawalRecord,
} from '../types';
import { initiateWithdrawalOnServer } from '../lib/api';
import { createWithdrawalDoc, writeAuditLog } from '../lib/firestoreService';
import {
  formatDateTime,
  formatKes,
  formatUsd,
  generateIdempotencyKey,
  methodLabel,
  statusLabel,
} from '../lib/format';

const DEFAULT_WEEKLY_LIMIT_USD = 1000;
const DEFAULT_USD_TO_KES_RATE = 129;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const PRESET_USD = [50, 100, 250, 500, 1000];

interface WithdrawViewProps {
  userProfile: UserProfile;
  emailVerified: boolean;
  capabilities: PaymentCapabilities | null;
  deposits: DepositRecord[];
  withdrawals: WithdrawalRecord[];
  onResendVerification: () => Promise<void>;
  onWithdrawalUpdated: () => Promise<void>;
  onNavigate: (view: AppView) => void;
}

export function WithdrawView({
  userProfile,
  emailVerified,
  capabilities,
  deposits,
  withdrawals,
  onResendVerification,
  onWithdrawalUpdated,
  onNavigate,
}: WithdrawViewProps) {
  const weeklyLimitUsd = capabilities?.weeklyWithdrawalLimitUsd || DEFAULT_WEEKLY_LIMIT_USD;
  const usdToKesRate = capabilities?.usdToKesRate || DEFAULT_USD_TO_KES_RATE;

  const [method, setMethod] = useState<WithdrawalMethod>('mpesa');
  const [amountUsdInput, setAmountUsdInput] = useState('100');
  const [destination, setDestination] = useState('');
  const [note, setNote] = useState('');
  const [policyAcknowledged, setPolicyAcknowledged] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resendDone, setResendDone] = useState(false);

  const summary = useMemo(() => {
    const verifiedTotalKes = deposits
      .filter((d) => d.status === 'verified' || d.status === 'refund_requested')
      .reduce((sum, d) => sum + d.amountKes, 0);

    const committedWithdrawalsKes = withdrawals
      .filter((w) => w.status !== 'rejected')
      .reduce((sum, w) => sum + w.amountKes, 0);

    const availableKes = Math.max(0, verifiedTotalKes - committedWithdrawalsKes);
    const availableUsd = availableKes / usdToKesRate;

    const cutoff = Date.now() - WEEK_MS;
    const weeklyUsedUsd = withdrawals
      .filter((w) => w.status !== 'rejected' && new Date(w.createdAt).getTime() >= cutoff)
      .reduce((sum, w) => sum + w.amountUsd, 0);

    const remainingWeeklyUsd = Math.max(0, Math.round((weeklyLimitUsd - weeklyUsedUsd) * 100) / 100);
    const maxWithdrawableUsd = Math.max(
      0,
      Math.floor(Math.min(remainingWeeklyUsd, availableUsd) * 100) / 100
    );
    const usedPercent = Math.min(100, Math.round((weeklyUsedUsd / weeklyLimitUsd) * 100));

    return {
      verifiedTotalKes,
      committedWithdrawalsKes,
      availableKes,
      availableUsd,
      weeklyUsedUsd,
      remainingWeeklyUsd,
      maxWithdrawableUsd,
      usedPercent,
    };
  }, [deposits, withdrawals, usdToKesRate, weeklyLimitUsd]);

  const amountUsdNum = Number(amountUsdInput);
  const amountKesPreview = Number.isFinite(amountUsdNum) && amountUsdNum > 0
    ? Math.round(amountUsdNum * usdToKesRate * 100) / 100
    : 0;
  const isSuspended = userProfile.status === 'suspended';

  const validAmount =
    Number.isFinite(amountUsdNum) &&
    amountUsdNum >= 1 &&
    amountUsdNum <= weeklyLimitUsd &&
    amountUsdNum <= summary.remainingWeeklyUsd &&
    amountKesPreview <= summary.availableKes;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!emailVerified) {
      setError('Verify your email address before requesting a withdrawal.');
      return;
    }
    if (isSuspended) {
      setError('Your account is currently suspended. Contact customer support.');
      return;
    }
    if (!Number.isFinite(amountUsdNum) || amountUsdNum < 1) {
      setError('Enter a withdrawal amount of at least $1.00 USD.');
      return;
    }
    if (amountUsdNum > summary.remainingWeeklyUsd) {
      setError(
        `Weekly limit exceeded. You can withdraw up to ${formatUsd(summary.remainingWeeklyUsd)} more this rolling 7-day week.`
      );
      return;
    }
    if (amountKesPreview > summary.availableKes) {
      setError(
        `Insufficient available balance. Your available balance is ${formatKes(summary.availableKes)} (${formatUsd(summary.availableUsd)}).`
      );
      return;
    }
    if (destination.trim().length < 3) {
      setError(
        method === 'mpesa'
          ? 'Enter a valid Kenyan M-Pesa phone number (e.g. 0712345678).'
          : 'Enter your bank account or settlement reference.'
      );
      return;
    }
    if (!policyAcknowledged) {
      setError('Please confirm the weekly withdrawal cap and compliance review notice.');
      return;
    }

    setBusy(true);
    try {
      const serverWd = await initiateWithdrawalOnServer({
        amountUsd: Math.round(amountUsdNum * 100) / 100,
        method,
        destination: destination.trim(),
        idempotencyKey,
        policyAcknowledged: true,
        note: note.trim() || undefined,
        reportedWeeklyUsedUsd: summary.weeklyUsedUsd,
        reportedAvailableKes: summary.availableKes,
      });

      await createWithdrawalDoc({
        wdId: serverWd.wdId,
        idempotencyKey: serverWd.idempotencyKey,
        userId: userProfile.uid,
        userEmail: userProfile.email,
        userName: userProfile.displayName,
        amountUsd: serverWd.amountUsd,
        amountKes: serverWd.amountKes,
        exchangeRate: serverWd.exchangeRate,
        method: serverWd.method,
        destinationMasked: serverWd.destinationMasked,
        serverSignature: serverWd.serverSignature,
        note: serverWd.note,
        createdAt: serverWd.createdAt,
      });

      await writeAuditLog({
        actorUid: userProfile.uid,
        actorEmail: userProfile.email,
        actorRole: userProfile.role,
        action: 'withdrawal_requested',
        severity: 'info',
        targetType: 'withdrawal',
        targetId: serverWd.wdId,
        summary: `Requested ${formatUsd(serverWd.amountUsd)} (${formatKes(serverWd.amountKes)}) via ${methodLabel(method)}`,
      });

      setNotice(
        `Withdrawal request ${serverWd.wdId} for ${formatUsd(serverWd.amountUsd)} (${formatKes(serverWd.amountKes)}) submitted and queued for administrator review.`
      );
      setDestination('');
      setNote('');
      setPolicyAcknowledged(false);
      setIdempotencyKey(generateIdempotencyKey());
      await onWithdrawalUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit withdrawal request.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Withdraw Funds</h1>
        <p className="text-sm text-slate-600 mt-1">
          Withdrawals are capped at <strong>{formatUsd(weeklyLimitUsd)} USD per rolling 7-day week</strong> and require
          administrator review before payout.
        </p>
      </div>

      {/* Balance & Weekly Cap Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-slate-950 text-white border border-slate-800 rounded-xl p-6 space-y-1.5">
          <p className="text-xs text-slate-300">Available Balance</p>
          <p className="font-mono text-2xl font-semibold tabular-nums tracking-tight">
            {formatKes(summary.availableKes)}
          </p>
          <p className="text-xs text-blue-300 font-mono tabular-nums">
            Approx. {formatUsd(summary.availableUsd)} USD · Rate 1 USD = {usdToKesRate} KES
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs text-slate-500">Rolling 7-Day Withdrawal Limit</p>
              <p className="font-mono text-xl font-semibold text-slate-950 tabular-nums mt-1">
                {formatUsd(summary.remainingWeeklyUsd)} <span className="text-xs font-sans font-normal text-slate-500">remaining</span>
              </p>
            </div>
            <span className="font-mono text-xs text-slate-600 tabular-nums">
              {formatUsd(summary.weeklyUsedUsd)} / {formatUsd(weeklyLimitUsd)}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${summary.usedPercent >= 90 ? 'bg-amber-600' : 'bg-blue-700'}`}
              style={{ width: `${summary.usedPercent}%` }}
            />
          </div>
          <p className="text-xs text-slate-500">
            Used capacity automatically resets 7 days after each submitted withdrawal request.
          </p>
        </div>
      </div>

      {!emailVerified && (
        <div className="border border-amber-200 bg-amber-50 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="text-sm text-amber-900">
            <p className="font-semibold">Email verification required</p>
            <p className="mt-0.5">
              Verify <span className="font-medium">{userProfile.email}</span> before submitting a withdrawal request.
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              await onResendVerification();
              setResendDone(true);
            }}
            className="px-4 py-2 text-sm font-medium text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
          >
            {resendDone ? 'Email Sent' : 'Resend Link'}
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2.5 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Withdrawal Form */}
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-slate-950">Request Withdrawal</h2>
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <ShieldCheck className="w-4 h-4 text-blue-700" />
            Max {formatUsd(weeklyLimitUsd)} / week
          </span>
        </div>

        <div>
          <p className="text-sm font-semibold text-slate-900 mb-3">1. Payout Method</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                { id: 'mpesa', label: 'M-Pesa Mobile Money', sub: 'Kenyan mobile number (07xx / 01xx)', icon: Smartphone },
                { id: 'bank', label: 'Bank Account', sub: 'EFT / PesaLink settlement account', icon: Landmark },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = method === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setMethod(item.id);
                    setDestination('');
                    setError('');
                  }}
                  className={`p-4 rounded-xl border text-left transition-colors ${
                    active ? 'border-blue-700 bg-blue-50/70' : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <Icon className={`w-5 h-5 mb-2 ${active ? 'text-blue-700' : 'text-slate-500'}`} />
                  <p className="text-sm font-semibold text-slate-950">{item.label}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{item.sub}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div>
            <label htmlFor="wd-amount" className="block text-sm font-semibold text-slate-900 mb-2">
              2. Amount (USD)
            </label>
            <input
              id="wd-amount"
              type="number"
              min={1}
              max={weeklyLimitUsd}
              step="0.01"
              value={amountUsdInput}
              onChange={(e) => setAmountUsdInput(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 text-base font-mono tabular-nums border border-slate-300 rounded-lg bg-white text-slate-950 focus:border-blue-700 focus:outline-none"
            />
            <p className="text-xs text-slate-600 mt-1.5 font-mono tabular-nums">
              Equivalent: {formatKes(amountKesPreview)}
            </p>
            <div className="flex flex-wrap gap-2 mt-2.5">
              {PRESET_USD.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={amt > summary.remainingWeeklyUsd}
                  onClick={() => setAmountUsdInput(String(amt))}
                  className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-md border transition-colors disabled:opacity-40 ${
                    Number(amountUsdInput) === amt
                      ? 'border-blue-700 bg-blue-50 text-blue-800 font-medium'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  ${amt}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="wd-dest" className="block text-sm font-semibold text-slate-900 mb-2">
              {method === 'mpesa' ? '3. M-Pesa Recipient Number' : '3. Bank Account Number'}
            </label>
            <input
              id="wd-dest"
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder={method === 'mpesa' ? '0712 345 678' : 'KCB-0123456789'}
              required
              className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg bg-white text-slate-950 focus:border-blue-700 focus:outline-none"
            />
            <p className="text-xs text-slate-500 mt-2">
              Stored masked on ledger entries for account privacy.
            </p>
          </div>
        </div>

        <div>
          <label htmlFor="wd-note" className="block text-sm font-medium text-slate-700 mb-1.5">
            Note (Optional)
          </label>
          <input
            id="wd-note"
            type="text"
            maxLength={240}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Weekly operating withdrawal"
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-blue-700 focus:outline-none"
          />
        </div>

        <label className="flex items-start gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={policyAcknowledged}
            onChange={(e) => setPolicyAcknowledged(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-blue-700 shrink-0"
          />
          <span className="text-xs text-slate-700 leading-relaxed">
            I confirm this withdrawal request of{' '}
            <strong className="font-mono tabular-nums">
              {Number.isFinite(amountUsdNum) && amountUsdNum > 0 ? formatUsd(amountUsdNum) : '$0.00'}
            </strong>{' '}
            is within my <strong>{formatUsd(weeklyLimitUsd)} USD rolling 7-day limit</strong> and understand that all
            payouts remain pending until reviewed and approved by an authorized administrator. Read our{' '}
            <button
              type="button"
              onClick={() => onNavigate('policies')}
              className="text-blue-700 underline underline-offset-2 font-medium"
            >
              withdrawal policy
            </button>
            .
          </span>
        </label>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
          <p className="text-xs text-slate-500 font-mono truncate">
            Duplicate guard: {idempotencyKey.slice(0, 18)}
          </p>
          <button
            type="submit"
            disabled={busy || !emailVerified || isSuspended || !validAmount}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <span>{busy ? 'Submitting Request...' : 'Submit Withdrawal Request'}</span>
            {!busy && <ArrowUpRight className="w-4 h-4" />}
          </button>
        </div>
      </form>

      {/* Withdrawal History */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-950">Withdrawal History</h2>
        </div>
        {withdrawals.length === 0 ? (
          <p className="p-8 text-sm text-slate-600 text-center">No withdrawal requests submitted yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <tr>
                  <th className="py-3 px-4">Reference</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Destination</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Amount (USD)</th>
                  <th className="py-3 px-4 text-right">Amount (KES)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {withdrawals.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                      {w.wdId}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(w.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                      {methodLabel(w.method)} · {w.destinationMasked}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {w.status === 'completed' || w.status === 'approved' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        ) : w.status === 'rejected' ? (
                          <XCircle className="w-3.5 h-3.5 text-red-600" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-amber-600" />
                        )}
                        <span
                          className={
                            w.status === 'completed' || w.status === 'approved'
                              ? 'text-emerald-700'
                              : w.status === 'rejected'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }
                        >
                          {statusLabel(w.status)}
                        </span>
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs font-medium text-slate-950 tabular-nums whitespace-nowrap">
                      {formatUsd(w.amountUsd)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatKes(w.amountKes)}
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
