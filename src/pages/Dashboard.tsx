import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, CalendarClock, CheckCircle2, CircleDollarSign, FileText, RefreshCw, Plus, AlertCircle, Wallet, ChevronRight } from 'lucide-react';
import { loadDashboardInvoices, type InvoiceSummary } from '../lib/analytics';
import { ALL_CLIENTS, currencyBreakdown, dashboardClients, dashboardMetrics, filterDashboard, periodRange, type Period } from '../lib/dashboardMetrics';
import { currencyOptions, formatCurrency, type Currency } from '../lib/currencies';
import { localDateKey } from '../lib/invoiceUtils';
import { errorMessage } from '../lib/errors';
import Button from '../components/Button';
import Select from '../components/Select';
import Input from '../components/Input';
import StatusBadge from '../components/StatusBadge';
import CollectionsPanel from '../components/CollectionsPanel';
import CompanyCashPanel from '../components/CompanyCashPanel';
import { useCashbook } from '../lib/cashbook';
import { loadReceiptSummaries, type ReceiptSummary } from '../lib/payments';
import { fromMinorUnits, toMinorUnits } from '../lib/money';

interface DashboardProps {
  onViewInvoice: (id: string) => void;
  onViewAll: () => void;
  onCreateInvoice: () => void;
  onExpenses: () => void;
  onBank: () => void;
}
const periods = [
  { value: 'month', label: 'This month' }, { value: 'quarter', label: 'This quarter' },
  { value: 'fy', label: 'Financial year (Apr–Mar)' }, { value: 'all', label: 'All time' },
  { value: 'custom', label: 'Custom range' },
];
const dateLabel = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const plural = (n: number, word = 'invoice') => `${n} ${word}${n === 1 ? '' : 's'}`;
function Panel({ title, description, children, action }: { title: string; description?: string; children: ReactNode; action?: ReactNode }) {
  return <section className="dashboard-panel"><div className="panel-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>{children}</section>;
}
function Empty({ children }: { children: ReactNode }) { return <p className="empty-state">{children}</p>; }

