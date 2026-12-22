import { Printer, X, CheckCircle2, Clock, XCircle, ShieldCheck } from 'lucide-react';
import type { DepositRecord } from '../types';
import { formatDateTime, formatKes, methodLabel, statusLabel } from '../lib/format';

interface ReceiptModalProps {
  deposit: DepositRecord | null;
  onClose: () => void;
}

export function ReceiptModal({ deposit, onClose }: ReceiptModalProps) {
  if (!deposit) return null;

  const isVerified = deposit.status === 'verified' || deposit.status === 'refund_requested' || deposit.status === 'refunded';
  const isFailed = deposit.status === 'failed';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-title"
    >
      <div className="bg-white w-full max-w-lg rounded-xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-950 text-white no-print">
          <div>
            <p className="text-xs text-slate-300">Digital Deposit Receipt</p>
            <h2 id="receipt-title" className="text-base font-semibold tracking-tight">
              Deposit Hub
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
            aria-label="Close receipt"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-200">
            <div>
              <p className="text-xs text-slate-500 mb-1">Amount</p>
              <p className="text-3xl font-semibold text-slate-900 tabular-nums font-mono tracking-tight">
                {formatKes(deposit.amountKes)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {methodLabel(deposit.method)} · {deposit.accountRefMasked}
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-sm font-medium">
              {isVerified ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="text-emerald-700">{statusLabel(deposit.status)}</span>
                </>
              ) : isFailed ? (
                <>
                  <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span className="text-red-700">{statusLabel(deposit.status)}</span>
                </>
              ) : (
                <>
                  <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="text-amber-700">{statusLabel(deposit.status)}</span>
                </>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-y-4 gap-x-6 text-sm">
            <div>
              <dt className="text-xs text-slate-500 mb-0.5">Transaction ID</dt>
              <dd className="font-mono text-xs text-slate-900 tabular-nums break-all">{deposit.txId}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 mb-0.5">Gateway Receipt</dt>
              <dd className="font-mono text-xs text-slate-900 tabular-nums">
                {deposit.gatewayReceiptNumber || 'Awaiting verification'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 mb-0.5">Account Holder</dt>
              <dd className="text-slate-900 truncate">{deposit.userName}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 mb-0.5">Email</dt>
              <dd className="text-slate-900 truncate">{deposit.userEmail}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 mb-0.5">Initiated</dt>
              <dd className="text-slate-900 tabular-nums">{formatDateTime(deposit.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 mb-0.5">Verified</dt>
              <dd className="text-slate-900 tabular-nums">
                {deposit.verifiedAt ? formatDateTime(deposit.verifiedAt) : 'Not verified'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 mb-0.5">Gateway Reference</dt>
              <dd className="font-mono text-xs text-slate-700 break-all">{deposit.gatewayReference}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 mb-0.5">Verification Channel</dt>
              <dd className="text-slate-700">
                {deposit.verificationMode === 'live' ? 'Live Gateway Settlement' : 'Signed Sandbox Verification'}
              </dd>
            </div>
          </dl>

          {deposit.description && (
            <div className="pt-4 border-t border-slate-100 text-sm">
              <p className="text-xs text-slate-500 mb-1">Reference Note</p>
              <p className="text-slate-800">{deposit.description}</p>
            </div>
          )}

          {deposit.serverSignature && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs">
              <div className="flex items-center gap-1.5 text-slate-700 font-medium mb-1">
                <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                <span>Server Verification Signature (HMAC-SHA256)</span>
              </div>
              <p className="font-mono text-[11px] text-slate-600 break-all">{deposit.serverSignature}</p>
            </div>
          )}

          <p className="text-xs text-slate-500 leading-relaxed border-t border-slate-100 pt-4">
            Policy Notice: Withdrawals are capped at $1,000 USD per rolling 7-day week and require administrator review.
            If this deposit was duplicate or erroneous, submit a refund review request inside your account within 14 days.
          </p>
        </div>

        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 no-print">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
          >
            <Printer className="w-4 h-4" />
            Print Receipt
          </button>
        </div>
      </div>
    </div>
  );
}
