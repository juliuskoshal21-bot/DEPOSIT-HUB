import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type Request, type Response, type NextFunction } from 'express';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

// ---------------------------------------------------------------------------
// Configuration & Secret Vault Hygiene (Never logged or returned to client)
// ---------------------------------------------------------------------------
interface FirebasePublicConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseProjectConfig(): FirebasePublicConfig {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (parsed && typeof parsed.projectId === 'string') {
        return {
          projectId: parsed.projectId,
          firestoreDatabaseId: parsed.firestoreDatabaseId,
        };
      }
    }
  } catch {
    // Silent fallback; token verification will require projectId
  }
  return { projectId: process.env.FIREBASE_PROJECT_ID || '' };
}

const firebasePublicConfig = loadFirebaseProjectConfig();
const PAYMENT_ENV = process.env.PAYMENT_ENV === 'production' ? 'production' : 'development';
const PORT = Number(process.env.PORT || 3000);

// Ephemeral CSPRNG fallback strictly for preview environments where Secrets aren't set yet
const SIGNING_SECRET_RAW = process.env.SIGNING_SECRET?.trim() || '';
const SIGNING_KEY = SIGNING_SECRET_RAW
  ? crypto.createHash('sha256').update(SIGNING_SECRET_RAW).digest()
  : crypto.randomBytes(32);

const ENCRYPTION_KEY_RAW = process.env.ENCRYPTION_KEY?.trim() || '';
const ENCRYPTION_KEY = ENCRYPTION_KEY_RAW
  ? crypto.createHash('sha256').update(ENCRYPTION_KEY_RAW).digest()
  : crypto.createHash('sha256').update(Buffer.concat([SIGNING_KEY, Buffer.from(':enc:v1')])).digest();

const MPESA_CONFIGURED = Boolean(
  process.env.MPESA_CONSUMER_KEY?.trim() &&
    process.env.MPESA_CONSUMER_SECRET?.trim() &&
    process.env.MPESA_SHORTCODE?.trim() &&
    process.env.MPESA_PASSKEY?.trim()
);
const PAYSTACK_CONFIGURED = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
const BANK_WEBHOOK_CONFIGURED = Boolean(process.env.BANK_WEBHOOK_SECRET?.trim());

const BANK_DISPLAY_DETAILS = {
  bankName: process.env.BANK_SETTLEMENT_BANK_NAME?.trim() || 'Deposit Hub Settlement Trust (Configured via Vault)',
  accountName: process.env.BANK_SETTLEMENT_ACCOUNT_NAME?.trim() || 'Deposit Hub Kenya Ltd — Client Trust',
  accountNumber: process.env.BANK_SETTLEMENT_ACCOUNT_NUMBER?.trim() || '0100-0000-0000 (Sandbox)',
  paybill: process.env.MPESA_SHORTCODE?.trim() || '400200 (Sandbox)',
};

const PRIMARY_ADMIN_EMAIL = 'juliuskoshal21@gmail.com';
const WEEKLY_WITHDRAWAL_LIMIT_USD = 1000;
const RAW_RATE = Number(process.env.USD_TO_KES_RATE);
const USD_TO_KES_RATE = Number.isFinite(RAW_RATE) && RAW_RATE >= 50 && RAW_RATE <= 500 ? RAW_RATE : 129;
const WEEKLY_WITHDRAWAL_LIMIT_KES = WEEKLY_WITHDRAWAL_LIMIT_USD * USD_TO_KES_RATE;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const withdrawalIdempotencyKeys = new Map<string, string>();
const userWithdrawalWindow = new Map<string, { wdId: string; amountUsd: number; createdAt: number }[]>();

function generateWdId(): string {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `WD-${stamp}-${rand}`;
}

// ---------------------------------------------------------------------------
// Cryptographic Utilities (AES-256-GCM, HMAC-SHA256, RFC 6238 TOTP)
// ---------------------------------------------------------------------------
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpCode(secretBase32: string, stepOffset = 0): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

function verifyTotpCode(secretBase32: string, candidate: string): boolean {
  const clean = candidate.trim();
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = generateTotpCode(secretBase32, offset);
    if (safeEqual(expected, clean)) return true;
  }
  return false;
}

