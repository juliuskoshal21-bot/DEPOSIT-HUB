import { useMemo, useState } from 'react';
import { Search, Download, FileText, RotateCcw, CheckCircle2, Clock, XCircle } from 'lucide-react';
import type { DepositMethod, DepositRecord, DepositStatus } from '../types';
import { downloadCsv, formatDateTime, formatKes, methodLabel, statusLabel } from '../lib/format';

interface HistoryViewProps {
  deposits: DepositRecord[];
  loading: boolean;
  onViewReceipt: (deposit: DepositRecord) => void;
  onRequestRefund: (deposit: DepositRecord) => void;
  onMakeDeposit: () => void;
}

export function HistoryView({
  deposits,
  loading,
  onViewReceipt,
  onRequestRefund,
  onMakeDeposit,
}: HistoryViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | DepositStatus>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | DepositMethod>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deposits.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (methodFilter !== 'all' && d.method !== methodFilter) return false;
      if (!q) return true;
      return (
        d.txId.toLowerCase().includes(q) ||
        d.gatewayReference.toLowerCase().includes(q) ||
        (d.gatewayReceiptNumber || '').toLowerCase().includes(q) ||
        d.accountRefMasked.toLowerCase().includes(q) ||
        (d.description || '').toLowerCase().includes(q)
      );
    });
  }, [deposits, search, statusFilter, methodFilter]);

  function handleExport() {
    downloadCsv(
      `deposit-hub-history-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Transaction ID', 'Date', 'Amount (KES)', 'Method', 'Account Reference', 'Status', 'Gateway Receipt', 'Verification Mode'],
      filtered.map((d) => [
        d.txId,
        formatDateTime(d.createdAt),
        d.amountKes,
        methodLabel(d.method),
        d.accountRefMasked,
        statusLabel(d.status),
        d.gatewayReceiptNumber || '',
        d.verificationMode,
      ])
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">Transaction History</h1>
          <p className="text-sm text-slate-600 mt-1">
            Immutable deposit ledger with downloadable statements and digital receipts.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          disabled={filtered.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          Export CSV
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'verified', label: 'Verified' },
              { id: 'pending', label: 'Pending' },
              { id: 'failed', label: 'Failed' },
              { id: 'refund_requested', label: 'Refund Review' },
              { id: 'refunded', label: 'Refunded' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, receipt, or ref"
              className="pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 w-full sm:w-60 focus:border-blue-700 focus:outline-none"
            />
          </div>
          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as 'all' | DepositMethod)}
            aria-label="Filter by payment method"
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:border-blue-700 focus:outline-none"
          >
            <option value="all">All Methods</option>
            <option value="mpesa">M-Pesa</option>
            <option value="card">Card</option>
            <option value="bank">Bank Transfer</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-base font-semibold text-slate-900">
              {deposits.length === 0 ? 'No deposits recorded yet' : 'No matching transactions'}
            </p>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              {deposits.length === 0
                ? 'Initiate your first deposit to view server-verified receipts and ledger history here.'
                : 'Try adjusting your search text or status filters.'}
            </p>
            {deposits.length === 0 && (
              <button
                type="button"
                onClick={onMakeDeposit}
                className="mt-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors"
              >
                Make First Deposit
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">Transaction ID</th>
                  <th className="py-3 px-4 whitespace-nowrap">Date</th>
                  <th className="py-3 px-4 whitespace-nowrap">Method</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Amount</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                      {d.txId}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDateTime(d.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                      {methodLabel(d.method)} · {d.accountRefMasked}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {d.status === 'verified' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        ) : d.status === 'failed' ? (
                          <XCircle className="w-3.5 h-3.5 text-red-600" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-amber-600" />
                        )}
                        <span
                          className={
                            d.status === 'verified'
                              ? 'text-emerald-700'
                              : d.status === 'failed'
                                ? 'text-red-700'
                                : d.status === 'refunded'
                                  ? 'text-blue-700'
                                  : 'text-amber-700'
                          }
                        >
                          {statusLabel(d.status)}
                        </span>
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs font-medium text-slate-950 tabular-nums whitespace-nowrap">
                      {formatKes(d.amountKes)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onViewReceipt(d)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Receipt
                        </button>
                        {d.status === 'verified' && (
                          <button
                            type="button"
                            onClick={() => onRequestRefund(d)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md transition-colors"
                            title="Dispute duplicate or erroneous deposit"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Refund
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
