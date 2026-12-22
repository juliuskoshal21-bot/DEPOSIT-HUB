import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  increment,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AdminRosterRecord,
  AuditLogRecord,
  AuditSeverity,
  DepositMethod,
  DepositRecord,
  RefundReason,
  RefundRequestRecord,
  RefundStatus,
  SecurityAlertRecord,
  SupportTicketRecord,
  TicketCategory,
  TicketStatus,
  TotpSecurityRecord,
  UserProfile,
  WithdrawalMethod,
  WithdrawalRecord,
  WithdrawalStatus,
} from '../types';

export const PRIMARY_ADMIN_EMAIL = 'juliuskoshal21@gmail.com';

function safeId(prefix: string): string {
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  const hex = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${hex}`;
}

export async function ensureUserProfile(user: {
  uid: string;
  email: string;
  displayName: string | null;
  emailVerified: boolean;
}): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    const now = new Date().toISOString();
    if (snap.exists()) {
      const existing = snap.data() as UserProfile;
      const updates: Partial<UserProfile> = {
        lastLoginAt: now,
        updatedAt: now,
      };
      if (existing.emailVerified !== user.emailVerified) {
        updates.emailVerified = user.emailVerified;
      }
      await updateDoc(ref, updates);
      return { ...existing, ...updates };
    }

    const isPrimary =
      user.email.toLowerCase() === PRIMARY_ADMIN_EMAIL && user.emailVerified;
    const profile: UserProfile = {
      uid: user.uid,
      email: user.email,
      displayName: (user.displayName?.trim() || user.email.split('@')[0]).slice(0, 120),
      role: isPrimary ? 'admin' : 'user',
      status: 'active',
      emailVerified: user.emailVerified,
      twoFactorEnabled: false,
      totalDepositedKes: 0,
      depositCount: 0,
      policyAccepted: false,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
    };
    await setDoc(ref, profile);

    // Ensure primary admin record is present in /admins roster
    if (isPrimary) {
      const adminRef = doc(db, 'admins', user.uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: user.uid,
          email: user.email,
          roleLabel: 'primary_admin',
          addedBy: user.uid,
          createdAt: now,
        });
      }
    }

    await writeAuditLog({
      actorUid: user.uid,
      actorEmail: user.email,
      actorRole: isPrimary ? 'admin' : 'user',
      action: 'account_registered',
      severity: 'info',
      targetType: 'user',
      targetId: user.uid,
      summary: `Account created for ${user.email}`,
    });

    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfileFields(
  uid: string,
  fields: Partial<Pick<UserProfile, 'displayName' | 'phoneMasked' | 'policyAccepted' | 'twoFactorEnabled' | 'emailVerified'>>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...fields,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function getTotpSecurity(uid: string): Promise<TotpSecurityRecord | null> {
  const path = `users/${uid}/security/totp`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'security', 'totp'));
    return snap.exists() ? (snap.data() as TotpSecurityRecord) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveTotpSecurity(record: TotpSecurityRecord): Promise<void> {
  const path = `users/${record.uid}/security/totp`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', record.uid, 'security', 'totp'), record);
    batch.update(doc(db, 'users', record.uid), {
      twoFactorEnabled: record.enabled,
      updatedAt: record.updatedAt,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function checkIsAdminUser(user: {
  uid: string;
  email: string;
  emailVerified: boolean;
}): Promise<boolean> {
  if (!user.emailVerified) return false;
  if (user.email.toLowerCase() === PRIMARY_ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function createPendingDepositDoc(params: {
  txId: string;
  idempotencyKey: string;
  userId: string;
  userEmail: string;
  userName: string;
  amountKes: number;
  method: DepositMethod;
  accountRefMasked: string;
  gatewayReference: string;
  verificationMode: 'live' | 'sandbox_signed';
  description?: string;
  createdAt: string;
}): Promise<DepositRecord> {
  const path = `deposits/${params.txId}`;
  const docData = {
    txId: params.txId,
    idempotencyKey: params.idempotencyKey,
    userId: params.userId,
    userEmail: params.userEmail,
    userName: params.userName.slice(0, 120),
    amountKes: params.amountKes,
    currency: 'KES' as const,
    method: params.method,
    accountRefMasked: params.accountRefMasked.slice(0, 64),
    status: 'pending' as const,
    gatewayReference: params.gatewayReference.slice(0, 128),
    verificationMode: params.verificationMode,
    policyAcknowledged: true,
    ...(params.description?.trim() ? { description: params.description.trim().slice(0, 240) } : {}),
    receiptIssued: false,
    createdAt: params.createdAt,
    updatedAt: params.createdAt,
  };
  try {
    await setDoc(doc(db, 'deposits', params.txId), docData);
    return { id: params.txId, ...docData };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function finalizeVerifiedDepositDoc(params: {
  txId: string;
  userId: string;
  amountKes: number;
  gatewayReceiptNumber: string;
  serverSignature: string;
  verifiedAt: string;
}): Promise<void> {
  const path = `deposits/${params.txId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'deposits', params.txId), {
      status: 'verified',
      gatewayReceiptNumber: params.gatewayReceiptNumber,
      serverSignature: params.serverSignature,
      receiptIssued: true,
      verifiedAt: params.verifiedAt,
      updatedAt: params.verifiedAt,
    });
    batch.update(doc(db, 'users', params.userId), {
      totalDepositedKes: increment(params.amountKes),
      depositCount: increment(1),
      updatedAt: params.verifiedAt,
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markDepositFailedDoc(txId: string, failureReason: string): Promise<void> {
  const path = `deposits/${txId}`;
  try {
    await updateDoc(doc(db, 'deposits', txId), {
      status: 'failed',
      failureReason: failureReason.slice(0, 240),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchUserDeposits(uid: string): Promise<DepositRecord[]> {
  const path = 'deposits';
  try {
    const q = query(
      collection(db, path),
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DepositRecord, 'id'>) }));
  } catch (error) {
    // Fallback without orderBy in case composite index is still building
    try {
      const qFallback = query(collection(db, path), where('userId', '==', uid), limit(100));
      const snap = await getDocs(qFallback);
      const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DepositRecord, 'id'>) }));
      return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (inner) {
      handleFirestoreError(inner, OperationType.LIST, path);
    }
  }
}

