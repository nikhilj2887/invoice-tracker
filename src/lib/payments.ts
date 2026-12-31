import { supabase, type InvoicePayment } from './supabase';

export type ReceiptSummary = Pick<InvoicePayment, 'id' | 'invoice_id' | 'currency' | 'amount_applied' | 'received_inr' | 'bank_charges_inr' | 'deductions_inr' | 'receipt_date' | 'voided_at'>;

export async function loadReceiptSummaries(): Promise<ReceiptSummary[]> {
  const rows: ReceiptSummary[] = [];
  for (let offset = 0; ; offset += 200) {
    const { data, error } = await supabase.from('invoice_payments')
      .select('id, invoice_id, currency, amount_applied, received_inr, bank_charges_inr, deductions_inr, receipt_date, voided_at')
      .is('voided_at', null).order('receipt_date', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 199);
    if (error) throw error;
    rows.push(...(data as ReceiptSummary[]));
    if (data.length < 200) return rows;
  }
}

export async function loadInvoicePayments(invoiceId: string): Promise<InvoicePayment[]> {
  const rows: InvoicePayment[] = [];
  for (let offset = 0; ; offset += 200) {
    const { data, error } = await supabase.from('invoice_payments').select('*').eq('invoice_id', invoiceId)
      .order('receipt_date', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 199);
    if (error) throw error;
    rows.push(...(data as InvoicePayment[]));
    if (data.length < 200) return rows;
  }
}
