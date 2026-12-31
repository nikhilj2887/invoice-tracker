import { createClient } from '@supabase/supabase-js';
import type { Currency } from './currencies';
export type { Currency } from './currencies';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export interface Client {
  id: string;
  user_id: string;
  name: string;
  email: string | null;
  address: string | null;
  phone: string | null;
  archived_at: string | null;
  updated_at: string | null;
  created_at: string;
}

export interface CompanySettings {
  id: string;
  user_id: string;
  company_name: string;
  company_address: string;
  company_email: string;
  company_phone: string;
  logo_url: string | null;
  signature_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Invoice {
  id: string;
  user_id: string;
  invoice_number: string;
  client_id: string | null;
  invoice_date: string;
  due_date: string;
  subtotal: number;
  tax: number;
  total: number;
  status: 'Paid' | 'Pending' | 'Overdue';
  currency: Currency;
  payment_method: string | null;
  recorded_payment_total?: number;
  payment_legacy_paid?: boolean | null;
  notes: string | null;
  updated_at: string | null;
  created_at: string;
}

export interface InvoiceItem {
  id: string;
  invoice_id: string;
  line_position: number | null;
  description: string;
  quantity: number;
  price: number;
  total: number;
}

export interface InvoiceWithClient extends Invoice {
  client: Client | null;
}

export interface InvoiceWithDetails extends Invoice {
  client: Client | null;
  invoice_items: InvoiceItem[];
}

export interface InvoicePayment {
  id: string;
  invoice_id: string;
  currency: Currency;
  amount_applied: number;
  received_inr: number;
  bank_charges_inr: number;
  deductions_inr: number;
  receipt_date: string;
  reference: string;
  payment_method: 'Bank transfer' | 'Cash' | 'Card' | 'Other';
  notes: string;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
}
