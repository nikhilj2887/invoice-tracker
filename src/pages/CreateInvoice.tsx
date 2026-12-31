import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Save } from 'lucide-react';
import { supabase, Client, Currency, Invoice, InvoiceItem } from '../lib/supabase';
import { currencyOptions } from '../lib/currencies';
import { calculateLineTotal, calculateSubtotal, calculateTax, calculateTotal, formatCurrency, localDateKey } from '../lib/invoiceUtils';
import { validMoneyInput } from '../lib/money';
import { errorMessage } from '../lib/errors';
import Button from '../components/Button';
import Input from '../components/Input';
import Select from '../components/Select';
import Modal from '../components/Modal';

interface LineItem {
  description: string;
  quantity: number;
  price: number;
}

interface CreateInvoiceProps {
  onSuccess: () => void;
  onCancel?: () => void;
  invoiceId?: string;
  duplicateFromId?: string;
}

const blankItem = (): LineItem => ({ description: '', quantity: 1, price: 0 });
const blankClient = () => ({ name: '', email: '', address: '', phone: '' });
const defaultDueDate = () => {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return localDateKey(date);
};

export default function CreateInvoice({ onSuccess, onCancel, invoiceId, duplicateFromId }: CreateInvoiceProps) {
  const isEditMode = Boolean(invoiceId);
  const [clients, setClients] = useState<Client[]>([]);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(localDateKey());
  const [dueDate, setDueDate] = useState(defaultDueDate());
  const [currency, setCurrency] = useState<Currency>('USD');
  const [lineItems, setLineItems] = useState<LineItem[]>([blankItem()]);
  const [taxRate, setTaxRate] = useState(0);
  const [notes, setNotes] = useState('');
  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [showClientModal, setShowClientModal] = useState(false);
  const [clientSaving, setClientSaving] = useState(false);
  const [clientError, setClientError] = useState('');
  const [newClient, setNewClient] = useState(blankClient());
  const saving = useRef(false);
  const requestId = useRef<string | null>(null);
  const originalArchivedClient = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    setInitializing(true);
    setLoadError('');
    requestId.current = null;
    async function initialize() {
      try {
        const records: Client[] = [];
        for (let offset = 0; ; offset += 200) {
          const { data, error } = await supabase.from('clients').select('*')
            .order('name').order('id').range(offset, offset + 199);
          if (error) throw error;
          if (!alive) return;
          records.push(...(data as Client[]));
          if (data.length < 200) break;
        }
        if (!alive) return;
        setClients(records);
        if (invoiceId || duplicateFromId) {
          const { data, error } = await supabase.from('invoices').select('*, invoice_items(*)')
            .eq('id', invoiceId ?? duplicateFromId).single();
          if (error) throw error;
          if (!alive) return;
          const invoice = data as Invoice & { invoice_items: InvoiceItem[] };
          if (invoiceId && Number(invoice.recorded_payment_total ?? 0) > 0) throw new Error('This invoice has active recorded payments. Correct or void the receipts before editing.');
          originalArchivedClient.current = invoiceId ? invoice.client_id : null;
          setSelectedClientId(invoiceId || records.some(c=>c.id===invoice.client_id && !c.archived_at) ? invoice.client_id ?? '' : '');
          setInvoiceNumber(invoiceId ? invoice.invoice_number : '');
          setInvoiceDate(invoiceId ? invoice.invoice_date : localDateKey());
          setDueDate(invoiceId ? invoice.due_date : defaultDueDate());
          setCurrency(invoice.currency);
          setNotes(invoice.notes ?? '');
          setExpectedUpdatedAt(invoiceId ? invoice.updated_at ?? null : null);
          setTaxRate(invoice.subtotal > 0 ? (invoice.tax / invoice.subtotal) * 100 : 0);
          const items = [...(invoice.invoice_items ?? [])]
            .sort((a, b) => (a.line_position ?? 0) - (b.line_position ?? 0))
            .map(({ description, quantity, price }) => ({ description, quantity: Number(quantity), price: Number(price) }));
          setLineItems(items.length ? items : [blankItem()]);
        } else {
          originalArchivedClient.current = null;
          setInvoiceNumber('');
          setSelectedClientId('');
          setInvoiceDate(localDateKey());
          setDueDate(defaultDueDate());
          setCurrency('USD');
          setTaxRate(0);
          setNotes('');
          setLineItems([blankItem()]);
          setExpectedUpdatedAt(null);
        }
      } catch (error) {
        if (alive) setLoadError(errorMessage(error, 'Unable to load invoice form.'));
      } finally {
        if (alive) setInitializing(false);
      }
    }
    void initialize();
    return () => { alive = false; };
  }, [invoiceId, duplicateFromId]);

  function updateLineItem(index: number, field: keyof LineItem, value: string | number) {
    setLineItems(items => items.map((item, i) => i === index ? { ...item, [field]: value } : item));
  }

  function safeLineTotal(item: LineItem): number {
    try { return calculateLineTotal(item.quantity, item.price); } catch { return 0; }
  }

  let subtotal = 0, tax = 0, total = 0;
  let totalsValid = true;
  try {
    subtotal = calculateSubtotal(lineItems);
    tax = calculateTax(subtotal, taxRate);
    total = calculateTotal(subtotal, tax);
    totalsValid = total <= 99999999.99;
  } catch {
    totalsValid = false;
  }

  async function handleCreateClient() {
    if (clientSaving) return;
    if (!newClient.name.trim()) { setClientError('Enter a client name.'); return; }
    if (newClient.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newClient.email)) {
      setClientError('Enter a valid email address.'); return;
    }
    setClientSaving(true);
    setClientError('');
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error('Sign in to create a client.');
      const { data, error } = await supabase.from('clients')
        .insert([{ ...newClient, name: newClient.name.trim(), user_id: user.id }]).select().single();
      if (error) throw error;
      setClients(previous => [...previous, data as Client]);
      setSelectedClientId(data.id);
      setShowClientModal(false);
      setNewClient(blankClient());
    } catch (error) {
      setClientError(errorMessage(error, 'Failed to create client.'));
    } finally { setClientSaving(false); }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving.current || initializing || loadError) return;
    setFormError('');
    if (!selectedClientId) { setFormError('Please select a client.'); return; }
    if (!invoiceDate || !dueDate || dueDate < invoiceDate) {
      setFormError('Due date must be on or after invoice date.'); return;
    }
    if (lineItems.length > 500 || lineItems.some(item => !item.description.trim()
      || !validMoneyInput(item.quantity) || !validMoneyInput(item.price))) {
      setFormError('Enter a description and positive quantity and price (up to two decimals) for each item.'); return;
    }
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100 || !totalsValid) {
      setFormError('Check the tax percentage and invoice amount.'); return;
    }
    saving.current = true;
    setLoading(true);
    try {
      if (!invoiceId && !requestId.current) requestId.current = crypto.randomUUID();
      const { data, error } = await supabase.rpc('save_invoice_v2', {
        p_invoice_id: invoiceId ?? null,
        p_client_id: selectedClientId,
        p_invoice_date: invoiceDate,
        p_due_date: dueDate,
        p_currency: currency,
        p_tax_rate: taxRate,
        p_notes: notes,
        p_items: lineItems,
        p_expected_updated_at: expectedUpdatedAt,
        p_request_id: requestId.current,
      });
      if (error) throw error;
      if (!data?.id) throw new Error('Invoice was not confirmed saved.');
      alert(data.reused ? 'The original save request was already completed. No duplicate invoice was created.'
        : `Invoice ${data.invoice_number} ${isEditMode ? 'updated' : 'created'} successfully.`);
      onSuccess();
    } catch (error) {
      setFormError(errorMessage(error, 'Unable to save invoice. Retry the same request.'));
    } finally {
      saving.current = false;
      setLoading(false);
    }
  }

  if (initializing) return <div role="status" className="p-8 text-center text-gray-600">Loading invoice form…</div>;
  if (loadError) return <div role="alert" className="space-y-4 p-8 text-red-700">
    <p>{loadError}</p>
    {onCancel && <Button onClick={onCancel}>Go back</Button>}
  </div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          {isEditMode ? 'Edit Invoice' : duplicateFromId ? 'Duplicate Invoice' : 'Create Invoice'}
        </h1>
        <p className="text-gray-600 mt-1">
          {isEditMode ? 'Update invoice details and line items' : duplicateFromId ? 'Review copied client, currency, tax and line items. Dates and invoice number are new; payment history is not copied.' : 'Create a new invoice for your client'}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Input label="Invoice Number" value={invoiceNumber || "Assigned when saved"} disabled />
          <div className="flex gap-2 min-w-0">
            <div className="flex-1 min-w-0">
              <Select
                label="Client"
                value={selectedClientId}
                onChange={(e) => setSelectedClientId(e.target.value)}
                options={[
                  { value: '', label: 'Select a client' },
                  ...clients.filter(c => !c.archived_at || c.id === originalArchivedClient.current).map(c => ({ value: c.id, label: c.name + (c.archived_at ? " (archived)" : "") })),
                ]}
                required
              />
            </div>
            <div className="pt-6">
              <Button type="button" aria-label="Add client" onClick={() => setShowClientModal(true)}>
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <Input
            label="Invoice Date"
            type="date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
            required
          />
          <Input
            label="Due Date"
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            required
          />
          <Select
            label="Currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value as Currency)}
            options={currencyOptions}
            required
          />
        </div>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h3 className="text-lg font-semibold text-gray-900">Line Items</h3>
            <Button type="button" onClick={() => setLineItems(items => [...items, blankItem()])} disabled={lineItems.length >= 500} variant="secondary">
              <Plus className="h-4 w-4 mr-2" />
              Add Item
            </Button>
          </div>

          <div className="space-y-4">
            {lineItems.map((item, index) => (
              <div
  key={index}
  className="grid grid-cols-2 xl:grid-cols-12 gap-3 items-start rounded-lg border border-slate-200 p-3"
>
                <div className="col-span-2 xl:col-span-5 min-w-0">
                  <Input
                    label="Description" placeholder="Description"
                    value={item.description}
                    onChange={(e) => updateLineItem(index, 'description', e.target.value)}
                    required
                  />
                </div>
                <div className="col-span-1 xl:col-span-2 min-w-0">
                  <Input
                    type="number"
                    label="Quantity" placeholder="Qty"
                    value={item.quantity}
                    onChange={(e) => updateLineItem(index, 'quantity', Number(e.target.value))}
                    min="0.01"
                    max="99999999.99"
                    step="0.01"
                    required
                  />
                </div>
                <div className="col-span-1 xl:col-span-2 min-w-0">
                  <Input
                    type="number"
                    label="Unit price" placeholder="Price"
                    value={item.price}
                    onChange={(e) => updateLineItem(index, 'price', Number(e.target.value))}
                    min="0.01"
                    max="99999999.99"
                    step="0.01"
                    required
                  />
                </div>
                <div className="col-span-1 xl:col-span-2 min-w-0">
  <span className="block text-sm font-medium text-gray-700 mb-1">Line total</span>
  <div className="min-h-[40px] px-3 py-2 border border-slate-200 rounded-lg bg-slate-50 text-sm break-words text-gray-700">
    {formatCurrency(safeLineTotal(item), currency)}
  </div>
</div>
                <div className="col-span-1 xl:col-span-1 pt-7">
                  {lineItems.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setLineItems(items => items.filter((_, i) => i !== index))} aria-label={`Remove item ${index + 1}`}
                      className="text-red-600 hover:text-red-800"
                    >
                      <Trash2 className="h-5 w-5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="border-t pt-6">
          <div className="max-w-md ml-auto space-y-3 min-w-0">
            <div className="flex flex-wrap justify-between gap-2 text-gray-700">
              <span>Subtotal:</span>
              <span className="font-medium">{formatCurrency(subtotal, currency)}</span>
            </div>
            <div className="flex justify-between items-center text-gray-700">
              <span>Tax:</span>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  value={taxRate}
                  onChange={(e) => setTaxRate(Number(e.target.value))}
                  min="0"
                  max="100"
                  step="any"
                  className="w-20 text-right"
                  placeholder="0"
                />
                <span>%</span>
                <span className="font-medium w-24 text-right">{formatCurrency(tax, currency)}</span>
              </div>
            </div>
            <div className="flex justify-between text-lg font-bold text-gray-900 pt-3 border-t">
              <span>Total:</span>
              <span>{formatCurrency(total, currency)}</span>
            </div>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Notes</label>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
            placeholder="Payment instructions or additional notes..."
          />
        </div>

        {formError && <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-700">{formError}</p>}
        <div className="flex flex-wrap justify-end gap-3">
          {isEditMode && onCancel && (
            <Button type="button" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={loading || !totalsValid}>
            <Save className="h-4 w-4 mr-2" />
            {loading ? (isEditMode ? 'Saving...' : 'Creating...') : isEditMode ? 'Update Invoice' : 'Create Invoice'}
          </Button>
        </div>
      </form>

      <Modal
        isOpen={showClientModal}
        onClose={() => setShowClientModal(false)}
        title="Add New Client"
      >
        <div className="space-y-4">
          <Input
            label="Client Name"
            value={newClient.name}
            onChange={(e) => setNewClient({ ...newClient, name: e.target.value })}
            required
          />
          <Input
            label="Email"
            type="email"
            value={newClient.email}
            onChange={(e) => setNewClient({ ...newClient, email: e.target.value })}
          />
          <Input
            label="Address"
            value={newClient.address}
            onChange={(e) => setNewClient({ ...newClient, address: e.target.value })}
          />
          <Input
            label="Phone"
            value={newClient.phone}
            onChange={(e) => setNewClient({ ...newClient, phone: e.target.value })}
          />
          {clientError && <p role="alert" className="text-red-700">{clientError}</p>}
          <div className="flex flex-wrap justify-end gap-3 pt-4">
            <Button type="button" variant="secondary" onClick={() => setShowClientModal(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={handleCreateClient} disabled={clientSaving}>
              Add Client
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