export default function Dashboard({ onViewInvoice, onViewAll, onCreateInvoice, onExpenses, onBank }: DashboardProps) {
  const [invoices, setInvoices] = useState<InvoiceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [receipts,setReceipts] = useState<ReceiptSummary[]>([]);
  const [receiptLoading,setReceiptLoading] = useState(true);
  const [receiptError,setReceiptError] = useState('');
  const [receiptRevision,setReceiptRevision] = useState(0);
  const cashbook=useCashbook(revision);
  const [currencyChoice, setCurrencyChoice] = useState<Currency | null>(null);
  const [period, setPeriod] = useState<Period>('month');
  const [client, setClient] = useState(ALL_CLIENTS);
  const [custom, setCustom] = useState({ start: localDateKey().slice(0, 7) + '-01', end: localDateKey() });
  const today = localDateKey();

  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    loadDashboardInvoices().then(rows => { if (alive) setInvoices(rows); })
      .catch(e => { if (alive) setError(errorMessage(e, 'Unable to load dashboard.')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [revision]);


  useEffect(()=>{
    let alive=true;setReceiptLoading(true);setReceiptError('');
    loadReceiptSummaries().then(rows=>{if(alive)setReceipts(rows);})
      .catch(()=>{if(alive)setReceiptError('Actual collections unavailable. Verify the payment migration and connection in UAT.');})
      .finally(()=>{if(alive)setReceiptLoading(false);});
    return ()=>{alive=false;};
  },[revision,receiptRevision]);

  const range = periodRange(period, today, custom);
  const clientOptions = useMemo(() => dashboardClients(invoices), [invoices]);
  const activeClient = client === ALL_CLIENTS || clientOptions.some(c => c.value === client) ? client : ALL_CLIENTS;
  const filtered = range ? filterDashboard(invoices, range, activeClient) : [];
  const availableCurrencies = [...new Set(invoices.map(i => i.currency))].sort();
  const currency = currencyChoice ?? (availableCurrencies.includes('INR') ? 'INR' : availableCurrencies[0] ?? 'INR');
  const breakdown = currencyBreakdown(filtered, today);
  const metrics = range ? dashboardMetrics(filtered, currency, range, today) : null;
  const maximum = (metrics?.trend.rows ?? []).reduce((max, r) => Math.max(max, Math.abs(r.billed), Math.abs(r.paid)), 1);
  const signed = metrics?.trend.rows.some(r => r.billed < 0 || r.paid < 0) ?? false;
  const fmt = (n: number) => formatCurrency(n, currency);
  const refresh = () => setRevision(r => r + 1);
  function reset() { setPeriod('month'); setClient(ALL_CLIENTS); setCurrencyChoice(null); }

  function invoiceRows(rows: InvoiceSummary[], due = false) {
    return rows.length ? <div className="dashboard-invoice-rows">{rows.map(i => <button className="dashboard-invoice-row" key={i.id} onClick={() => onViewInvoice(i.id)} aria-label={`View invoice ${i.invoice_number}`}>
      <span className="invoice-row-icon"><FileText size={18} aria-hidden="true" /></span>
      <span className="invoice-row-description"><strong>{i.invoice_number}</strong><small>{i.client?.name ?? 'Unknown client'} · {dateLabel(due ? i.due_date : i.invoice_date)}</small></span>
      <span className="invoice-row-end"><strong>{fmt(due ? fromMinorUnits(toMinorUnits(i.total)-toMinorUnits(i.recorded_payment_total??0)) : i.total)}</strong><StatusBadge status={i.status} /></span><ChevronRight size={16} className="row-chevron" aria-hidden="true" />
    </button>)}</div> : <Empty>{due ? 'No unpaid invoices due in the next 30 days within this selection.' : 'No matching invoices yet.'}</Empty>;
  }

  return <div className="dashboard">
    <div className="page-heading"><div><h1>Dashboard</h1><p>Monitor billing, invoice status and upcoming payments.</p></div>
      <div className="page-actions"><Button variant="secondary" onClick={refresh} disabled={loading}><RefreshCw size={16} /> Refresh</Button><Button onClick={onCreateInvoice}><Plus size={18} /> New invoice</Button></div>
    </div>
    <div className="dashboard-filters">
      <Select label="Period" value={period} options={periods} onChange={e => setPeriod(e.target.value as Period)} />
      <Select label="Currency" value={currency} options={currencyOptions} onChange={e => setCurrencyChoice(e.target.value as Currency)} />
      <Select label="Client" value={activeClient} options={[{ value: ALL_CLIENTS, label: 'All clients' }, ...clientOptions]} onChange={e => setClient(e.target.value)} />
      <Button variant="secondary" onClick={reset}>Reset filters</Button>
      {period === 'custom' && <div className="custom-date-fields"><Input label="From date" type="date" value={custom.start} onChange={e => setCustom(v => ({ ...v, start: e.target.value }))} /><Input label="To date" type="date" value={custom.end} onChange={e => setCustom(v => ({ ...v, end: e.target.value }))} /></div>}
    </div>
    {loading ? <div className="dashboard-panel loading-message" role="status">Loading dashboard…</div> : error ? <div className="dashboard-panel" role="alert"><p className="text-red-700 mb-4">{error}</p><Button onClick={refresh}>Retry</Button></div> : !range || !metrics ? <div className="dashboard-panel text-red-700" role="alert">Enter a valid date range. The end date must be on or after the start date.</div> : <>
      <CollectionsPanel receipts={receipts} invoices={invoices} range={range} client={activeClient} loading={receiptLoading} error={receiptError} onRetry={()=>setReceiptRevision(r=>r+1)} onViewInvoice={onViewInvoice}/>
      <CompanyCashPanel data={cashbook.data} receipts={receipts} range={range} loading={cashbook.loading||receiptLoading} error={cashbook.error||receiptError} onRetry={()=>{cashbook.refresh();setReceiptRevision(r=>r+1);}} onExpenses={onExpenses} onBank={onBank}/>
      <div className="dashboard-scope"><span><CalendarClock size={17} aria-hidden="true" /> {range.start ? `${dateLabel(range.start)} – ${dateLabel(range.end)}` : 'All invoice dates'} · {currency}</span><span>{plural(metrics.count)} · {activeClient === ALL_CLIENTS ? 'All clients' : clientOptions.find(c => c.value === activeClient)?.label}</span></div>
      <div className="kpi-grid">
        {[
          { title: 'Total invoiced', value: metrics.billed, note: plural(metrics.count), icon: FileText, tone: 'blue' },
          { title: 'Marked paid', value: metrics.paid, note: plural(metrics.paidCount, 'paid invoice'), icon: CheckCircle2, tone: 'green' },
          { title: 'Outstanding', value: metrics.outstanding, note: plural(metrics.pendingCount + metrics.overdueCount, 'unpaid invoice'), icon: Wallet, tone: 'amber' },
          { title: 'Overdue', value: metrics.overdue, note: plural(metrics.overdueCount, 'overdue invoice'), icon: AlertCircle, tone: 'red' },
        ].map(({ title, value, note, icon: Icon, tone }) => <section className="kpi-card" key={title} aria-label={title}><div className="kpi-top"><span>{title}</span><span className={`kpi-icon ${tone}`}><Icon size={20} aria-hidden="true" /></span></div><strong className="kpi-value">{fmt(value)}</strong><span className="kpi-note">{note}</span></section>)}
      </div>
      <div className="data-note"><CircleDollarSign size={18} aria-hidden="true" /><p>Invoice metrics below use original currency and invoice date. Marked paid is invoice status, not actual bank receipts. Outstanding excludes recorded partial settlements and includes overdue. Actual INR collections above use receipt date.</p></div>
      <div className="dashboard-grid main-charts">
        <Panel title="Billing trend" description={`${currency} · grouped by ${metrics.trend.grouping}`}>
          {!metrics.count ? <Empty>No invoices match this selection.</Empty> : <>
            <div className="chart-legend"><span><i className="billed-color" /> Invoiced</span><span><i className="paid-color" /> Marked paid</span></div>
            <div className="trend-visual">
              <div className="trend-axis" aria-hidden="true">
                <span>{new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(maximum)}</span>
                <span>{signed ? '0' : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(maximum / 2)}</span>
                <span>{signed ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(-maximum) : '0'}</span>
              </div>
              <div className="trend-scroll">
              <div className="trend-chart" style={{ gridTemplateColumns: `repeat(${metrics.trend.rows.length}, minmax(48px, 1fr))` }}>
                {metrics.trend.rows.map(row => {
                  return <div className="trend-column" key={row.label}>
                    <div className={`bar-plot ${signed ? 'signed' : ''}`} aria-hidden="true">
                      {([['billed', row.billed], ['paid', row.paid]] as const).map(([key, amount]) => <div className="bar-slot" key={key} title={`${key === "billed" ? "Invoiced" : "Marked paid"}: ${fmt(amount)}`}><i className={`${key}-color ${amount < 0 ? 'negative' : ''}`} style={{ height: `${Math.abs(amount) / maximum * (signed ? 50 : 100)}%` }} /></div>)}
                    </div>
                    <span className="trend-label">{row.label}</span>
                  </div>;
                })}
              </div>
              </div>
            </div>
            <details className="chart-values"><summary>View exact chart values</summary><div className="table-scroll"><table className="finance-table"><thead><tr><th>Period</th><th>Invoiced</th><th>Marked paid</th></tr></thead><tbody>{metrics.trend.rows.map(row => <tr key={row.label}><td>{row.label}</td><td>{fmt(row.billed)}</td><td>{fmt(row.paid)}</td></tr>)}</tbody></table></div></details>
          </>}
        </Panel>
        <Panel title="Invoice status" description="Number of invoices in selection">
          <div className="status-total"><strong>{metrics.count}</strong><span>Total invoices</span></div>
          {metrics.count > 0 && <div className="status-track" aria-hidden="true">{[['paid', metrics.paidCount], ['pending', metrics.pendingCount], ['overdue', metrics.overdueCount]].map(([status, count]) => <i key={status} className={`status-${status}`} style={{ width: `${Number(count) / metrics.count * 100}%` }} />)}</div>}
          <div className="status-legend">{([{ label: 'Paid', n: metrics.paidCount, value: metrics.paid }, { label: 'Pending', n: metrics.pendingCount, value: metrics.pending }, { label: 'Overdue', n: metrics.overdueCount, value: metrics.overdue }] as const).map(s => <div className="status-line" key={s.label}><StatusBadge status={s.label} /><strong>{s.n}</strong><span>{fmt(s.value)}</span></div>)}</div>
        </Panel>
      </div>
      <Panel title="Currency breakdown" description="All original currencies · selected period and client">
        {breakdown.length ? <div className="table-scroll"><table className="finance-table"><thead><tr><th>Currency</th><th>Invoices</th><th>Invoiced</th><th>Marked paid</th><th>Recorded settlement</th><th>Outstanding</th><th>Overdue</th></tr></thead><tbody>{breakdown.map(row => <tr key={row.currency} className={row.currency === currency ? 'selected-currency' : ''}><td><button className="currency-link" aria-label={`Show ${row.currency} dashboard`} aria-pressed={row.currency === currency} onClick={() => setCurrencyChoice(row.currency)}>{row.currency} <ArrowRight size={14} /></button></td><td>{row.count}</td>{([row.billed, row.paid, row.applied, row.outstanding, row.overdue]).map((v, index) => <td key={index}>{formatCurrency(v, row.currency)}</td>)}</tr>)}</tbody></table></div> : <Empty>No currency totals for this period and client.</Empty>}
      </Panel>
      <Panel title="Client billing summary" description={`Invoice-date selection · ${currency}`}>
        {metrics.clientSummary.length ? <div className="table-scroll"><table className="finance-table"><thead><tr><th>Client</th><th>Invoiced</th><th>Marked paid</th><th>Recorded settlement</th><th>Outstanding</th></tr></thead><tbody>{metrics.clientSummary.map(c=><tr key={c.id}><td className="whitespace-normal">{c.name}</td>{[c.billed,c.paid,c.applied,c.outstanding].map((n,index)=><td key={index}>{fmt(n)}</td>)}</tr>)}</tbody></table></div>:<Empty>No matching client billing data.</Empty>}
      </Panel>
      <div className="dashboard-grid">
        <Panel title="Receivables aging" description="Unpaid invoices · days past due as of today">
          <div className="aging-list">{metrics.aging.map(b => <div className="aging-row" key={b.label}><div><strong>{b.label}</strong><small>{plural(b.count)}</small></div><div className="aging-track"><i style={{ width: `${Math.abs(b.amount) / Math.max(1, ...metrics.aging.map(x => Math.abs(x.amount))) * 100}%` }} /></div><strong>{fmt(b.amount)}</strong></div>)}</div>
        </Panel>
        <Panel title="Top clients" description="Top 5 by marked paid invoice value">
          {metrics.topClients.length ? <div className="client-ranking">{metrics.topClients.map(c => <div className="ranking-row" key={c.id}><div><strong>{c.name}</strong><span>{fmt(c.paid)}</span></div><div className="ranking-track"><i style={{ width: `${Math.abs(c.paid) / Math.max(1, ...metrics.topClients.map(x => Math.abs(x.paid))) * 100}%` }} /></div></div>)}</div> : <Empty>No marked paid invoices for this selection.</Empty>}
        </Panel>
      </div>
      <div className="dashboard-grid">
        <Panel title="Recent invoices" description="Most recently created · within selection" action={<button className="text-link" onClick={onViewAll}>All invoices <ArrowRight size={15} /></button>}>{invoiceRows(metrics.recent)}</Panel>
        <Panel title="Upcoming due" description={`Next 30 days · ${plural(metrics.upcomingCount)}${metrics.upcomingCount > 5 ? ' (first 5)' : ''}`}>{invoiceRows(metrics.upcoming, true)}</Panel>
      </div>
    </>}
  </div>;
}
