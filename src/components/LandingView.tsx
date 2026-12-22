import { ArrowRight, ShieldCheck, Lock, FileText, Smartphone } from 'lucide-react';
import type { AppView } from '../types';

interface LandingViewProps {
  isAuthenticated: boolean;
  onOpenAuth: (mode: 'signin' | 'signup') => void;
  onNavigate: (view: AppView) => void;
}

export function LandingView({ isAuthenticated, onOpenAuth, onNavigate }: LandingViewProps) {
  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* Top Bar Contract: Brand wordmark — 4 concise links — 1 primary action */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="text-lg font-display font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
          >
            Deposit Hub
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a href="#overview" className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0">
              Overview
            </a>
            <a href="#how-it-works" className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#security" className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0">
              Security
            </a>
            <a href="#policies" className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0">
              Policies
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => (isAuthenticated ? onNavigate('dashboard') : onOpenAuth('signin'))}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              {isAuthenticated ? 'Open Dashboard' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Dominant Hero Split */}
        <section id="overview" className="bg-slate-950 text-white border-b border-slate-800">
          <div className="max-w-7xl mx-auto px-6 py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <p className="text-sm font-medium text-blue-300">
                Verified deposits &amp; capped withdrawals · Kenya
              </p>
              <h1
                className="font-display font-bold tracking-tight text-white leading-[1.08]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
              >
                Verified deposits with transparent records and full accountability.
              </h1>
              <p className="text-base text-slate-300 leading-relaxed max-w-xl">
                Deposit Hub lets registered members fund their accounts through M-Pesa, debit or credit cards, and bank
                transfers with server-side verification and signed digital receipts. Withdrawals are capped at $1,000
                USD per rolling 7-day week and reviewed before payout.
              </p>

              <div className="pt-2 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => (isAuthenticated ? onNavigate('deposit') : onOpenAuth('signup'))}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>{isAuthenticated ? 'Make a Deposit' : 'Create Deposit Account'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href="#policies"
                  className="text-sm font-medium text-slate-200 hover:text-white underline underline-offset-4 whitespace-nowrap shrink-0"
                >
                  Read Deposit-Only Terms
                </a>
              </div>
            </div>

            <div className="lg:col-span-6 flex">
              <div className="relative w-full min-h-[300px] lg:min-h-[420px] rounded-xl overflow-hidden border border-slate-800 bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900">
                <img
                  src="/src/assets/images/hero_deposit_hub_1797885958377.jpg"
                  alt="Modern cobalt-glass financial towers representing Deposit Hub in Nairobi"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent" />
                <div className="absolute bottom-5 left-5 right-5 text-white">
                  <p className="text-sm font-semibold">Strict Deposit-Only Safeguard</p>
                  <p className="text-xs text-slate-200 mt-0.5">
                    Every incoming payment is verified server-side before issuing a receipt.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Full-Width 4-Column Trust Strip */}
        <section className="bg-slate-50 border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-6 py-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <p className="text-sm font-semibold text-slate-950">Capped Withdrawals</p>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                Withdrawals up to $1,000 USD per rolling 7-day week with administrator review.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-950">Verified Payment Rails</p>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                M-Pesa Daraja STK Push, card checkout, and bank settlement confirmation.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-950">Two-Factor Security</p>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                Authenticator-based 2FA with encrypted secrets and automatic idle sign-out.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-950">Immutable Audit Ledger</p>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                Permanent receipts, unique transaction IDs, and documented refund review.
              </p>
            </div>
          </div>
        </section>

        {/* How It Works Section */}
        <section id="how-it-works" className="max-w-7xl mx-auto px-6 py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-8">
              <div>
                <h2 className="font-display text-3xl font-bold tracking-tight text-slate-950" style={{ textWrap: 'balance' }}>
                  How deposits are initiated, verified, and receipted
                </h2>
                <p className="text-base text-slate-600 mt-3 leading-relaxed">
                  No transaction is marked successful based on browser confirmation alone. Every deposit moves through
                  a verified server checklist.
                </p>
              </div>

              <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                {[
                  {
                    num: '01',
                    title: 'Verify Your Identity',
                    desc: 'Register with email verification or Google Sign-In, then enable authenticator two-factor protection.',
                  },
                  {
                    num: '02',
                    title: 'Confirm Deposit-Only Terms',
                    desc: 'Review and explicitly acknowledge that deposited funds cannot be withdrawn before submitting a payment.',
                  },
                  {
                    num: '03',
                    title: 'Pay via M-Pesa, Card, or Bank',
                    desc: 'Each request creates a unique transaction ID and idempotency key to prevent duplicate charges.',
                  },
                  {
                    num: '04',
                    title: 'Receive a Signed Receipt',
                    desc: 'Once confirmed server-side, a printable digital receipt with an HMAC-SHA256 verification signature is issued.',
                  },
                ].map((step) => (
                  <div key={step.num} className="py-5 flex gap-5">
                    <span className="font-mono text-sm font-medium text-blue-700 tabular-nums shrink-0 pt-0.5">
                      {step.num}.
                    </span>
                    <div>
                      <h3 className="text-base font-semibold text-slate-950">{step.title}</h3>
                      <p className="text-sm text-slate-600 mt-1 leading-relaxed">{step.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="aspect-[4/3] rounded-xl overflow-hidden border border-slate-200 bg-gradient-to-br from-slate-100 to-blue-50">
                <img
                  src="/src/assets/images/mobile_deposit_visual_1797885958274.jpg"
                  alt="Smartphone on a marble and slate desk for mobile M-Pesa deposits"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="mt-4 flex items-center gap-3 text-sm text-slate-600">
                <Smartphone className="w-4 h-4 text-blue-700 shrink-0" />
                <span>Supports Kenyan M-Pesa numbers (07xx / 01xx), Visa/Mastercard, and bank references.</span>
              </div>
            </div>
          </div>
        </section>

        {/* Security & Compliance Section */}
        <section id="security" className="bg-slate-950 text-white py-20 border-y border-slate-800">
          <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-5">
              <div className="aspect-[4/3] rounded-xl overflow-hidden border border-slate-800 bg-gradient-to-br from-slate-900 to-blue-950">
                <img
                  src="/src/assets/images/security_vault_visual_1797885957812.jpg"
                  alt="Architectural navy steel and frosted glass atrium representing Deposit Hub security"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>

            <div className="lg:col-span-7 space-y-6">
              <h2 className="font-display text-3xl font-bold tracking-tight" style={{ textWrap: 'balance' }}>
                Built for payment integrity, privacy, and oversight
              </h2>
              <p className="text-base text-slate-300 leading-relaxed max-w-2xl">
                Gateway credentials remain strictly inside server-side environment vaults and never reach browser code.
                Webhook confirmations require cryptographic signature validation and replay protection.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2">
                <div className="border-t border-slate-800 pt-4">
                  <div className="flex items-center gap-2 text-blue-300 text-sm font-semibold mb-1.5">
                    <Lock className="w-4 h-4" />
                    <span>API & Key Isolation</span>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Rate limiting, CSRF tokens, brute-force lockouts, and zero secret exposure in frontend bundles.
                  </p>
                </div>
                <div className="border-t border-slate-800 pt-4">
                  <div className="flex items-center gap-2 text-blue-300 text-sm font-semibold mb-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Role-Based Admin Control</span>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Administrators must pass two-factor authentication before accessing user records, financial reports, or logs.
                  </p>
                </div>
                <div className="border-t border-slate-800 pt-4">
                  <div className="flex items-center gap-2 text-blue-300 text-sm font-semibold mb-1.5">
                    <FileText className="w-4 h-4" />
                    <span>Kenyan Regulatory Alignment</span>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Designed to support compliance with the Kenya Data Protection Act, 2019 and CBK payment recordkeeping standards.
                  </p>
                </div>
                <div className="border-t border-slate-800 pt-4">
                  <div className="flex items-center gap-2 text-blue-300 text-sm font-semibold mb-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Encrypted Sensitive Data</span>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    TOTP authenticator secrets are encrypted with AES-256-GCM at rest and recovery codes are stored as SHA-256 hashes.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Transparent Policies & Support Preview */}
        <section id="policies" className="max-w-7xl mx-auto px-6 py-20">
          <div className="max-w-2xl mb-10">
            <h2 className="font-display text-3xl font-bold tracking-tight text-slate-950" style={{ textWrap: 'balance' }}>
              Clear terms before you deposit
            </h2>
            <p className="text-base text-slate-600 mt-3 leading-relaxed">
              We disclose our deposit-only model, refund handling, and customer support channels upfront so there are no surprises.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="border border-slate-200 rounded-xl p-6 bg-white">
              <h3 className="text-lg font-semibold text-slate-950 mb-2">Weekly Withdrawal Limit</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Registered users can request withdrawals up to $1,000 USD per rolling 7-day week to M-Pesa or bank
                accounts. Every payout is reviewed against your verified balance before release.
              </p>
            </div>
            <div className="border border-slate-200 rounded-xl p-6 bg-white">
              <h3 className="text-lg font-semibold text-slate-950 mb-2">Refund Review Procedure</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                If you make a duplicate, erroneous, or unauthorized deposit, submit a formal refund request linked to
                your transaction ID within 14 days for compliance review and reversal.
              </p>
            </div>
            <div className="border border-slate-200 rounded-xl p-6 bg-white">
              <h3 className="text-lg font-semibold text-slate-950 mb-2">Dedicated Support</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Registered users can submit tracked support tickets directly inside the dashboard. Security alerts and
                refund inquiries are reviewed Monday to Friday, 08:00–17:00 EAT.
              </p>
            </div>
          </div>

          <div className="mt-10 pt-8 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <p className="text-sm text-slate-600">
              Ready to review full terms or start funding your account?
            </p>
            <button
              type="button"
              onClick={() => (isAuthenticated ? onNavigate('policies') : onOpenAuth('signup'))}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
            >
              {isAuthenticated ? 'View Full Policies' : 'Open an Account'}
            </button>
          </div>
        </section>
      </main>

      <footer className="bg-slate-950 text-slate-400 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-6 py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 text-sm">
          <div>
            <p className="font-display font-semibold text-white">Deposit Hub</p>
            <p className="text-xs text-slate-400 mt-1">
              Deposit platform · Nairobi, Kenya · Max $1,000 USD/week withdrawals
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs">
            <a href="#overview" className="hover:text-white transition-colors">Overview</a>
            <a href="#how-it-works" className="hover:text-white transition-colors">How It Works</a>
            <a href="#security" className="hover:text-white transition-colors">Security</a>
            <a href="#policies" className="hover:text-white transition-colors">Policies</a>
          </div>
          <p className="text-xs text-slate-500">© {new Date().getFullYear()} Deposit Hub</p>
        </div>
      </footer>
    </div>
  );
}