function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSecret(envelope: string): string | null {
  try {
    const parts = envelope.split(':');
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const encrypted = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hmacSign(payload: string, key: Buffer = SIGNING_KEY): string {
  return crypto.createHmac('sha256', key).update(payload).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function maskAccountRef(method: 'mpesa' | 'card' | 'bank', raw: string): string {
  const clean = raw.replace(/\s+/g, '');
  if (method === 'mpesa') {
    if (clean.length <= 6) return '****' + clean.slice(-2);
    return `${clean.slice(0, 4)}****${clean.slice(-3)}`;
  }
  if (method === 'card') {
    const last4 = clean.replace(/\D/g, '').slice(-4) || '0000';
    return `Card •••• ${last4}`;
  }
  return clean.length > 6 ? `${clean.slice(0, 3)}****${clean.slice(-3)}` : `REF-${clean}`;
}

function normalizeKenyaPhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
  return null;
}

function generateTxId(): string {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `DH-${stamp}-${rand}`;
}

function generateReceiptNumber(method: 'mpesa' | 'card' | 'bank'): string {
  const prefix = method === 'mpesa' ? 'UJM' : method === 'card' ? 'CRD' : 'BNK';
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 7);
  return `${prefix}${rand}`;
}

// ---------------------------------------------------------------------------
// Firebase ID Token Verification via Google Public x509 Certs (Zero IAM)
// ---------------------------------------------------------------------------
interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache = { certs: {}, expiresAt: 0 };

async function getGoogleCerts(): Promise<Record<string, string>> {
  if (Date.now() < certCache.expiresAt && Object.keys(certCache.certs).length > 0) {
    return certCache.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to retrieve signing certificates');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const ttlSec = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 3600) : 1800;
  certCache = { certs, expiresAt: Date.now() + ttlSec * 1000 };
  return certs;
}

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedUser | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, signatureB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

    const certs = await getGoogleCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(signatureB64, 'base64url');
    if (!verifier.verify(cert, signature)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);
    const projectId = firebasePublicConfig.projectId;
    if (!projectId) return null;
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
    if (typeof payload.sub !== 'string' || !payload.sub) return null;
    if (typeof payload.email !== 'string' || !payload.email) return null;

    return {
      uid: payload.sub,
      email: payload.email,
      emailVerified: Boolean(payload.email_verified),
      name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : payload.email.split('@')[0],
    };
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  user?: VerifiedUser;
  rawBody?: string;
}

// ---------------------------------------------------------------------------
// In-Memory Security Stores (Rate Limiter, Brute-Force Lockout, Idempotency)
// ---------------------------------------------------------------------------
const rateBuckets = new Map<string, number[]>();
const loginFailures = new Map<string, { count: number; lockedUntil: number; lastAttempt: number }>();
const processedIdempotencyKeys = new Map<string, { txId: string; status: string; createdAt: number }>();
const pendingDeposits = new Map<
  string,
  {
    txId: string;
    idempotencyKey: string;
    userId: string;
    amountKes: number;
    method: 'mpesa' | 'card' | 'bank';
    gatewayReference: string;
    verificationMode: 'live' | 'sandbox_signed';
    createdAt: number;
    status: 'pending' | 'verified' | 'failed';
    gatewayReceiptNumber?: string;
    serverSignature?: string;
    verifiedAt?: string;
  }
>();
const usedWebhookNonces = new Map<string, number>();

// Periodic cleanup of expired in-memory replay/rate caches
setInterval(() => {
  const now = Date.now();
  for (const [k, stamps] of rateBuckets.entries()) {
    const fresh = stamps.filter((t) => now - t < 120_000);
    if (fresh.length === 0) rateBuckets.delete(k);
    else rateBuckets.set(k, fresh);
  }
  for (const [k, v] of usedWebhookNonces.entries()) {
    if (now - v > 10 * 60_000) usedWebhookNonces.delete(k);
  }
  for (const [k, v] of loginFailures.entries()) {
    if (v.lockedUntil < now && now - v.lastAttempt > 60 * 60_000) loginFailures.delete(k);
  }
}, 60_000).unref();

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function createRateLimiter(bucket: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${bucket}:${getClientIp(req)}`;
    const now = Date.now();
    const list = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    }
    list.push(now);
    rateBuckets.set(key, list);
    next();
  };
}

function issueCsrfToken(originHint: string): string {
  const ts = Date.now();
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${ts}.${nonce}.${sha256Hex(originHint).slice(0, 16)}`;
  const sig = hmacSign(`csrf:${payload}`);
  return `${payload}.${sig}`;
}

function verifyCsrfToken(token: string | undefined, originHint: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 4) return false;
  const [tsStr, nonce, originHash, sig] = parts;
  const ts = Number(tsStr);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 2 * 60 * 60 * 1000) return false;
  if (originHash !== sha256Hex(originHint).slice(0, 16)) return false;
  const expected = hmacSign(`csrf:${tsStr}.${nonce}.${originHash}`);
  return safeEqual(expected, sig);
}

function getRequestOriginHint(req: Request): string {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost');
  return host.split(',')[0].trim().toLowerCase();
}

function requireCsrf(req: Request, res: Response, next: NextFunction) {
  const token = req.headers['x-csrf-token'];
  const headerToken = Array.isArray(token) ? token[0] : token;
  if (!verifyCsrfToken(headerToken, getRequestOriginHint(req))) {
    return res.status(403).json({ error: 'Invalid or expired security token. Please refresh and retry.' });
  }
  next();
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const token = authHeader.slice(7).trim();
  const user = await verifyFirebaseIdToken(token);
  if (!user) {
    return res.status(401).json({ error: 'Session token is invalid or expired.' });
  }
  req.user = user;
  next();
}