export async function createRefundRequest(params: {
  depositId: string;
  txId: string;
  userId: string;
  userEmail: string;
  amountKes: number;
  reason: RefundReason;
  details: string;
}): Promise<RefundRequestRecord> {
  const requestId = safeId('REF');
  const now = new Date().toISOString();
  const data = {
    requestId,
    depositId: params.depositId,
    txId: params.txId,
    userId: params.userId,
    userEmail: params.userEmail,
    amountKes: params.amountKes,
    reason: params.reason,
    details: params.details.trim().slice(0, 1000),
    status: 'submitted' as const,
    createdAt: now,
    updatedAt: now,
  };
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'refundRequests', requestId), data);
    batch.update(doc(db, 'deposits', params.depositId), {
      status: 'refund_requested',
      updatedAt: now,
    });
    await batch.commit();
    await writeAuditLog({
      actorUid: params.userId,
      actorEmail: params.userEmail,
      actorRole: 'user',
      action: 'refund_requested',
      severity: 'warning',
      targetType: 'deposit',
      targetId: params.txId,
      summary: `Refund review submitted for ${params.txId} (${params.reason})`,
    });
    return { id: requestId, ...data };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `refundRequests/${requestId}`);
  }
}

export async function fetchUserRefundRequests(uid: string): Promise<RefundRequestRecord[]> {
  const path = 'refundRequests';
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RefundRequestRecord, 'id'>) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createSupportTicket(params: {
  userId: string;
  userEmail: string;
  category: TicketCategory;
  subject: string;
  message: string;
}): Promise<SupportTicketRecord> {
  const ticketId = safeId('SUP');
  const now = new Date().toISOString();
  const data = {
    ticketId,
    userId: params.userId,
    userEmail: params.userEmail,
    category: params.category,
    subject: params.subject.trim().slice(0, 140),
    message: params.message.trim().slice(0, 2000),
    status: 'open' as const,
    createdAt: now,
    updatedAt: now,
  };
  try {
    await setDoc(doc(db, 'supportTickets', ticketId), data);
    return { id: ticketId, ...data };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `supportTickets/${ticketId}`);
  }
}

