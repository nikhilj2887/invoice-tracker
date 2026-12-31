import { useEffect, useState } from 'react';
import { Search, Eye } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { InvoiceSummary } from '../lib/analytics';
import { formatCurrency, formatDateShort, localDateKey } from '../lib/invoiceUtils';
import { fromMinorUnits, toMinorUnits } from '../lib/money';
import StatusBadge from '../components/StatusBadge';
import Input from '../components/Input';

interface InvoiceListProps {
  onViewInvoice: (invoiceId: string) => void;
}

export default function InvoiceList({ onViewInvoice }: InvoiceListProps) {
  const PAGE_SIZE = 25;
  const [invoices, setInvoices] = useState<InvoiceSummary[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Paid' | 'Pending' | 'Overdue' | 'Partial'>('All');
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const { data, error } = await supabase.rpc('list_invoice_page', {
          p_search: searchTerm,
          p_status: statusFilter,
          p_today: localDateKey(),
          p_offset: page * PAGE_SIZE,
          p_limit: PAGE_SIZE,
        });
        if (error) throw error;
        if (!alive) return;
        setInvoices(data.rows as InvoiceSummary[]);
        setTotal(Number(data.total));
        if (page > 0 && page * PAGE_SIZE >= Number(data.total)) setPage(Math.max(0, Math.ceil(Number(data.total) / PAGE_SIZE) - 1));
      } catch {
        if (alive) { setError('Unable to load invoices. Please retry.'); setInvoices([]); setTotal(0); }
      } finally {
        if (alive) setLoading(false);
      }
    }, 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [searchTerm, statusFilter, page, retry]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">Invoices</h1>
        <p className="text-gray-600 mt-1">Manage and track all your invoices</p>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-6">
        <div className="flex flex-col md:flex-row gap-4 mb-6">
          <div className="flex-1 min-w-0 relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" />
            <Input
              type="text"
              aria-label="Search invoices" placeholder="Search by invoice number or client name..."
              value={searchTerm}
              onChange={(e) => { setSearchTerm(e.target.value); setPage(0); }}
              className="pl-10 w-full"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {(['All', 'Paid', 'Pending', 'Overdue', 'Partial'] as const).map((status) => (
              <button
                key={status}
                aria-pressed={statusFilter === status}
                onClick={() => { setStatusFilter(status); setPage(0); }}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  statusFilter === status
                    ? 'bg-teal-700 text-white'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {status==='Partial'?'Partial':status}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px]">
            <thead className="bg-gray-50 border-y border-gray-200">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Invoice #</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Client</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Invoice Date</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Due Date</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Amount</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {loading ? <tr><td colSpan={7} className="p-8 text-center" role="status">Loading invoices…</td></tr> : error ? <tr><td colSpan={7} className="p-8 text-center text-red-700" role="alert">{error} <button className="underline" onClick={() => setRetry(n => n + 1)}>Retry</button></td></tr> : invoices.length > 0 ? (
                invoices.map((invoice) => (
                  <tr key={invoice.id} className="hover:bg-gray-50">
                    <td className="px-6 py-4 text-sm font-medium text-gray-900">
                      {invoice.invoice_number}
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-900">
                      {invoice.client?.name || 'N/A'}
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-600">
                      {formatDateShort(invoice.invoice_date)}
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-600">
                      {formatDateShort(invoice.due_date)}
                    </td>
                    <td className="px-6 py-4 text-sm font-medium text-gray-900">
                      {formatCurrency(invoice.total, invoice.currency)}
                    </td>
                    <td className="px-6 py-4 text-sm">
                      <StatusBadge status={invoice.status} />
                      {Number(invoice.recorded_payment_total??0)>0 && invoice.status!=='Paid'&&<div className="mt-1 text-xs text-slate-600">Partial · {formatCurrency(fromMinorUnits(toMinorUnits(invoice.total)-toMinorUnits(invoice.recorded_payment_total??0)),invoice.currency)} due</div>}
                      {invoice.status==='Paid' && Number(invoice.recorded_payment_total??0)<Number(invoice.total)&&<div className="mt-1 text-xs text-slate-600">Receipt not fully recorded</div>}
                    </td>
                    <td className="px-6 py-4 text-sm">
                      <button
                        onClick={() => onViewInvoice(invoice.id)}
                        className="text-blue-600 hover:text-blue-800 flex items-center"
                      >
                        <Eye className="h-4 w-4 mr-1" />
                        View
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="px-6 py-8 text-center text-gray-500">
                    No invoices found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!loading && !error && total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 gap-3 border-t mt-4 pt-4 text-sm">
            <span>{page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} of {total}</span>
            <div className="flex flex-wrap gap-2">
              <button disabled={page === 0} onClick={() => setPage(n => n - 1)} className="border rounded px-3 py-2 disabled:opacity-40">Previous</button>
              <button disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage(n => n + 1)} className="border rounded px-3 py-2 disabled:opacity-40">Next</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