function requireVerifiedEmail(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user?.emailVerified) {
    return res.status(403).json({ error: 'Email verification is required before performing this action.' });
  }
  next();
}

// Signed 2FA Proof Token (HMAC-SHA256)
function issueTwoFactorProof(uid: string, ttlSeconds: number): { token: string; expiresAt: string } {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(JSON.stringify({ uid, exp, jti: crypto.randomBytes(8).toString('hex') })).toString('base64url');
  const sig = hmacSign(`2fa:${payload}`);
  return { token: `${payload}.${sig}`, expiresAt: new Date(exp * 1000).toISOString() };
}

function verifyTwoFactorProof(token: string | undefined, expectedUid: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!safeEqual(hmacSign(`2fa:${payload}`), sig)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.uid !== expectedUid) return false;
    if (typeof data.exp !== 'number' || data.exp <= Math.floor(Date.now() / 1000)) return false;
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Live Gateway Integrations (Safaricom Daraja M-Pesa & Paystack)
// ---------------------------------------------------------------------------
async function getMpesaAccessToken(): Promise<string> {
  const baseUrl = PAYMENT_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
  const auth = Buffer.from(
    `${process.env.MPESA_CONSUMER_KEY?.trim()}:${process.env.MPESA_CONSUMER_SECRET?.trim()}`
  ).toString('base64');
  const resp = await fetch(`${baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!resp.ok) throw new Error('Payment gateway authentication failed');
  const json = (await resp.json()) as { access_token?: string };
  if (!json.access_token) throw new Error('Payment gateway token unavailable');
  return json.access_token;
}

async function initiateMpesaStkPush(phone: string, amountKes: number, txId: string, description: string) {
  const baseUrl = PAYMENT_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
  const shortcode = process.env.MPESA_SHORTCODE!.trim();
  const passkey = process.env.MPESA_PASSKEY!.trim();
  const callbackUrl = process.env.MPESA_CALLBACK_URL?.trim() || `${process.env.APP_URL || ''}/api/webhooks/mpesa`;
  const now = new Date();
  const timestamp =
    `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}` +
    `${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}${String(now.getUTCSeconds()).padStart(2, '0')}`;
  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
  const accessToken = await getMpesaAccessToken();

  const resp = await fetch(`${baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: Math.round(amountKes),
      PartyA: phone,
      PartyB: shortcode,
      PhoneNumber: phone,
      CallBackURL: callbackUrl,
      AccountReference: txId.slice(0, 12),
      TransactionDesc: description.slice(0, 13) || 'DepositHub',
    }),
  });
  const data = (await resp.json()) as { CheckoutRequestID?: string; ResponseCode?: string; errorMessage?: string };
  if (!resp.ok || data.ResponseCode !== '0' || !data.CheckoutRequestID) {
    throw new Error(data.errorMessage || 'M-Pesa STK Push request could not be completed');
  }
  return { gatewayReference: data.CheckoutRequestID };
}

async function queryMpesaStkStatus(checkoutRequestId: string): Promise<{ status: 'pending' | 'verified' | 'failed'; reason?: string }> {
  const baseUrl = PAYMENT_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
  const shortcode = process.env.MPESA_SHORTCODE!.trim();
  const passkey = process.env.MPESA_PASSKEY!.trim();
  const now = new Date();
  const timestamp =
    `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}` +
    `${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}${String(now.getUTCSeconds()).padStart(2, '0')}`;
  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
  const accessToken = await getMpesaAccessToken();

  const resp = await fetch(`${baseUrl}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
  });
  const data = (await resp.json()) as { ResultCode?: string | number; ResultDesc?: string };
  if (String(data.ResultCode) === '0') return { status: 'verified' };
  if (data.ResultCode === undefined) return { status: 'pending' };
  return { status: 'failed', reason: data.ResultDesc || 'Payment declined or cancelled.' };
}

async function initiatePaystackCharge(email: string, amountKes: number, txId: string) {
  const resp = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY!.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email,
      amount: Math.round(amountKes * 100),
      currency: 'KES',
      reference: txId,
      callback_url: `${process.env.APP_URL || ''}/dashboard`,
    }),
  });
  const data = (await resp.json()) as { status?: boolean; data?: { reference?: string; authorization_url?: string } };
  if (!resp.ok || !data.status || !data.data?.reference) {
    throw new Error('Card payment initialization could not be completed');
  }
  return { gatewayReference: data.data.reference, authorizationUrl: data.data.authorization_url };
}

async function verifyPaystackTransaction(reference: string): Promise<{ status: 'pending' | 'verified' | 'failed'; receipt?: string; reason?: string }> {
  const resp = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY!.trim()}` },
  });
  const data = (await resp.json()) as { status?: boolean; data?: { status?: string; receipt_number?: string; gateway_response?: string } };
  if (!resp.ok || !data.status || !data.data) return { status: 'pending' };
  if (data.data.status === 'success') return { status: 'verified', receipt: data.data.receipt_number || reference };
  if (data.data.status === 'failed' || data.data.status === 'abandoned') {
    return { status: 'failed', reason: data.data.gateway_response || 'Card transaction declined.' };
  }
  return { status: 'pending' };
}