export async function fetchUserSupportTickets(uid: string): Promise<SupportTicketRecord[]> {
  const path = 'supportTickets';
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicketRecord, 'id'>) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function writeAuditLog(params: {
  actorUid: string;
  actorEmail: string;
  actorRole: 'user' | 'admin' | 'system';
  action: string;
  severity: AuditSeverity;
  targetType: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  const logId = safeId('AUD');
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      logId,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: params.action.slice(0, 80),
      severity: params.severity,
      targetType: params.targetType.slice(0, 40),
      targetId: params.targetId.slice(0, 128),
      summary: params.summary.slice(0, 400),
      createdAt: now,
    });
  } catch {
    // Non-blocking audit logging fallback when session just rotated
  }
}

export async function createSecurityAlert(params: {
  actorUid: string;
  actorEmail: string;
  type: string;
  severity: 'warning' | 'critical';
  message: string;
}): Promise<void> {
  const alertId = safeId('ALT');
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'securityAlerts', alertId), {
      alertId,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      type: params.type.slice(0, 64),
      severity: params.severity,
      message: params.message.slice(0, 400),
      status: 'open',
      createdAt: now,
      updatedAt: now,
    });
  } catch {
    // Never leak alert failure to unauthenticated surface
  }
}

// ---------------------------------------------------------------------------
// Administrator Console Data Operations (RBAC enforced in firestore.rules)
// ---------------------------------------------------------------------------
export async function adminFetchOverview(): Promise<{
  users: UserProfile[];
  deposits: DepositRecord[];
  refunds: RefundRequestRecord[];
  withdrawals: WithdrawalRecord[];
  tickets: SupportTicketRecord[];
  auditLogs: AuditLogRecord[];
  alerts: SecurityAlertRecord[];
  admins: AdminRosterRecord[];
}> {
  try {
    const [uSnap, dSnap, rSnap, wSnap, tSnap, lSnap, aSnap, admSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(200))),
      getDocs(query(collection(db, 'deposits'), limit(250))),
      getDocs(query(collection(db, 'refundRequests'), limit(150))),
      getDocs(query(collection(db, 'withdrawals'), limit(200))),
      getDocs(query(collection(db, 'supportTickets'), limit(150))),
      getDocs(query(collection(db, 'auditLogs'), limit(200))),
      getDocs(query(collection(db, 'securityAlerts'), limit(100))),
      getDocs(query(collection(db, 'admins'), limit(50))),
    ]);

    return {
      users: uSnap.docs
        .map((d) => d.data() as UserProfile)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      deposits: dSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DepositRecord, 'id'>) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      refunds: rSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<RefundRequestRecord, 'id'>) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      withdrawals: wSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<WithdrawalRecord, 'id'>) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      tickets: tSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicketRecord, 'id'>) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      auditLogs: lSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogRecord, 'id'>) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      alerts: aSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SecurityAlertRecord, 'id'>) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      admins: admSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminRosterRecord, 'id'>) })),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin_overview');
  }
}

export async function adminToggleUserStatus(
  targetUser: UserProfile,
  nextStatus: 'active' | 'suspended',
  adminUser: { uid: string; email: string }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', targetUser.uid), {
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    });
    await writeAuditLog({
      actorUid: adminUser.uid,
      actorEmail: adminUser.email,
      actorRole: 'admin',
      action: nextStatus === 'suspended' ? 'user_suspended' : 'user_reactivated',
      severity: nextStatus === 'suspended' ? 'warning' : 'info',
      targetType: 'user',
      targetId: targetUser.uid,
      summary: `Set ${targetUser.email} status to ${nextStatus}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function adminReviewRefund(
  refund: RefundRequestRecord,
  status: RefundStatus,
  adminNote: string,
  adminUser: { uid: string; email: string }
): Promise<void> {
  const now = new Date().toISOString();
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'refundRequests', refund.id), {
      status,
      adminNote: adminNote.trim().slice(0, 500),
      reviewedBy: adminUser.email,
      updatedAt: now,
    });
    if (status === 'approved') {
      batch.update(doc(db, 'deposits', refund.depositId), {
        status: 'refunded',
        updatedAt: now,
      });
    } else if (status === 'rejected') {
      batch.update(doc(db, 'deposits', refund.depositId), {
        status: 'verified',
        updatedAt: now,
      });
    }
    await batch.commit();
    await writeAuditLog({
      actorUid: adminUser.uid,
      actorEmail: adminUser.email,
      actorRole: 'admin',
      action: `refund_${status}`,
      severity: status === 'approved' ? 'warning' : 'info',
      targetType: 'refundRequest',
      targetId: refund.requestId,
      summary: `Refund ${refund.requestId} for ${refund.txId} marked ${status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `refundRequests/${refund.id}`);
  }
}

