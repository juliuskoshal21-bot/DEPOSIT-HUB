import type { AppView } from '../types';

interface PoliciesViewProps {
  onNavigate: (view: AppView) => void;
}

export function PoliciesView({ onNavigate }: PoliciesViewProps) {
  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
          Policies, Terms & Compliance
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Transparent documentation of Deposit Hub’s deposit-only policy, refund review rules, and Kenyan regulatory safeguards.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        <section className="p-6 sm:p-8 space-y-3">
          <h2 className="text-lg font-semibold text-slate-950">01. Deposit & Capped Withdrawal Policy</h2>
          <p className="text-sm text-slate-700 leading-relaxed">
            Deposit Hub accepts verified incoming deposits via M-Pesa, card, and bank transfer and permits regulated
            withdrawals up to a maximum of <strong>$1,000.00 USD per rolling 7-day week</strong> (converted at the
            platform’s published USD/KES rate).
          </p>
          <p className="text-sm text-slate-700 leading-relaxed">
            Every withdrawal request is checked against your available verified balance, counted toward your rolling
            7-day limit immediately upon submission, and reviewed by an authorized administrator before payout.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('withdraw')}
            className="mt-2 inline-flex text-sm font-medium text-blue-700 hover:underline"
          >
            Open Withdrawals
          </button>
        </section>

        <section className="p-6 sm:p-8 space-y-3">
          <h2 className="text-lg font-semibold text-slate-950">02. Refund Review Procedure</h2>
          <p className="text-sm text-slate-700 leading-relaxed">
            Although standard withdrawals are not offered, Deposit Hub maintains a formal compliance refund procedure
            solely for eligible exceptions:
          </p>
          <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1.5 leading-relaxed">
            <li>Duplicate payments caused by network interruptions or double submissions.</li>
            <li>Erroneous amounts entered in clear mistake (submitted within 14 calendar days).</li>
            <li>Unauthorized or fraudulent payment charges reported promptly with proof of ownership.</li>
            <li>Verified settlement disputes where the gateway receipt does not match ledger records.</li>
          </ul>
          <p className="text-sm text-slate-700 leading-relaxed pt-1">
            Approved refunds are reviewed by an authorized administrator requiring two-factor authentication, logged in
            the immutable audit trail, and reversed back to the originating payment instrument only.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('refunds')}
            className="mt-2 inline-flex text-sm font-medium text-blue-700 hover:underline"
          >
            Open Refund Requests
          </button>
        </section>

        <section className="p-6 sm:p-8 space-y-3">
          <h2 className="text-lg font-semibold text-slate-950">03. Customer Support Standards</h2>
          <p className="text-sm text-slate-700 leading-relaxed">
            Registered members can submit tracked support inquiries directly inside the dashboard for deposit
            verification questions, refund follow-ups, account security concerns, or compliance disclosures. Support
            operating hours are Monday to Friday, 08:00–17:00 East Africa Time (EAT), with urgent security reports
            prioritized.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('support')}
            className="mt-2 inline-flex text-sm font-medium text-blue-700 hover:underline"
          >
            Contact Customer Support
          </button>
        </section>

        <section className="p-6 sm:p-8 space-y-3">
          <h2 className="text-lg font-semibold text-slate-950">04. Data Protection & Regulatory Compliance</h2>
          <p className="text-sm text-slate-700 leading-relaxed">
            Deposit Hub applies data-minimization principles aligned with the{' '}
            <strong>Kenya Data Protection Act, 2019</strong> and payment recordkeeping practices aligned with{' '}
            <strong>Central Bank of Kenya (CBK)</strong> guidelines for authorized Payment Service Providers:
          </p>
          <ul className="list-disc pl-5 text-sm text-slate-700 space-y-1.5 leading-relaxed">
            <li>Phone numbers and card references are stored masked on receipts and ledgers.</li>
            <li>All payment gateway secret keys stay isolated in server-side environment variables.</li>
            <li>TOTP two-factor secrets are encrypted with AES-256-GCM; recovery codes are hashed with SHA-256.</li>
            <li>All deposit verification callbacks require HMAC signature validation and replay protection.</li>
            <li>Financial records and administrative audit trails are append-only and cannot be deleted by users.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
