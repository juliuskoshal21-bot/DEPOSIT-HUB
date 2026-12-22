import { useState, type FormEvent } from 'react';
import { CheckCircle2, AlertCircle, Send } from 'lucide-react';
import type {
  DepositRecord,
  RefundReason,
  RefundRequestRecord,
  SupportTicketRecord,
  TicketCategory,
  UserProfile,
} from '../types';
import { createRefundRequest, createSupportTicket } from '../lib/firestoreService';
import { formatDateTime, formatKes, statusLabel } from '../lib/format';

interface RefundsSupportViewProps {
  mode: 'refunds' | 'support';
  userProfile: UserProfile;
  emailVerified: boolean;
  deposits: DepositRecord[];
  refunds: RefundRequestRecord[];
  tickets: SupportTicketRecord[];
  preselectedDeposit: DepositRecord | null;
  onClearPreselected: () => void;
  onDataUpdated: () => Promise<void>;
}

export function RefundsSupportView({
  mode,
  userProfile,
  emailVerified,
  deposits,
  refunds,
  tickets,
  preselectedDeposit,
  onClearPreselected,
  onDataUpdated,
}: RefundsSupportViewProps) {
  const verifiedDeposits = deposits.filter((d) => d.status === 'verified');
  const [selectedDepositId, setSelectedDepositId] = useState(
    preselectedDeposit?.id || verifiedDeposits[0]?.id || ''
  );
  const [reason, setReason] = useState<RefundReason>('duplicate_payment');
  const [details, setDetails] = useState('');

  const [category, setCategory] = useState<TicketCategory>('deposit_issue');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handleRefundSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!emailVerified) {
      setError('Verify your email before submitting a refund request.');
      return;
    }
    const target = deposits.find((d) => d.id === selectedDepositId);
    if (!target || target.status !== 'verified') {
      setError('Select a verified deposit eligible for refund review.');
      return;
    }
    if (details.trim().length < 10) {
      setError('Provide at least 10 characters explaining why this deposit requires a refund review.');
      return;
    }
    setBusy(true);
    try {
      await createRefundRequest({
        depositId: target.id,
        txId: target.txId,
        userId: userProfile.uid,
        userEmail: userProfile.email,
        amountKes: target.amountKes,
        reason,
        details: details.trim(),
      });
      setDetails('');
      onClearPreselected();
      setNotice('Refund review request submitted. Our compliance team will review and respond.');
      await onDataUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit refund request.');
    } finally {
      setBusy(false);
    }
  }

  async function handleTicketSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (subject.trim().length < 4 || message.trim().length < 10) {
      setError('Enter a brief subject and at least 10 characters describing your inquiry.');
      return;
    }
    setBusy(true);
    try {
      await createSupportTicket({
        userId: userProfile.uid,
        userEmail: userProfile.email,
        category,
        subject: subject.trim(),
        message: message.trim(),
      });
      setSubject('');
      setMessage('');
      setNotice('Support ticket created. Track responses directly below.');
      await onDataUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit support ticket.');
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'refunds') {
    return (
      <div className="space-y-8 max-w-4xl">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Refund Review Requests</h1>
          <p className="text-sm text-slate-600 mt-1">
            Deposit Hub does not offer withdrawals. Submit a formal request here strictly for duplicate, mistaken, or
            disputed payments.
          </p>
        </div>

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

        <form onSubmit={handleRefundSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <h2 className="text-base font-semibold text-slate-950">Submit a Refund Review</h2>
          {verifiedDeposits.length === 0 ? (
            <p className="text-sm text-slate-600">
              You have no verified deposits eligible for a refund review request.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ref-deposit" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Select Verified Deposit
                  </label>
                  <select
                    id="ref-deposit"
                    value={selectedDepositId}
                    onChange={(e) => setSelectedDepositId(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-blue-700 focus:outline-none"
                  >
                    {verifiedDeposits.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.txId} — {formatKes(d.amountKes)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="ref-reason" className="block text-sm font-medium text-slate-700 mb-1.5">
                    Dispute Reason
                  </label>
                  <select
                    id="ref-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value as RefundReason)}
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-blue-700 focus:outline-none"
                  >
                    <option value="duplicate_payment">Duplicate payment</option>
                    <option value="wrong_amount">Erroneous amount</option>
                    <option value="unauthorized_charge">Unauthorized charge</option>
                    <option value="service_dispute">Settlement dispute</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="ref-details" className="block text-sm font-medium text-slate-700 mb-1.5">
                  Supporting Details
                </label>
                <textarea
                  id="ref-details"
                  rows={3}
                  maxLength={1000}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Describe the error, duplicate reference, or relevant details for compliance review."
                  required
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-blue-700 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
              >
                <Send className="w-4 h-4" />
                {busy ? 'Submitting...' : 'Submit Refund Request'}
              </button>
            </>
          )}
        </form>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-950">Your Refund Requests</h2>
          </div>
          {refunds.length === 0 ? (
            <p className="p-6 text-sm text-slate-600">No refund requests submitted yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {refunds.map((r) => (
                <div key={r.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-950">
                      <span className="font-mono">{r.txId}</span> · {formatKes(r.amountKes)}
                    </p>
                    <p className="text-xs text-slate-500">
                      {r.requestId} · {formatDateTime(r.createdAt)} · {r.reason.replace(/_/g, ' ')}
                    </p>
                    <p className="text-sm text-slate-700 pt-1">{r.details}</p>
                    {r.adminNote && (
                      <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5 mt-2">
                        Compliance note: {r.adminNote}
                      </p>
                    )}
                  </div>
                  <span
                    className={`text-xs font-semibold whitespace-nowrap ${
                      r.status === 'approved'
                        ? 'text-emerald-700'
                        : r.status === 'rejected'
                          ? 'text-red-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {statusLabel(r.status)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Customer Support</h1>
        <p className="text-sm text-slate-600 mt-1">
          Submit a tracked support inquiry. Response hours: Monday to Friday, 08:00–17:00 EAT.
        </p>
      </div>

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

      <form onSubmit={handleTicketSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <h2 className="text-base font-semibold text-slate-950">Open a Support Ticket</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="sup-cat" className="block text-sm font-medium text-slate-700 mb-1.5">
              Category
            </label>
            <select
              id="sup-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as TicketCategory)}
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-blue-700 focus:outline-none"
            >
              <option value="deposit_issue">Deposit verification issue</option>
              <option value="refund_inquiry">Refund inquiry</option>
              <option value="account_security">Account security / 2FA</option>
              <option value="compliance_question">Policy or compliance question</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label htmlFor="sup-subject" className="block text-sm font-medium text-slate-700 mb-1.5">
              Subject
            </label>
            <input
              id="sup-subject"
              type="text"
              maxLength={140}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Help verifying M-Pesa deposit"
              required
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-blue-700 focus:outline-none"
            />
          </div>
        </div>
        <div>
          <label htmlFor="sup-msg" className="block text-sm font-medium text-slate-700 mb-1.5">
            Message
          </label>
          <textarea
            id="sup-msg"
            rows={4}
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Include any relevant transaction IDs and details."
            required
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-blue-700 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
        >
          <Send className="w-4 h-4" />
          {busy ? 'Sending...' : 'Submit Ticket'}
        </button>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-950">Your Support Tickets</h2>
        </div>
        {tickets.length === 0 ? (
          <p className="p-6 text-sm text-slate-600">No support tickets opened yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {tickets.map((t) => (
              <div key={t.id} className="p-5 space-y-2">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-slate-950">{t.subject}</p>
                    <p className="text-xs text-slate-500">
                      {t.ticketId} · {formatDateTime(t.createdAt)} · {t.category.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-semibold whitespace-nowrap ${
                      t.status === 'resolved' ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {statusLabel(t.status)}
                  </span>
                </div>
                <p className="text-sm text-slate-700">{t.message}</p>
                {t.adminResponse && (
                  <p className="text-xs text-slate-700 bg-blue-50/70 border border-blue-200 rounded-lg p-3">
                    Support response: {t.adminResponse}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
