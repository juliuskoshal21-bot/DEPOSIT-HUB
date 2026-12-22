export type UserRole = 'user' | 'admin';
export type UserStatus = 'active' | 'suspended';
export type DepositMethod = 'mpesa' | 'card' | 'bank';
export type DepositStatus = 'pending' | 'verified' | 'failed' | 'refund_requested' | 'refunded';
export type VerificationMode = 'live' | 'sandbox_signed';
export type RefundReason = 'duplicate_payment' | 'wrong_amount' | 'unauthorized_charge' | 'service_dispute';
export type RefundStatus = 'submitted' | 'under_review' | 'approved' | 'rejected';
export type TicketCategory = 'deposit_issue' | 'refund_inquiry' | 'account_security' | 'compliance_question' | 'other';
export type TicketStatus = 'open' | 'in_progress' | 'resolved';
export type AuditSeverity = 'info' | 'warning' | 'critical';
export type WithdrawalMethod = 'mpesa' | 'bank';
export type WithdrawalStatus = 'pending' | 'approved' | 'rejected' | 'completed';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phoneMasked?: string;
  role: UserRole;
  status: UserStatus;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  totalDepositedKes: number;
  depositCount: number;
  policyAccepted: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface TotpSecurityRecord {
  uid: string;
  enabled: boolean;
  encryptedSecret: string;
  recoveryCodeHashes: string[];
  updatedAt: string;
}

export interface DepositRecord {
  id: string;
  txId: string;
  idempotencyKey: string;
  userId: string;
  userEmail: string;
  userName: string;
  amountKes: number;
  currency: 'KES';
  method: DepositMethod;
  accountRefMasked: string;
  status: DepositStatus;
  gatewayReference: string;
  gatewayReceiptNumber?: string;
  verificationMode: VerificationMode;
  serverSignature?: string;
  policyAcknowledged: boolean;
  description?: string;
  failureReason?: string;
  receiptIssued: boolean;
  verifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RefundRequestRecord {
  id: string;
  requestId: string;
  depositId: string;
  txId: string;
  userId: string;
  userEmail: string;
  amountKes: number;
  reason: RefundReason;
  details: string;
  status: RefundStatus;
  adminNote?: string;
  reviewedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupportTicketRecord {
  id: string;
  ticketId: string;
  userId: string;
  userEmail: string;
  category: TicketCategory;
  subject: string;
  message: string;
  status: TicketStatus;
  adminResponse?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogRecord {
  id: string;
  logId: string;
  actorUid: string;
  actorEmail: string;
  actorRole: 'user' | 'admin' | 'system';
  action: string;
  severity: AuditSeverity;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface SecurityAlertRecord {
  id: string;
  alertId: string;
  actorUid: string;
  actorEmail: string;
  type: string;
  severity: 'warning' | 'critical';
  message: string;
  status: 'open' | 'acknowledged' | 'resolved';
  createdAt: string;
  updatedAt: string;
}

export interface AdminRosterRecord {
  id: string;
  uid: string;
  email: string;
  roleLabel: 'primary_admin' | 'compliance_admin' | 'operations_admin';
  addedBy?: string;
  createdAt: string;
}

export interface WithdrawalRecord {
  id: string;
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
  status: WithdrawalStatus;
  serverSignature: string;
  policyAcknowledged: boolean;
  note?: string;
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentCapabilities {
  environment: 'development' | 'production';
  mpesaLiveConfigured: boolean;
  cardLiveConfigured: boolean;
  bankLiveConfigured: boolean;
  encryptionConfigured: boolean;
  signingConfigured: boolean;
  withdrawalsEnabled?: boolean;
  weeklyWithdrawalLimitUsd?: number;
  usdToKesRate?: number;
  weeklyWithdrawalLimitKes?: number;
  bankDetails: {
    bankName: string;
    accountName: string;
    accountNumber: string;
    paybill: string;
  };
}

export type AppView =
  | 'landing'
  | 'dashboard'
  | 'deposit'
  | 'withdraw'
  | 'history'
  | 'policies'
  | 'security'
  | 'refunds'
  | 'support'
  | 'admin';
