import { useEffect, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  ShieldCheck,
  Mail,
  KeyRound,
  Clock,
  CheckCircle2,
  AlertCircle,
  Copy,
  RefreshCw,
} from 'lucide-react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { setupTwoFactor, verifyTwoFactorCode } from '../lib/api';
import { getTotpSecurity, saveTotpSecurity, writeAuditLog } from '../lib/firestoreService';
import type { TotpSecurityRecord, UserProfile } from '../types';

interface SecurityViewProps {
  userProfile: UserProfile;
  emailVerified: boolean;
  idleSecondsRemaining: number;
  onResendVerification: () => Promise<void>;
  onRefreshProfile: () => Promise<void>;
  onProofIssued: (token: string) => void;
}

export function SecurityView({
  userProfile,
  emailVerified,
  idleSecondsRemaining,
  onResendVerification,
  onRefreshProfile,
  onProofIssued,
}: SecurityViewProps) {
  const [totpRecord, setTotpRecord] = useState<TotpSecurityRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [setupData, setSetupData] = useState<{
    qrDataUrl: string;
    manualKey: string;
    encryptedSecret: string;
    recoveryCodes: string[];
    recoveryCodeHashes: string[];
  } | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const rec = await getTotpSecurity(userProfile.uid);
        if (active) setTotpRecord(rec);
      } catch {
        // Handled silently if fresh account
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [userProfile.uid]);

  async function handleStart2faSetup() {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const data = await setupTwoFactor();
      const qrDataUrl = await QRCode.toDataURL(data.otpauthUri, {
        width: 200,
        margin: 1,
        color: { dark: '#0d1a33', light: '#ffffff' },
      });
      setSetupData({
        qrDataUrl,
        manualKey: data.manualKey,
        encryptedSecret: data.encryptedSecret,
        recoveryCodes: data.recoveryCodes,
        recoveryCodeHashes: data.recoveryCodeHashes,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize 2FA setup.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm2fa(e: FormEvent) {
    e.preventDefault();
    if (!setupData) return;
    setError('');
    setBusy(true);
    try {
      const res = await verifyTwoFactorCode({
        encryptedSecret: setupData.encryptedSecret,
        code: verifyCode.trim(),
        recoveryCodeHashes: setupData.recoveryCodeHashes,
        purpose: 'setup',
      });
      const newRec: TotpSecurityRecord = {
        uid: userProfile.uid,
        enabled: true,
        encryptedSecret: setupData.encryptedSecret,
        recoveryCodeHashes: res.remainingRecoveryHashes,
        updatedAt: new Date().toISOString(),
      };
      await saveTotpSecurity(newRec);
      await writeAuditLog({
        actorUid: userProfile.uid,
        actorEmail: userProfile.email,
        actorRole: userProfile.role,
        action: '2fa_enabled',
        severity: 'info',
        targetType: 'user',
        targetId: userProfile.uid,
        summary: 'Enabled TOTP two-factor authentication',
      });
      onProofIssued(res.proofToken);
      setTotpRecord(newRec);
      setSetupData(null);
      setVerifyCode('');
      setNotice('Two-factor authentication is now enabled and protecting your account.');
      await onRefreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification code failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable2fa() {
    if (userProfile.role === 'admin') {
      setError('Two-factor authentication is mandatory for administrator accounts and cannot be disabled.');
      return;
    }
    if (!totpRecord) return;
    setError('');
    setBusy(true);
    try {
      const updated: TotpSecurityRecord = {
        ...totpRecord,
        enabled: false,
        updatedAt: new Date().toISOString(),
      };
      await saveTotpSecurity(updated);
      await writeAuditLog({
        actorUid: userProfile.uid,
        actorEmail: userProfile.email,
        actorRole: userProfile.role,
        action: '2fa_disabled',
        severity: 'warning',
        targetType: 'user',
        targetId: userProfile.uid,
        summary: 'Disabled TOTP two-factor authentication',
      });
      setTotpRecord(updated);
      setNotice('Two-factor authentication has been disabled.');
      await onRefreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update 2FA settings.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordReset() {
    setError('');
    setNotice('');
    try {
      await sendPasswordResetEmail(auth, userProfile.email);
      setNotice(`Password reset link sent to ${userProfile.email}.`);
    } catch {
      setError('Unable to send password reset email right now.');
    }
  }

  const idleMins = Math.floor(idleSecondsRemaining / 60);
  const idleSecs = idleSecondsRemaining % 60;

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Account Security</h1>
        <p className="text-sm text-slate-600 mt-1">
          Manage email verification, two-factor authentication (2FA), password recovery, and session timeout.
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

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Email Verification */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-slate-950 font-semibold">
              <Mail className="w-4 h-4 text-blue-700" />
              <span>Email Verification</span>
            </div>
            <span
              className={`text-xs font-medium ${emailVerified ? 'text-emerald-700' : 'text-amber-700'}`}
            >
              {emailVerified ? 'Verified' : 'Unverified'}
            </span>
          </div>
          <p className="text-sm text-slate-600">
            Account email: <span className="font-medium text-slate-900">{userProfile.email}</span>
          </p>
          {!emailVerified && (
            <button
              type="button"
              onClick={async () => {
                await onResendVerification();
                setNotice('Verification email sent. Check your inbox and reload once verified.');
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
            >
              Resend Verification Email
            </button>
          )}
        </div>

        {/* Session Inactivity Timer */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-slate-950 font-semibold">
              <Clock className="w-4 h-4 text-blue-700" />
              <span>Session Timeout</span>
            </div>
            <span className="font-mono text-xs text-slate-700 tabular-nums">
              {String(idleMins).padStart(2, '0')}:{String(idleSecs).padStart(2, '0')}
            </span>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            For account protection, you are automatically signed out after 15 minutes of inactivity. Moving the mouse
            or pressing a key resets the timer.
          </p>
        </div>
      </div>

      {/* Two-Factor Authentication */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-blue-700" />
              <h2 className="text-lg font-semibold text-slate-950">Two-Factor Authentication (TOTP)</h2>
            </div>
            <p className="text-sm text-slate-600">
              Protect your account with Google Authenticator, Authy, or 1Password. Secrets are encrypted at rest with
              AES-256-GCM.
            </p>
          </div>
          <span
            className={`text-sm font-semibold whitespace-nowrap ${
              totpRecord?.enabled ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            {loading ? 'Checking...' : totpRecord?.enabled ? 'Enabled' : 'Disabled'}
          </span>
        </div>

        {!loading && !setupData && !totpRecord?.enabled && (
          <button
            type="button"
            disabled={busy}
            onClick={handleStart2faSetup}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
          >
            <KeyRound className="w-4 h-4" />
            {busy ? 'Generating Secret...' : 'Set Up Two-Factor Authentication'}
          </button>
        )}

        {!loading && !setupData && totpRecord?.enabled && (
          <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-200">
            <p className="text-sm text-slate-600">
              Recovery codes remaining:{' '}
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {totpRecord.recoveryCodeHashes.length}
              </span>
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={handleStart2faSetup}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                Rotate Authenticator
              </button>
              {userProfile.role !== 'admin' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDisable2fa}
                  className="px-4 py-2 text-sm font-medium text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 transition-colors"
                >
                  Disable 2FA
                </button>
              )}
            </div>
          </div>
        )}

        {setupData && (
          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-5 flex flex-col items-center sm:items-start gap-3">
              <p className="text-sm font-semibold text-slate-900">1. Scan with Authenticator App</p>
              <div className="p-3 bg-white border border-slate-200 rounded-xl">
                <img
                  src={setupData.qrDataUrl}
                  alt="TOTP two-factor authentication QR code"
                  className="w-44 h-44"
                />
              </div>
              <div className="w-full">
                <p className="text-xs text-slate-500 mb-1">Or enter setup key manually:</p>
                <code className="block px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg break-all text-slate-900">
                  {setupData.manualKey}
                </code>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div>
                <p className="text-sm font-semibold text-slate-900 mb-2">2. Save Your Recovery Codes</p>
                <p className="text-xs text-slate-600 mb-3">
                  Store these one-time codes safely offline. Only SHA-256 hashes are saved in the database.
                </p>
                <div className="grid grid-cols-2 gap-2 p-3.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs text-slate-900 tabular-nums">
                  {setupData.recoveryCodes.map((code) => (
                    <span key={code}>{code}</span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(setupData.recoveryCodes.join('\n')).catch(() => {});
                    setCopiedRecovery(true);
                    setTimeout(() => setCopiedRecovery(false), 2500);
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedRecovery ? 'Copied to clipboard' : 'Copy recovery codes'}
                </button>
              </div>

              <form onSubmit={handleConfirm2fa} className="space-y-3 pt-2 border-t border-slate-100">
                <label htmlFor="totp-confirm" className="block text-sm font-semibold text-slate-900">
                  3. Enter 6-Digit Code to Activate
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    id="totp-confirm"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456"
                    required
                    className="w-40 px-3.5 py-2.5 text-base font-mono tracking-widest tabular-nums border border-slate-300 rounded-lg bg-white text-slate-950 focus:border-blue-700 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={busy || verifyCode.length !== 6}
                    className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors"
                  >
                    {busy ? 'Verifying...' : 'Enable 2FA'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSetupData(null);
                      setVerifyCode('');
                    }}
                    className="px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-950"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* Password Recovery */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-slate-950">Password Recovery</h3>
          <p className="text-sm text-slate-600 mt-0.5">
            Send a secure password reset link to your registered email address.
          </p>
        </div>
        <button
          type="button"
          onClick={handlePasswordReset}
          className="px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          Send Reset Link
        </button>
      </div>
    </div>
  );
}