// ---------------------------------------------------------------------------
// Zod Input Validation Schemas
// ---------------------------------------------------------------------------
const loginAttemptSchema = z.object({
  email: z.string().email().max(200),
  success: z.boolean(),
});

const twoFaSetupSchema = z.object({
  issuer: z.string().max(60).optional(),
});

const twoFaVerifySchema = z.object({
  encryptedSecret: z.string().min(20).max(512),
  code: z.string().min(6).max(16),
  recoveryCodeHashes: z.array(z.string().max(128)).max(8).optional(),
  purpose: z.enum(['setup', 'session', 'admin']).optional(),
});

const initiateDepositSchema = z.object({
  amountKes: z.number().finite().min(10).max(5_000_000),
  method: z.enum(['mpesa', 'card', 'bank']),
  accountRef: z.string().min(3).max(64),
  idempotencyKey: z.string().min(8).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  policyAcknowledged: z.literal(true),
  description: z.string().max(240).optional(),
});

const verifyDepositSchema = z.object({
  txId: z.string().min(6).max(64).regex(/^[A-Z0-9_-]+$/),
  gatewayReference: z.string().min(3).max(128),
  pendingToken: z.string().min(16).max(512).optional(),
  sandboxOutcome: z.enum(['verified', 'failed']).optional(),
});

const checkProofSchema = z.object({
  token: z.string().min(10).max(512),
});

const initiateWithdrawalSchema = z.object({
  amountUsd: z.number().finite().min(1).max(WEEKLY_WITHDRAWAL_LIMIT_USD),
  method: z.enum(['mpesa', 'bank']),
  destination: z.string().min(3).max(64),
  idempotencyKey: z.string().min(8).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  policyAcknowledged: z.literal(true),
  note: z.string().max(240).optional(),
  // Optional client-reported recent rolling-7d usage & available balance used to catch honest UX mismatches
  reportedWeeklyUsedUsd: z.number().finite().min(0).max(100000).optional(),
  reportedAvailableKes: z.number().finite().min(0).max(100000000).optional(),
});

