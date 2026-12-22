import { auth } from './firebase';
import type { DepositMethod, PaymentCapabilities, WithdrawalMethod } from '../types';

let cachedCsrfToken: string | null = null;
let csrfFetchedAt = 0;

async function getCsrfToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedCsrfToken && Date.now() - csrfFetchedAt < 45 * 60_000) {
    return cachedCsrfToken;
  }
  const resp = await fetch('/api/security/csrf', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    credentials: 'same-origin',
  });
  if (!resp.ok) {
    throw new Error('Unable to establish a secure request token. Please refresh the page.');
  }
  const data = (await resp.json()) as { csrfToken: string };
  cachedCsrfToken = data.csrfToken;
  csrfFetchedAt = Date.now();
  return cachedCsrfToken;
}

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

async function apiPost<T>(path: string, body: unknown, requireUserAuth = true): Promise<T> {
  const csrf = await getCsrfToken();
  const authHeader = requireUserAuth ? await getBearerHeader() : {};
  const resp = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-CSRF-Token': csrf,
      ...authHeader,
    },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });

  if (resp.status === 403) {
    const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
    if (errBody.error && errBody.error.toLowerCase().includes('security token')) {
      const freshCsrf = await getCsrfToken(true);
      const retry = await fetch(path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-CSRF-Token': freshCsrf,
          ...authHeader,
        },
        body: JSON.stringify(body),
        credentials: 'same-origin',
      });
      const retryData = (await retry.json().catch(() => ({}))) as T & { error?: string };
      if (!retry.ok) throw new Error(retryData.error || 'Request could not be completed.');
      return retryData;
    }
    throw new Error(errBody.error || 'Access denied.');
  }

  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || 'Request could not be completed.');
  }
  return data;
}

export async function fetchPaymentCapabilities(): Promise<PaymentCapabilities> {
  const resp = await fetch('/api/payments/capabilities', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    throw new Error('Unable to load payment capabilities.');
  }
  return (await resp.json()) as PaymentCapabilities;
}

export async function checkLoginLockout(email: string): Promise<{
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
}> {
  const resp = await fetch(`/api/auth/lockout-status?email=${encodeURIComponent(email.trim().toLowerCase())}`);
  if (!resp.ok) return { locked: false, remainingAttempts: 5, retryAfterSeconds: 0 };
  return resp.json();
}

export async function recordLoginAttempt(email: string, success: boolean): Promise<{
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
  alertAdmin: boolean;
}> {
  return apiPost('/api/auth/login-attempt', { email, success }, false);
}

export async function setupTwoFactor(): Promise<{
  otpauthUri: string;
  manualKey: string;
  encryptedSecret: string;
  recoveryCodes: string[];
  recoveryCodeHashes: string[];
}> {
  return apiPost('/api/2fa/setup', {}, true);
}

export async function verifyTwoFactorCode(params: {
  encryptedSecret: string;
  code: string;
  recoveryCodeHashes?: string[];
  purpose: 'setup' | 'session' | 'admin';
}): Promise<{
  verified: boolean;
  proofToken: string;
  expiresAt: string;
  usedRecoveryCode: boolean;
  remainingRecoveryHashes: string[];
}> {
  return apiPost('/api/2fa/verify', params, true);
}

export async function checkTwoFactorProof(token: string): Promise<boolean> {
  try {
    const res = await apiPost<{ valid: boolean }>('/api/2fa/check-proof', { token }, true);
    return res.valid;
  } catch {
    return false;
  }
}

export async function initiateDepositOnServer(params: {
  amountKes: number;
  method: DepositMethod;
  accountRef: string;
  idempotencyKey: string;
  policyAcknowledged: true;
  description?: string;
}): Promise<{
  txId: string;
  idempotencyKey: string;
  amountKes: number;
  currency: 'KES';
  method: DepositMethod;
  accountRefMasked: string;
  gatewayReference: string;
  verificationMode: 'live' | 'sandbox_signed';
  authorizationUrl?: string;
  pendingToken: string;
  status: 'pending';
  createdAt: string;
}> {
  return apiPost('/api/payments/initiate', params, true);
}

export async function verifyDepositOnServer(params: {
  txId: string;
  gatewayReference: string;
  pendingToken?: string;
  sandboxOutcome?: 'verified' | 'failed';
}): Promise<{
  txId: string;
  status: 'pending' | 'verified' | 'failed';
  verificationMode?: 'live' | 'sandbox_signed';
  gatewayReceiptNumber?: string;
  serverSignature?: string;
  verifiedAt?: string;
  failureReason?: string;
  message?: string;
}> {
  return apiPost('/api/payments/verify', params, true);
}

export async function initiateWithdrawalOnServer(params: {
  amountUsd: number;
  method: WithdrawalMethod;
  destination: string;
  idempotencyKey: string;
  policyAcknowledged: true;
  note?: string;
  reportedWeeklyUsedUsd: number;
  reportedAvailableKes: number;
}): Promise<{
  wdId: string;
  idempotencyKey: string;
  amountUsd: number;
  amountKes: number;
  exchangeRate: number;
  method: WithdrawalMethod;
  destinationMasked: string;
  status: 'pending';
  serverSignature: string;
  policyAcknowledged: true;
  note?: string;
  createdAt: string;
}> {
  return apiPost('/api/withdrawals/initiate', params, true);
}
