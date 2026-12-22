import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signOut, type User } from 'firebase/auth';
import {
  LayoutDashboard,
  PlusCircle,
  History,
  ShieldCheck,
  FileText,
  RotateCcw,
  LifeBuoy,
  ShieldAlert,
  LogOut,
  Menu,
  X,
  Home,
  ArrowUpRight,
} from 'lucide-react';
import { auth } from './lib/firebase';
import { fetchPaymentCapabilities } from './lib/api';
import {
  checkIsAdminUser,
  ensureUserProfile,
  fetchUserDeposits,
  fetchUserRefundRequests,
  fetchUserSupportTickets,
  fetchUserWithdrawals,
} from './lib/firestoreService';
import type {
  AppView,
  DepositRecord,
  PaymentCapabilities,
  RefundRequestRecord,
  SupportTicketRecord,
  UserProfile,
  WithdrawalRecord,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingView } from './components/LandingView';
import { AuthModal } from './components/AuthModal';
import { ReceiptModal } from './components/ReceiptModal';
import { DashboardHomeView } from './components/DashboardHomeView';
import { DepositView } from './components/DepositView';
import { WithdrawView } from './components/WithdrawView';
import { HistoryView } from './components/HistoryView';
import { SecurityView } from './components/SecurityView';
import { PoliciesView } from './components/PoliciesView';
import { RefundsSupportView } from './components/RefundsSupportView';
import { AdminDashboardView } from './components/AdminDashboardView';