// ---------------------------------------------------------------------------
// Express App Setup
// ---------------------------------------------------------------------------
async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Strict security headers
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    // Same-origin CORS guard for API endpoints (no wildcard)
    const origin = req.headers.origin;
    const host = getRequestOriginHint(req);
    if (origin && req.path.startsWith('/api/')) {
      try {
        const originHost = new URL(origin).host.toLowerCase();
        if (originHost === host) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        }
      } catch {
        // Ignore malformed Origin
      }
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  // Preserve raw body for cryptographic webhook HMAC signature verification
  app.use(
    express.json({
      limit: '100kb',
      verify: (req: AuthedRequest, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  const generalLimiter = createRateLimiter('api', 120, 60_000);
  const authLimiter = createRateLimiter('auth', 25, 60_000);
  const paymentLimiter = createRateLimiter('payments', 20, 60_000);

  app.use('/api/', generalLimiter);

  // Health & public non-secret capabilities
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'deposit-hub-api',
      withdrawalsEnabled: true,
      weeklyWithdrawalLimitUsd: WEEKLY_WITHDRAWAL_LIMIT_USD,
      environment: PAYMENT_ENV,
    });
  });

  app.get('/api/security/csrf', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ csrfToken: issueCsrfToken(getRequestOriginHint(req)) });
  });

  app.get('/api/payments/capabilities', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      environment: PAYMENT_ENV,
      mpesaLiveConfigured: MPESA_CONFIGURED,
      cardLiveConfigured: PAYSTACK_CONFIGURED,
      bankLiveConfigured: BANK_WEBHOOK_CONFIGURED,
      encryptionConfigured: Boolean(ENCRYPTION_KEY_RAW),
      signingConfigured: Boolean(SIGNING_SECRET_RAW),
      withdrawalsEnabled: true,
      weeklyWithdrawalLimitUsd: WEEKLY_WITHDRAWAL_LIMIT_USD,
      usdToKesRate: USD_TO_KES_RATE,
      weeklyWithdrawalLimitKes: WEEKLY_WITHDRAWAL_LIMIT_KES,
      bankDetails: BANK_DISPLAY_DETAILS,
    });
  });

  // Capped Withdrawal Request Endpoint (Max $1,000 USD per rolling 7-day week)
  app.post(
    '/api/withdrawals/initiate',
    paymentLimiter,
    requireCsrf,
    requireAuth,
    requireVerifiedEmail,
    (req: AuthedRequest, res: Response) => {
      const parsed = initiateWithdrawalSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: `Invalid withdrawal request. Withdrawals must be between $1 and $${WEEKLY_WITHDRAWAL_LIMIT_USD.toLocaleString()} USD per week.`,
        });
      }

      const {
        amountUsd,
        method,
        destination,
        idempotencyKey,
        note,
        reportedWeeklyUsedUsd = 0,
        reportedAvailableKes,
      } = parsed.data;

      const roundedUsd = Math.round(amountUsd * 100) / 100;
      const amountKes = Math.round(roundedUsd * USD_TO_KES_RATE * 100) / 100;

      const idemKey = `${req.user!.uid}:${idempotencyKey}`;
      if (withdrawalIdempotencyKeys.has(idemKey)) {
        return res.status(409).json({
          error: 'Duplicate withdrawal request blocked. This reference was already submitted.',
          wdId: withdrawalIdempotencyKeys.get(idemKey),
        });
      }

      // Enforce rolling 7-day $1,000 USD cap using both server tracking & reported history (takes max!)
      const now = Date.now();
      const recentServerEntries = (userWithdrawalWindow.get(req.user!.uid) || []).filter(
        (entry) => now - entry.createdAt < WEEK_MS
      );
      const serverWeeklyUsedUsd = recentServerEntries.reduce((sum, entry) => sum + entry.amountUsd, 0);
      const effectiveUsedUsd = Math.max(serverWeeklyUsedUsd, reportedWeeklyUsedUsd);
      const remainingUsd = Math.max(0, Math.round((WEEKLY_WITHDRAWAL_LIMIT_USD - effectiveUsedUsd) * 100) / 100);

      if (roundedUsd > remainingUsd) {
        return res.status(400).json({
          error: `Weekly withdrawal limit exceeded. You have $${remainingUsd.toFixed(2)} remaining out of your $${WEEKLY_WITHDRAWAL_LIMIT_USD.toLocaleString()} rolling 7-day limit.`,
          remainingWeeklyUsd: remainingUsd,
        });
      }

      if (typeof reportedAvailableKes === 'number' && amountKes > reportedAvailableKes) {
        return res.status(400).json({
          error: 'Withdrawal amount exceeds your available verified balance.',
        });
      }

      let cleanDest = destination.trim();
      if (method === 'mpesa') {
        const normalized = normalizeKenyaPhone(cleanDest);
        if (!normalized) {
          return res.status(400).json({ error: 'Enter a valid Kenyan M-Pesa number (e.g. 0712345678 or 254712345678).' });
        }
        cleanDest = normalized;
      }

      const wdId = generateWdId();
      const destinationMasked = maskAccountRef(method, cleanDest);
      const createdAt = new Date(now).toISOString();
      const serverSignature = hmacSign(
        `withdrawal|${wdId}|${req.user!.uid}|${roundedUsd}|${amountKes}|${method}|${destinationMasked}|${createdAt}`
      );

      withdrawalIdempotencyKeys.set(idemKey, wdId);
      recentServerEntries.push({ wdId, amountUsd: roundedUsd, createdAt: now });
      userWithdrawalWindow.set(req.user!.uid, recentServerEntries);

      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        wdId,
        idempotencyKey,
        amountUsd: roundedUsd,
        amountKes,
        exchangeRate: USD_TO_KES_RATE,
        method,
        destinationMasked,
        status: 'pending',
        serverSignature,
        policyAcknowledged: true,
        ...(note?.trim() ? { note: note.trim().slice(0, 240) } : {}),
        createdAt,
      });
    }
  );

  // -------------------------------------------------------------------------
  // Brute-force login protection
  // -------------------------------------------------------------------------
  app.get('/api/auth/lockout-status', authLimiter, (req, res) => {
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!email || email.length > 200) return res.json({ locked: false, remainingAttempts: 5, retryAfterSeconds: 0 });
    const key = sha256Hex(`${getClientIp(req)}:${email}`);
    const entry = loginFailures.get(key);
    const now = Date.now();
    if (!entry) return res.json({ locked: false, remainingAttempts: 5, retryAfterSeconds: 0 });
    if (entry.lockedUntil > now) {
      return res.json({
        locked: true,
        remainingAttempts: 0,
        retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000),
      });
    }
    return res.json({
      locked: false,
      remainingAttempts: Math.max(0, 5 - entry.count),
      retryAfterSeconds: 0,
    });
  });

  app.post('/api/auth/login-attempt', authLimiter, requireCsrf, (req, res) => {
    const parsed = loginAttemptSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid login attempt payload.' });
    const key = sha256Hex(`${getClientIp(req)}:${parsed.data.email.trim().toLowerCase()}`);
    const now = Date.now();
    if (parsed.data.success) {
      loginFailures.delete(key);
      return res.json({ locked: false, remainingAttempts: 5, retryAfterSeconds: 0, alertAdmin: false });
    }
    const prev = loginFailures.get(key);
    const count = prev && now - prev.lastAttempt < 30 * 60_000 ? prev.count + 1 : 1;
    const lockedUntil = count >= 5 ? now + 15 * 60_000 : 0;
    loginFailures.set(key, { count, lockedUntil, lastAttempt: now });
    return res.json({
      locked: lockedUntil > now,
      remainingAttempts: Math.max(0, 5 - count),
      retryAfterSeconds: lockedUntil > now ? Math.ceil((lockedUntil - now) / 1000) : 0,
      alertAdmin: count >= 5,
    });
  });

  // -------------------------------------------------------------------------
  // Two-Factor Authentication (RFC 6238 TOTP + AES-256-GCM Secret Storage)
  // -------------------------------------------------------------------------
  app.post('/api/2fa/setup', authLimiter, requireCsrf, requireAuth, (req: AuthedRequest, res: Response) => {
    const parsed = twoFaSetupSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid 2FA setup request.' });

    const secretBytes = crypto.randomBytes(20);
    const secretBase32 = base32Encode(secretBytes);
    const issuer = 'Deposit Hub';
    const label = encodeURIComponent(`${issuer}:${req.user!.email}`);
    const otpauthUri = `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
    const encryptedSecret = encryptSecret(secretBase32);

    const recoveryCodes = Array.from({ length: 8 }, () =>
      `${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
    );
    const recoveryCodeHashes = recoveryCodes.map((c) => sha256Hex(`${req.user!.uid}:${c}`));

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      otpauthUri,
      manualKey: secretBase32,
      encryptedSecret,
      recoveryCodes,
      recoveryCodeHashes,
    });
  });

  app.post('/api/2fa/verify', authLimiter, requireCsrf, requireAuth, (req: AuthedRequest, res: Response) => {
    const parsed = twoFaVerifySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid verification code format.' });

    const decryptedSecret = decryptSecret(parsed.data.encryptedSecret);
    if (!decryptedSecret) {
      return res.status(400).json({ error: 'Unable to decrypt 2FA configuration. Please re-enroll 2FA.' });
    }

    const codeClean = parsed.data.code.trim().toUpperCase();
    let verified = false;
    let usedRecoveryHash: string | null = null;
    let remainingHashes = parsed.data.recoveryCodeHashes || [];

    if (/^\d{6}$/.test(codeClean)) {
      verified = verifyTotpCode(decryptedSecret, codeClean);
    } else if (parsed.data.recoveryCodeHashes && parsed.data.recoveryCodeHashes.length > 0) {
      const candidateHash = sha256Hex(`${req.user!.uid}:${codeClean}`);
      const match = parsed.data.recoveryCodeHashes.find((h) => safeEqual(h, candidateHash));
      if (match) {
        verified = true;
        usedRecoveryHash = match;
        remainingHashes = parsed.data.recoveryCodeHashes.filter((h) => h !== match);
      }
    }

    if (!verified) {
      return res.status(401).json({ error: 'Incorrect 6-digit code or recovery code.' });
    }

    const ttlSeconds = parsed.data.purpose === 'admin' ? 1800 : 12 * 3600;
    const proof = issueTwoFactorProof(req.user!.uid, ttlSeconds);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      verified: true,
      proofToken: proof.token,
      expiresAt: proof.expiresAt,
      usedRecoveryCode: Boolean(usedRecoveryHash),
      remainingRecoveryHashes: remainingHashes,
    });
  });

  app.post('/api/2fa/check-proof', requireCsrf, requireAuth, (req: AuthedRequest, res: Response) => {
    const parsed = checkProofSchema.safeParse(req.body);
    if (!parsed.success) return res.json({ valid: false });
    res.json({ valid: verifyTwoFactorProof(parsed.data.token, req.user!.uid) });
  });

  // -------------------------------------------------------------------------
  // Deposit Initiation & Server-Side Verification (Deposit-Only!)
  // -------------------------------------------------------------------------
  app.post(
    '/api/payments/initiate',
    paymentLimiter,
    requireCsrf,
    requireAuth,
    requireVerifiedEmail,
    async (req: AuthedRequest, res: Response) => {
      const parsed = initiateDepositSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid deposit details. Check amount, method, and policy acknowledgement.' });
      }
      const { amountKes, method, accountRef, idempotencyKey, description } = parsed.data;

      // Duplicate transaction protection
      const existingKey = processedIdempotencyKeys.get(`${req.user!.uid}:${idempotencyKey}`);
      if (existingKey) {
        return res.status(409).json({
          error: 'Duplicate deposit request blocked. This transaction reference was already submitted.',
          txId: existingKey.txId,
        });
      }

      const txId = generateTxId();
      let cleanRef = accountRef.trim();
      if (method === 'mpesa') {
        const normalized = normalizeKenyaPhone(cleanRef);
        if (!normalized) {
          return res.status(400).json({ error: 'Enter a valid Kenyan M-Pesa number (e.g. 0712345678 or 254712345678).' });
        }
        cleanRef = normalized;
      }

      const accountRefMasked = maskAccountRef(method, cleanRef);
      let verificationMode: 'live' | 'sandbox_signed' = 'sandbox_signed';
      let gatewayReference = `SBX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      let authorizationUrl: string | undefined;

      try {
        if (method === 'mpesa' && MPESA_CONFIGURED) {
          const stk = await initiateMpesaStkPush(cleanRef, amountKes, txId, description || 'Deposit Hub');
          gatewayReference = stk.gatewayReference;
          verificationMode = 'live';
        } else if (method === 'card' && PAYSTACK_CONFIGURED) {
          const card = await initiatePaystackCharge(req.user!.email, amountKes, txId);
          gatewayReference = card.gatewayReference;
          authorizationUrl = card.authorizationUrl;
          verificationMode = 'live';
        } else if (method === 'bank') {
          gatewayReference = `BNK-${txId}`;
          verificationMode = BANK_WEBHOOK_CONFIGURED ? 'live' : 'sandbox_signed';
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reach payment gateway.';
        return res.status(502).json({ error: msg });
      }

      const nowIso = new Date().toISOString();
      pendingDeposits.set(txId, {
        txId,
        idempotencyKey,
        userId: req.user!.uid,
        amountKes,
        method,
        gatewayReference,
        verificationMode,
        createdAt: Date.now(),
        status: 'pending',
      });
      processedIdempotencyKeys.set(`${req.user!.uid}:${idempotencyKey}`, {
        txId,
        status: 'pending',
        createdAt: Date.now(),
      });

      const pendingToken = hmacSign(`pending:${txId}:${req.user!.uid}:${amountKes}:${gatewayReference}`);
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({
        txId,
        idempotencyKey,
        amountKes,
        currency: 'KES',
        method,
        accountRefMasked,
        gatewayReference,
        verificationMode,
        authorizationUrl,
        pendingToken,
        status: 'pending',
        createdAt: nowIso,
      });
    }
  );

  app.post(
    '/api/payments/verify',
    paymentLimiter,
    requireCsrf,
    requireAuth,
    requireVerifiedEmail,
    async (req: AuthedRequest, res: Response) => {
      const parsed = verifyDepositSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid verification request.' });
      }
      const { txId, gatewayReference, pendingToken, sandboxOutcome } = parsed.data;
      const record = pendingDeposits.get(txId);
      if (!record) {
        return res.status(404).json({ error: 'Pending deposit reference not found or expired on server.' });
      }
      if (record.userId !== req.user!.uid) {
        return res.status(403).json({ error: 'You are not authorized to verify this deposit.' });
      }
      if (record.gatewayReference !== gatewayReference) {
        return res.status(400).json({ error: 'Gateway reference mismatch detected.' });
      }

      // Replay-safe idempotent response if already finalized
      if (record.status === 'verified') {
        return res.json({
          txId: record.txId,
          status: 'verified',
          gatewayReceiptNumber: record.gatewayReceiptNumber,
          serverSignature: record.serverSignature,
          verifiedAt: record.verifiedAt,
        });
      }
      if (record.status === 'failed') {
        return res.json({
          txId: record.txId,
          status: 'failed',
          failureReason: 'Transaction previously marked failed by gateway.',
        });
      }

      // Verify HMAC token tying initiation to this exact user/amount/reference
      const expectedToken = hmacSign(`pending:${txId}:${record.userId}:${record.amountKes}:${gatewayReference}`);
      if (record.verificationMode === 'sandbox_signed') {
        if (!pendingToken || !safeEqual(expectedToken, pendingToken)) {
          return res.status(403).json({ error: 'Server verification signature mismatch.' });
        }
        if (sandboxOutcome === 'failed') {
          record.status = 'failed';
          return res.json({
            txId,
            status: 'failed',
            failureReason: 'Payment cancelled or declined during verification.',
          });
        }
        const receiptNumber = generateReceiptNumber(record.method);
        const verifiedAt = new Date().toISOString();
        const serverSignature = hmacSign(
          `verified|${txId}|${record.userId}|${record.amountKes}|KES|${record.method}|${receiptNumber}|${verifiedAt}`
        );
        record.status = 'verified';
        record.gatewayReceiptNumber = receiptNumber;
        record.serverSignature = serverSignature;
        record.verifiedAt = verifiedAt;
        return res.json({
          txId,
          status: 'verified',
          verificationMode: 'sandbox_signed',
          gatewayReceiptNumber: receiptNumber,
          serverSignature,
          verifiedAt,
        });
      }

      // Live provider server-to-server verification
      try {
        if (record.method === 'mpesa' && MPESA_CONFIGURED) {
          const check = await queryMpesaStkStatus(gatewayReference);
          if (check.status === 'pending') return res.json({ txId, status: 'pending' });
          if (check.status === 'failed') {
            record.status = 'failed';
            return res.json({ txId, status: 'failed', failureReason: check.reason });
          }
        } else if (record.method === 'card' && PAYSTACK_CONFIGURED) {
          const check = await verifyPaystackTransaction(gatewayReference);
          if (check.status === 'pending') return res.json({ txId, status: 'pending' });
          if (check.status === 'failed') {
            record.status = 'failed';
            return res.json({ txId, status: 'failed', failureReason: check.reason });
          }
        } else {
          return res.json({ txId, status: 'pending', message: 'Awaiting settlement webhook confirmation.' });
        }

        const receiptNumber = generateReceiptNumber(record.method);
        const verifiedAt = new Date().toISOString();
        const serverSignature = hmacSign(
          `verified|${txId}|${record.userId}|${record.amountKes}|KES|${record.method}|${receiptNumber}|${verifiedAt}`
        );
        record.status = 'verified';
        record.gatewayReceiptNumber = receiptNumber;
        record.serverSignature = serverSignature;
        record.verifiedAt = verifiedAt;
        return res.json({
          txId,
          status: 'verified',
          verificationMode: 'live',
          gatewayReceiptNumber: receiptNumber,
          serverSignature,
          verifiedAt,
        });
      } catch {
        return res.status(502).json({ error: 'Unable to verify payment status with provider right now.' });
      }
    }
  );

  // -------------------------------------------------------------------------
  // Cryptographically Signed Webhooks (Replay Protection & Signature Check)
  // -------------------------------------------------------------------------
  function handleWebhook(provider: 'mpesa' | 'paystack' | 'bank', secretEnvName: string) {
    return (req: AuthedRequest, res: Response) => {
      const secret = process.env[secretEnvName]?.trim();
      if (!secret) {
        return res.status(503).json({ error: 'Webhook verification secret not configured.' });
      }
      const sigHeader = String(
        req.headers['x-paystack-signature'] ||
          req.headers['x-deposit-hub-signature'] ||
          req.headers['x-webhook-signature'] ||
          ''
      ).trim();
      const tsHeader = String(req.headers['x-webhook-timestamp'] || '').trim();
      if (tsHeader) {
        const tsNum = Number(tsHeader);
        if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 5 * 60_000) {
          return res.status(401).json({ error: 'Expired webhook timestamp.' });
        }
      }
      const raw = req.rawBody || '';
      const computed =
        provider === 'paystack'
          ? crypto.createHmac('sha512', secret).update(raw).digest('hex')
          : crypto.createHmac('sha256', secret).update(tsHeader ? `${tsHeader}.${raw}` : raw).digest('hex');

      if (!sigHeader || !safeEqual(computed, sigHeader)) {
        return res.status(401).json({ error: 'Invalid webhook signature.' });
      }

      const nonce = sha256Hex(`${provider}:${sigHeader}`);
      if (usedWebhookNonces.has(nonce)) {
        return res.status(200).json({ received: true, duplicate: true });
      }
      usedWebhookNonces.set(nonce, Date.now());

      const body = req.body as { txId?: string; reference?: string; data?: { reference?: string } };
      const ref = body.txId || body.reference || body.data?.reference;
      if (ref) {
        for (const rec of pendingDeposits.values()) {
          if (rec.txId === ref || rec.gatewayReference === ref) {
            if (rec.status === 'pending') {
              const receipt = generateReceiptNumber(provider === 'paystack' ? 'card' : provider);
              const verifiedAt = new Date().toISOString();
              rec.status = 'verified';
              rec.gatewayReceiptNumber = receipt;
              rec.verifiedAt = verifiedAt;
              rec.serverSignature = hmacSign(
                `verified|${rec.txId}|${rec.userId}|${rec.amountKes}|KES|${rec.method}|${receipt}|${verifiedAt}`
              );
            }
          }
        }
      }
      return res.status(200).json({ received: true, provider });
    };
  }

  app.post('/api/webhooks/mpesa', handleWebhook('mpesa', 'MPESA_WEBHOOK_SECRET'));
  app.post('/api/webhooks/paystack', handleWebhook('paystack', 'PAYSTACK_WEBHOOK_SECRET'));
  app.post('/api/webhooks/bank', handleWebhook('bank', 'BANK_WEBHOOK_SECRET'));

  // Helper endpoint confirming primary admin email configuration without exposing secrets
  app.get('/api/admin/bootstrap-info', requireAuth, (req: AuthedRequest, res: Response) => {
    const isPrimary = req.user!.emailVerified && req.user!.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;
    res.json({ isPrimaryAdmin: isPrimary });
  });

  // Catch-all 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Frontend Vite middleware in dev / static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Deposit Hub server listening on port ${PORT} (${PAYMENT_ENV} mode)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Deposit Hub server:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