export async function adminRespondSupportTicket(
  ticket: SupportTicketRecord,
  status: TicketStatus,
  adminResponse: string,
  adminUser: { uid: string; email: string }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'supportTickets', ticket.id), {
      status,
      adminResponse: adminResponse.trim().slice(0, 1000),
      updatedAt: new Date().toISOString(),
    });
    await writeAuditLog({
      actorUid: adminUser.uid,
      actorEmail: adminUser.email,
      actorRole: 'admin',
      action: 'support_ticket_updated',
      severity: 'info',
      targetType: 'supportTicket',
      targetId: ticket.ticketId,
      summary: `Updated ticket ${ticket.ticketId} to ${status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `supportTickets/${ticket.id}`);
  }
}

export async function adminUpdateAlertStatus(
  alert: SecurityAlertRecord,
  status: 'acknowledged' | 'resolved',
  adminUser: { uid: string; email: string }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'securityAlerts', alert.id), {
      status,
      updatedAt: new Date().toISOString(),
    });
    await writeAuditLog({
      actorUid: adminUser.uid,
      actorEmail: adminUser.email,
      actorRole: 'admin',
      action: `security_alert_${status}`,
      severity: 'info',
      targetType: 'securityAlert',
      targetId: alert.alertId,
      summary: `Alert ${alert.alertId} marked ${status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `securityAlerts/${alert.id}`);
  }
}

export async function createWithdrawalDoc(params: {
  wdId: string;
  idempotencyKey: string;
  userId: string;
  userEmail: string;
  userName: string;
  amountUsd: number;
  amountKes: number;
  exchangeRate: number;
  method: WithdrawalMethod;
  destinationMasked: string;
  serverSignature: string;
  note?: string;
  createdAt: string;
}): Promise<WithdrawalRecord> {
  const path = `withdrawals/${params.wdId}`;
  const data = {
    wdId: params.wdId,
    idempotencyKey: params.idempotencyKey,
    userId: params.userId,
    userEmail: params.userEmail,
    userName: params.userName.slice(0, 120),
    amountUsd: params.amountUsd,
    amountKes: params.amountKes,
    exchangeRate: params.exchangeRate,
    method: params.method,
    destinationMasked: params.destinationMasked.slice(0, 64),
    status: 'pending' as const,
    serverSignature: params.serverSignature,
    policyAcknowledged: true,
    ...(params.note?.trim() ? { note: params.note.trim().slice(0, 240) } : {}),
    createdAt: params.createdAt,
    updatedAt: params.createdAt,
  };
  try {
    await setDoc(doc(db, 'withdrawals', params.wdId), data);
    return { id: params.wdId, ...data };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchUserWithdrawals(uid: string): Promise<WithdrawalRecord[]> {
  const path = 'withdrawals';
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<WithdrawalRecord, 'id'>) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function adminReviewWithdrawal(
  withdrawal: WithdrawalRecord,
  status: WithdrawalStatus,
  adminNote: string,
  adminUser: { uid: string; email: string }
): Promise<void> {
  const now = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'withdrawals', withdrawal.id), {
      status,
      adminNote: adminNote.trim().slice(0, 500),
      reviewedBy: adminUser.email,
      reviewedAt: now,
      updatedAt: now,
    });
    await writeAuditLog({
      actorUid: adminUser.uid,
      actorEmail: adminUser.email,
      actorRole: 'admin',
      action: `withdrawal_${status}`,
      severity: status === 'rejected' ? 'warning' : 'info',
      targetType: 'withdrawal',
      targetId: withdrawal.wdId,
      summary: `Withdrawal ${withdrawal.wdId} ($${withdrawal.amountUsd.toFixed(2)}) marked ${status}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `withdrawals/${withdrawal.id}`);
  }
}
