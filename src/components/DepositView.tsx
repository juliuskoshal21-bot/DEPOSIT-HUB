import { useState, type FormEvent } from 'react';
import {
  Smartphone,
  CreditCard,
  Landmark,
  ShieldAlert,
  CheckCircle2,
  Clock,
  XCircle,
  AlertCircle,
  FileText,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import type {
  AppView,
  DepositMethod,
  DepositRecord,
  PaymentCapabilities,
  UserProfile,
} from '../types';
import { initiateDepositOnServer, verifyDepositOnServer } from '../lib/api';
import {
  createPendingDepositDoc,
  finalizeVerifiedDepositDoc,
  markDepositFailedDoc,
  writeAuditLog,
} from '../lib/firestoreService';
import { formatKes, generateIdempotencyKey, methodLabel } from '../lib/format';

interface DepositViewProps {
  userProfile: UserProfile;
  emailVerified: boolean;
  capabilities: PaymentCapabilities | null;
  onResendVerification: () => Promise<void>;
  onDepositUpdated: () => Promise<void>;
  onViewReceipt: (deposit: DepositRecord) => void;
  onNavigate: (view: AppView) => void;
}

const PRESET_AMOUNTS = [500, 1000, 5000, 25000];

export function DepositView({
  userProfile,
  emailVerified,
  capabilities,
  onResendVerification,
  onDepositUpdated,
  onViewReceipt,
  onNavigate,
}: DepositViewProps) {
  const [method, setMethod] = useState<DepositMethod>('mpesa');
  const [amountInput, setAmountInput] = useState('1000');
  const [accountRef, setAccountRef] = useState('');
  const [description, setDescription] = useState('');
  const [policyAcknowledged, setPolicyAcknowledged] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resendDone, setResendDone] = useState(false);

  const [pendingTx, setPendingTx] = useState<{
    record: DepositRecord;
    pendingToken: string;
    authorizationUrl?: string;
  } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [settledDeposit, setSettledDeposit] = useState<DepositRecord | null>(null);
  const [failedMessage, setFailedMessage] = useState('');

  const amountNum = Number(amountInput);
  const validAmount = Number.isFinite(amountNum) && amountNum >= 10 && amountNum <= 5_000_000;
  const isSuspended = userProfile.status === 'suspended';

  const methodLive =
    method === 'mpesa'
      ? Boolean(capabilities?.mpesaLiveConfigured)
      : method === 'card'
        ? Boolean(capabilities?.cardLiveConfigured)
        : Boolean(capabilities?.bankLiveConfigured);

  async function handleInitiate(e: FormEvent) {
    e.preventDefault();
    setError('');
    setFailedMessage('');
    setSettledDeposit(null);

    if (!emailVerified) {
      setError('Verify your email address before initiating a deposit.');
      return;
    }
    if (isSuspended) {
      setError('Your account is currently suspended. Contact customer support.');
      return;
    }
    if (!validAmount) {
      setError('Enter an amount between KES 10 and KES 5,000,000.');
      return;
    }
    if (accountRef.trim().length < 3) {
      setError(
        method === 'mpesa'
          ? 'Enter a valid Kenyan M-Pesa phone number (e.g. 0712345678).'
          : method === 'card'
            ? 'Enter the last 4 digits or billing reference for this card payment.'
            : 'Enter your bank account or PesaLink sender reference.'
      );
      return;
    }
    if (!policyAcknowledged) {
      setError('You must confirm the deposit-only policy before submitting a payment.');
      return;
    }

    setBusy(true);
    try {
      const serverInit = await initiateDepositOnServer({
        amountKes: Math.round(amountNum * 100) / 100,
        method,
        accountRef: accountRef.trim(),
        idempotencyKey,
        policyAcknowledged: true,
        description: description.trim() || undefined,
      });

      const createdRecord = await createPendingDepositDoc({
        txId: serverInit.txId,
        idempotencyKey: serverInit.idempotencyKey,
        userId: userProfile.uid,
        userEmail: userProfile.email,
        userName: userProfile.displayName,
        amountKes: serverInit.amountKes,
        method: serverInit.method,
        accountRefMasked: serverInit.accountRefMasked,
        gatewayReference: serverInit.gatewayReference,
        verificationMode: serverInit.verificationMode,
        description: description.trim() || undefined,
        createdAt: serverInit.createdAt,
      });

      await writeAuditLog({
        actorUid: userProfile.uid,
        actorEmail: userProfile.email,
        actorRole: userProfile.role,
        action: 'deposit_initiated',
        severity: 'info',
        targetType: 'deposit',
        targetId: serverInit.txId,
        summary: `Initiated ${methodLabel(method)} deposit of ${formatKes(serverInit.amountKes)} (pending verification)`,
      });

      setPendingTx({
        record: createdRecord,
        pendingToken: serverInit.pendingToken,
        authorizationUrl: serverInit.authorizationUrl,
      });
      await onDepositUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initiate deposit.');
    } finally {
      setBusy(false);
    }
  }

  async function handleServerVerify(sandboxOutcome?: 'verified' | 'failed') {
    if (!pendingTx) return;
    setError('');
    setVerifying(true);
    try {
      const result = await verifyDepositOnServer({
        txId: pendingTx.record.txId,
        gatewayReference: pendingTx.record.gatewayReference,
        pendingToken: pendingTx.pendingToken,
        sandboxOutcome,
      });

      if (result.status === 'pending') {
        setError(result.message || 'Payment is still awaiting confirmation from the provider.');
        return;
      }

      if (result.status === 'failed') {
        const reason = result.failureReason || 'Payment declined or cancelled.';
        await markDepositFailedDoc(pendingTx.record.txId, reason);
        await writeAuditLog({
          actorUid: userProfile.uid,
          actorEmail: userProfile.email,
          actorRole: userProfile.role,
          action: 'deposit_failed',
          severity: 'warning',
          targetType: 'deposit',
          targetId: pendingTx.record.txId,
          summary: `Deposit ${pendingTx.record.txId} failed verification: ${reason}`,
        });
        setFailedMessage(reason);
        setPendingTx(null);
        setIdempotencyKey(generateIdempotencyKey());
        await onDepositUpdated();
        return;
      }

      // Verified! Write server-signed settlement data into Firestore
      await finalizeVerifiedDepositDoc({
        txId: pendingTx.record.txId,
        userId: userProfile.uid,
        amountKes: pendingTx.record.amountKes,
        gatewayReceiptNumber: result.gatewayReceiptNumber!,
        serverSignature: result.serverSignature!,
        verifiedAt: result.verifiedAt!,
      });

      await writeAuditLog({
        actorUid: userProfile.uid,
        actorEmail: userProfile.email,
        actorRole: userProfile.role,
        action: 'deposit_verified',
        severity: 'info',
        targetType: 'deposit',
        targetId: pendingTx.record.txId,
        summary: `Verified ${formatKes(pendingTx.record.amountKes)} via ${methodLabel(pendingTx.record.method)} (Receipt ${result.gatewayReceiptNumber})`,
      });

      const finalized: DepositRecord = {
        ...pendingTx.record,
        status: 'verified',
        gatewayReceiptNumber: result.gatewayReceiptNumber,
        serverSignature: result.serverSignature,
        verifiedAt: result.verifiedAt,
        updatedAt: result.verifiedAt!,
        receiptIssued: true,
      };
      setSettledDeposit(finalized);
      setPendingTx(null);
      setIdempotencyKey(generateIdempotencyKey());
      setAccountRef('');
      setDescription('');
      setPolicyAcknowledged(false);
      await onDepositUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify transaction status.');
    } finally {
      setVerifying(false);
    }
  }

  function resetForm() {
    setPendingTx(null);
    setSettledDeposit(null);
    setFailedMessage('');
    setError('');
    setIdempotencyKey(generateIdempotencyKey());
  }

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Make a Deposit</h1>
        <p className="text-sm text-slate-600 mt-1">
          Fund your Deposit Hub account securely. All payments remain pending until verified by the server.
        </p>
      </div>

      {/* Mandatory Deposit-Only Disclosure Banner (no thick left border) */}
      <div className="border border-blue-200 bg-blue-50/70 rounded-xl p-5 flex items-start gap-3.5">
        <ShieldAlert className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
        <div className="text-sm text-slate-800 space-y-1">
          <p className="font-semibold text-slate-950">Important: Withdrawal Cap Notice</p>
          <p className="leading-relaxed">
            Withdrawals from Deposit Hub are capped at <strong>$1,000 USD per rolling 7-day week</strong> and require
            administrator review. Review our{' '}
            <button
              type="button"
              onClick={() => onNavigate('policies')}
              className="text-blue-700 font-medium underline underline-offset-2"
            >
              withdrawal, refund, and support policies
            </button>{' '}
            before proceeding.
          </p>
        </div>
      </div>

      {!emailVerified && (
        <div className="border border-amber-200 bg-amber-50 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="text-sm text-amber-900">
            <p className="font-semibold">Email verification required</p>
            <p className="mt-0.5">
              Please click the verification link sent to <span className="font-medium">{userProfile.email}</span> before
              depositing funds.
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

      {failedMessage && (
        <div className="border border-red-200 bg-red-50 rounded-xl p-6 space-y-3">
          <div className="flex items-center gap-2 text-red-800 font-semibold">
            <XCircle className="w-5 h-5" />
            <span>Deposit Verification Failed</span>
          </div>
          <p className="text-sm text-red-800">{failedMessage}</p>
          <p className="text-xs text-red-700">No funds were credited to your verified deposit balance.</p>
          <button
            type="button"
            onClick={resetForm}
            className="px-4 py-2 text-sm font-medium text-red-900 bg-white border border-red-300 rounded-lg hover:bg-red-100 transition-colors"
          >
            Start New Deposit
          </button>
        </div>
      )}

      {settledDeposit && (
        <div className="border border-emerald-200 bg-emerald-50/70 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-lg font-semibold text-slate-950">Deposit Verified Successfully</h2>
                <p className="text-sm text-slate-700 mt-0.5">
                  <span className="font-mono font-semibold tabular-nums">{formatKes(settledDeposit.amountKes)}</span>{' '}
                  via {methodLabel(settledDeposit.method)} has been verified by the server and logged permanently.
                </p>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-emerald-200/80 text-sm">
            <div>
              <p className="text-xs text-slate-600">Transaction ID</p>
              <p className="font-mono text-xs text-slate-950 tabular-nums mt-0.5">{settledDeposit.txId}</p>
            </div>
            <div>
              <p className="text-xs text-slate-600">Gateway Receipt</p>
              <p className="font-mono text-xs text-slate-950 tabular-nums mt-0.5">
                {settledDeposit.gatewayReceiptNumber}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-600">Verification Mode</p>
              <p className="text-xs text-slate-900 mt-0.5">
                {settledDeposit.verificationMode === 'live' ? 'Live Provider' : 'Signed Sandbox'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onViewReceipt(settledDeposit)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
            >
              <FileText className="w-4 h-4" />
              View Digital Receipt
            </button>
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
            >
              Make Another Deposit
            </button>
          </div>
        </div>
      )}

      {pendingTx && (
        <div className="border border-amber-300 bg-white rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Clock className="w-6 h-6 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-lg font-semibold text-slate-950">Pending Server Verification</h2>
                <p className="text-sm text-slate-600 mt-0.5">
                  This transaction is recorded as <strong>Pending</strong> and will never be marked successful until
                  server-side payment verification completes.
                </p>
              </div>
            </div>
            <span className="font-mono text-lg font-semibold text-slate-950 tabular-nums whitespace-nowrap">
              {formatKes(pendingTx.record.amountKes)}
            </span>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-4 border-y border-slate-200 text-sm">
            <div>
              <dt className="text-xs text-slate-500">Transaction ID</dt>
              <dd className="font-mono text-xs text-slate-900 tabular-nums mt-0.5">{pendingTx.record.txId}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Gateway Reference</dt>
              <dd className="font-mono text-xs text-slate-900 break-all mt-0.5">
                {pendingTx.record.gatewayReference}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Payment Channel</dt>
              <dd className="text-xs text-slate-900 mt-0.5">
                {methodLabel(pendingTx.record.method)} · {pendingTx.record.accountRefMasked}
              </dd>
            </div>
          </dl>

          {pendingTx.record.verificationMode === 'sandbox_signed' ? (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
              <p className="text-xs font-semibold text-slate-800">
                Sandbox Verification Mode (Live Gateway Credentials Not Configured Yet)
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                Complete the server-side HMAC verification check below to test both successful receipt issuance and
                failed transaction handling. When live Daraja M-Pesa or Paystack credentials are configured in backend
                Secrets, this step queries the live payment provider automatically.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => handleServerVerify('verified')}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {verifying ? 'Verifying...' : 'Verify & Issue Receipt'}
                </button>
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => handleServerVerify('failed')}
                  className="px-4 py-2 text-sm font-medium text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 disabled:opacity-60 transition-colors"
                >
                  Simulate Failed Payment
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={verifying}
                onClick={() => handleServerVerify()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${verifying ? 'animate-spin' : ''}`} />
                {verifying ? 'Checking Provider...' : 'Check Verification Status'}
              </button>
              {pendingTx.authorizationUrl && (
                <a
                  href={pendingTx.authorizationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm font-medium text-blue-700 underline underline-offset-2"
                >
                  Open Payment Checkout
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {!pendingTx && (
        <form onSubmit={handleInitiate} className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div>
            <p className="text-sm font-semibold text-slate-900 mb-3">1. Choose Payment Method</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  { id: 'mpesa', label: 'M-Pesa STK Push', sub: 'Instant Kenyan mobile', icon: Smartphone },
                  { id: 'card', label: 'Debit / Credit Card', sub: 'Visa & Mastercard', icon: CreditCard },
                  { id: 'bank', label: 'Bank Transfer', sub: 'PesaLink / EFT reference', icon: Landmark },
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
                      setAccountRef('');
                      setError('');
                    }}
                    className={`p-4 rounded-xl border text-left transition-colors ${
                      active
                        ? 'border-blue-700 bg-blue-50/70'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <Icon className={`w-5 h-5 mb-2.5 ${active ? 'text-blue-700' : 'text-slate-500'}`} />
                    <p className="text-sm font-semibold text-slate-950">{item.label}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{item.sub}</p>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-slate-500 mt-2.5">
              Channel status:{' '}
              {methodLive
                ? 'Connected to live payment gateway credentials.'
                : 'Running in signed sandbox verification mode (configure live keys in backend Secrets for live charges).'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div>
              <label htmlFor="deposit-amount" className="block text-sm font-semibold text-slate-900 mb-2">
                2. Deposit Amount (KES)
              </label>
              <input
                id="deposit-amount"
                type="number"
                min={10}
                max={5000000}
                step="0.01"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 text-base font-mono tabular-nums border border-slate-300 rounded-lg bg-white text-slate-950 focus:border-blue-700 focus:outline-none"
              />
              <div className="flex flex-wrap gap-2 mt-2.5">
                {PRESET_AMOUNTS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setAmountInput(String(amt))}
                    className={`px-2.5 py-1 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                      Number(amountInput) === amt
                        ? 'border-blue-700 bg-blue-50 text-blue-800 font-medium'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {amt.toLocaleString('en-KE')}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="deposit-ref" className="block text-sm font-semibold text-slate-900 mb-2">
                {method === 'mpesa'
                  ? '3. M-Pesa Phone Number'
                  : method === 'card'
                    ? '3. Card Last 4 Digits / Billing Ref'
                    : '3. Sender Account / Reference'}
              </label>
              <input
                id="deposit-ref"
                type="text"
                value={accountRef}
                onChange={(e) => setAccountRef(e.target.value)}
                placeholder={
                  method === 'mpesa'
                    ? '0712 345 678'
                    : method === 'card'
                      ? '4242'
                      : 'KCB-123456'
                }
                required
                className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg bg-white text-slate-950 focus:border-blue-700 focus:outline-none"
              />
              <p className="text-xs text-slate-500 mt-2">
                Stored masked in transaction receipts to protect your privacy.
              </p>
            </div>
          </div>

          {method === 'bank' && capabilities?.bankDetails && (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <p className="text-slate-500">Settlement Bank</p>
                <p className="font-medium text-slate-900 mt-0.5">{capabilities.bankDetails.bankName}</p>
              </div>
              <div>
                <p className="text-slate-500">Account Name</p>
                <p className="font-medium text-slate-900 mt-0.5">{capabilities.bankDetails.accountName}</p>
              </div>
              <div>
                <p className="text-slate-500">Account Number</p>
                <p className="font-mono text-slate-900 mt-0.5">{capabilities.bankDetails.accountNumber}</p>
              </div>
              <div>
                <p className="text-slate-500">M-Pesa Paybill</p>
                <p className="font-mono text-slate-900 mt-0.5">{capabilities.bankDetails.paybill}</p>
              </div>
            </div>
          )}

          <div>
            <label htmlFor="deposit-note" className="block text-sm font-medium text-slate-700 mb-1.5">
              Description or Purpose (Optional)
            </label>
            <input
              id="deposit-note"
              type="text"
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Monthly reserve deposit"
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
              I confirm that I am authorizing a deposit of{' '}
              <strong className="font-mono tabular-nums">{validAmount ? formatKes(amountNum) : 'KES 0.00'}</strong> and
              acknowledge that withdrawals are capped at <strong>$1,000 USD per rolling 7-day week</strong> subject to
              administrator review.
            </span>
          </label>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
            <p className="text-xs text-slate-500 font-mono truncate">
              Duplicate guard: {idempotencyKey.slice(0, 18)}
            </p>
            <button
              type="submit"
              disabled={busy || !emailVerified || isSuspended}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <span>{busy ? 'Initiating Deposit...' : `Initiate ${validAmount ? formatKes(amountNum) : 'Deposit'}`}</span>
              {!busy && <ArrowRight className="w-4 h-4" />}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