const IDLE_TIMEOUT_SECONDS = 15 * 60; // 15-minute automatic logout after inactivity

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [view, setView] = useState<AppView>('landing');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'signin' | 'signup'>('signin');

  const [capabilities, setCapabilities] = useState<PaymentCapabilities | null>(null);
  const [deposits, setDeposits] = useState<DepositRecord[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRecord[]>([]);
  const [refunds, setRefunds] = useState<RefundRequestRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicketRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(false);

  const [receiptDeposit, setReceiptDeposit] = useState<DepositRecord | null>(null);
  const [preselectedRefundDeposit, setPreselectedRefundDeposit] = useState<DepositRecord | null>(null);
  const [adminProofToken, setAdminProofToken] = useState<string | null>(null);
  const [idleSeconds, setIdleSeconds] = useState(IDLE_TIMEOUT_SECONDS);
  const lastActivityRef = useRef(Date.now());

  const loadUserWorkspaceData = useCallback(async (uid: string) => {
    setDataLoading(true);
    try {
      const [depList, wdList, refList, tickList] = await Promise.all([
        fetchUserDeposits(uid),
        fetchUserWithdrawals(uid),
        fetchUserRefundRequests(uid),
        fetchUserSupportTickets(uid),
      ]);
      setDeposits(depList);
      setWithdrawals(wdList);
      setRefunds(refList);
      setTickets(tickList);
    } finally {
      setDataLoading(false);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!firebaseUser || !firebaseUser.email) return;
    await firebaseUser.reload().catch(() => {});
    const current = auth.currentUser || firebaseUser;
    const profile = await ensureUserProfile({
      uid: current.uid,
      email: current.email || firebaseUser.email,
      displayName: current.displayName,
      emailVerified: current.emailVerified,
    });
    setUserProfile(profile);
    const adminFlag = await checkIsAdminUser({
      uid: current.uid,
      email: current.email || firebaseUser.email,
      emailVerified: current.emailVerified,
    });
    setIsAdmin(adminFlag);
  }, [firebaseUser]);

  // Fetch non-secret gateway capabilities once on boot
  useEffect(() => {
    fetchPaymentCapabilities()
      .then((cap) => setCapabilities(cap))
      .catch(() => {});
  }, []);

  // Auth Readiness Gate
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user && user.email) {
        try {
          const profile = await ensureUserProfile({
            uid: user.uid,
            email: user.email,
            displayName: user.displayName,
            emailVerified: user.emailVerified,
          });
          setUserProfile(profile);
          const adminFlag = await checkIsAdminUser({
            uid: user.uid,
            email: user.email,
            emailVerified: user.emailVerified,
          });
          setIsAdmin(adminFlag);
          await loadUserWorkspaceData(user.uid);
          lastActivityRef.current = Date.now();
          setIdleSeconds(IDLE_TIMEOUT_SECONDS);
        } catch (err) {
          console.error('Failed to load Deposit Hub profile:', err);
        }
      } else {
        setUserProfile(null);
        setIsAdmin(false);
        setDeposits([]);
        setWithdrawals([]);
        setRefunds([]);
        setTickets([]);
        setAdminProofToken(null);
        setView('landing');
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadUserWorkspaceData]);

  // Automatic logout after 15 minutes of inactivity
  const handleSignOut = useCallback(async () => {
    setAdminProofToken(null);
    await signOut(auth);
    setView('landing');
    setMobileNavOpen(false);
  }, []);

  useEffect(() => {
    if (!firebaseUser) return;
    const resetActivity = () => {
      lastActivityRef.current = Date.now();
    };
    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
    events.forEach((evt) => window.addEventListener(evt, resetActivity, { passive: true }));

    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const remaining = Math.max(0, IDLE_TIMEOUT_SECONDS - elapsed);
      setIdleSeconds(remaining);
      if (remaining === 0) {
        void handleSignOut();
      }
    }, 1000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, resetActivity));
      window.clearInterval(timer);
    };
  }, [firebaseUser, handleSignOut]);

  async function handleResendVerification() {
    if (auth.currentUser) {
      await sendEmailVerification(auth.currentUser);
    }
  }

  function handleNavigate(nextView: AppView) {
    if (nextView !== 'landing' && !firebaseUser) {
      setAuthModalMode('signin');
      setAuthModalOpen(true);
      return;
    }
    setView(nextView);
    setMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">
        <div className="text-center space-y-2">
          <p className="font-display text-lg font-semibold tracking-tight">Deposit Hub</p>
          <p className="text-xs text-slate-400">Initializing secure session...</p>
        </div>
      </div>
    );
  }

  if (view === 'landing' || !firebaseUser || !userProfile) {
    return (
      <ErrorBoundary>
        <LandingView
          isAuthenticated={Boolean(firebaseUser)}
          onOpenAuth={(mode) => {
            setAuthModalMode(mode);
            setAuthModalOpen(true);
          }}
          onNavigate={handleNavigate}
        />
        <AuthModal
          open={authModalOpen}
          initialMode={authModalMode}
          onClose={() => setAuthModalOpen(false)}
          onSuccess={() => {
            setAuthModalOpen(false);
            setView('dashboard');
          }}
        />
      </ErrorBoundary>
    );
  }

  const navItems: { id: AppView; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
    { id: 'deposit', label: 'Make Deposit', icon: PlusCircle },
    { id: 'withdraw', label: 'Withdraw', icon: ArrowUpRight },
    { id: 'history', label: 'Transactions', icon: History },
    { id: 'refunds', label: 'Refund Requests', icon: RotateCcw },
    { id: 'support', label: 'Support', icon: LifeBuoy },
    { id: 'security', label: 'Security & 2FA', icon: ShieldCheck },
    { id: 'policies', label: 'Policies & Terms', icon: FileText },
    ...(isAdmin ? [{ id: 'admin' as AppView, label: 'Admin Console', icon: ShieldAlert }] : []),
  ];

  const currentLabel = navItems.find((n) => n.id === view)?.label || 'Overview';

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 text-slate-900 flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-slate-950 text-slate-200 border-r border-slate-800 sticky top-0 h-screen">
          <div className="h-16 px-6 flex items-center justify-between border-b border-slate-800">
            <button
              type="button"
              onClick={() => handleNavigate('dashboard')}
              className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap"
            >
              Deposit Hub
            </button>
          </div>

          <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-800 space-y-3">
            <div className="px-2">
              <p className="text-xs font-medium text-white truncate">{userProfile.displayName}</p>
              <p className="text-[11px] text-slate-400 truncate">{userProfile.email}</p>
              <p className="text-[11px] text-blue-300 mt-1">Max $1,000 / week withdrawal</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setView('landing')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-slate-300 bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <Home className="w-3.5 h-3.5" />
                Home
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-slate-300 bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileNavOpen(false)} />
            <div className="relative w-64 max-w-[82vw] bg-slate-950 text-white h-full flex flex-col z-10">
              <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800">
                <span className="font-display text-lg font-bold tracking-tight">Deposit Hub</span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-2 rounded-lg text-slate-300 hover:bg-slate-800"
                  aria-label="Close navigation"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavigate(item.id)}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium ${
                        view === item.id ? 'bg-blue-700 text-white' : 'text-slate-300 hover:bg-slate-900'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
              <div className="p-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Workspace */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20 no-print">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden p-2 rounded-lg text-slate-700 hover:bg-slate-100"
                aria-label="Open menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-500 hidden sm:inline whitespace-nowrap">Deposit Hub</span>
                <span className="text-slate-300 hidden sm:inline">/</span>
                <span className="font-semibold text-slate-950 truncate">{currentLabel}</span>
              </div>
            </div>

            <div className="flex items-center gap-4 shrink-0">
              <span className="hidden sm:inline text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                Auto sign-out {Math.floor(idleSeconds / 60)}:{String(idleSeconds % 60).padStart(2, '0')}
              </span>
              {view !== 'deposit' && (
                <button
                  type="button"
                  onClick={() => handleNavigate('deposit')}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
                >
                  Make Deposit
                </button>
              )}
            </div>
          </header>

          {idleSeconds <= 60 && (
            <div className="bg-amber-50 border-b border-amber-200 px-6 py-2.5 text-xs text-amber-900 text-center no-print">
              For your security, your session will automatically sign out in {idleSeconds} second(s) due to inactivity.
            </div>
          )}

          <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
            {view === 'dashboard' && (
              <DashboardHomeView
                userProfile={userProfile}
                deposits={deposits}
                withdrawals={withdrawals}
                capabilities={capabilities}
                loading={dataLoading}
                onNavigate={handleNavigate}
                onViewReceipt={setReceiptDeposit}
              />
            )}

            {view === 'deposit' && (
              <DepositView
                userProfile={userProfile}
                emailVerified={firebaseUser.emailVerified}
                capabilities={capabilities}
                onResendVerification={handleResendVerification}
                onDepositUpdated={() => loadUserWorkspaceData(firebaseUser.uid)}
                onViewReceipt={setReceiptDeposit}
                onNavigate={handleNavigate}
              />
            )}

            {view === 'withdraw' && (
              <WithdrawView
                userProfile={userProfile}
                emailVerified={firebaseUser.emailVerified}
                capabilities={capabilities}
                deposits={deposits}
                withdrawals={withdrawals}
                onResendVerification={handleResendVerification}
                onWithdrawalUpdated={() => loadUserWorkspaceData(firebaseUser.uid)}
                onNavigate={handleNavigate}
              />
            )}

            {view === 'history' && (
              <HistoryView
                deposits={deposits}
                loading={dataLoading}
                onViewReceipt={setReceiptDeposit}
                onRequestRefund={(dep) => {
                  setPreselectedRefundDeposit(dep);
                  handleNavigate('refunds');
                }}
                onMakeDeposit={() => handleNavigate('deposit')}
              />
            )}

            {view === 'refunds' && (
              <RefundsSupportView
                mode="refunds"
                userProfile={userProfile}
                emailVerified={firebaseUser.emailVerified}
                deposits={deposits}
                refunds={refunds}
                tickets={tickets}
                preselectedDeposit={preselectedRefundDeposit}
                onClearPreselected={() => setPreselectedRefundDeposit(null)}
                onDataUpdated={() => loadUserWorkspaceData(firebaseUser.uid)}
              />
            )}

            {view === 'support' && (
              <RefundsSupportView
                mode="support"
                userProfile={userProfile}
                emailVerified={firebaseUser.emailVerified}
                deposits={deposits}
                refunds={refunds}
                tickets={tickets}
                preselectedDeposit={null}
                onClearPreselected={() => {}}
                onDataUpdated={() => loadUserWorkspaceData(firebaseUser.uid)}
              />
            )}

            {view === 'security' && (
              <SecurityView
                userProfile={userProfile}
                emailVerified={firebaseUser.emailVerified}
                idleSecondsRemaining={idleSeconds}
                onResendVerification={handleResendVerification}
                onRefreshProfile={refreshProfile}
                onProofIssued={(token) => setAdminProofToken(token)}
              />
            )}

            {view === 'policies' && <PoliciesView onNavigate={handleNavigate} />}

            {view === 'admin' && (
              <AdminDashboardView
                currentUser={userProfile}
                isAdmin={isAdmin}
                adminProofToken={adminProofToken}
                onAdminProofIssued={(token) => setAdminProofToken(token)}
                onViewReceipt={setReceiptDeposit}
                onNavigate={handleNavigate}
              />
            )}
          </main>
        </div>

        <ReceiptModal deposit={receiptDeposit} onClose={() => setReceiptDeposit(null)} />
      </div>
    </ErrorBoundary>
  );
}
