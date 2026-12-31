import React, { useEffect, useState } from 'react';
import { Plus, CreditCard as Edit, Archive, RotateCcw } from 'lucide-react';
import { supabase, Client } from '../lib/supabase';
import Button from '../components/Button';
import Input from '../components/Input';
import Modal from '../components/Modal';

export default function ClientManagement() {
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);

  const [formData, setFormData] = useState({
    name: '',
    email: '',
    address: '',
    phone: '',
  });

  useEffect(() => {
    loadClients();
  }, []);

  async function loadClients() {
    setLoading(true);
    try {
      setError('');
      const records: Client[] = [];
      for (let offset = 0; ; offset += 200) {
        const { data, error } = await supabase.from('clients').select('*')
          .order('name').order('id').range(offset, offset + 199);
        if (error) throw error;
        records.push(...(data as Client[]));
        if (data.length < 200) break;
      }
      setClients(records);
    } catch {
      setError('Unable to load clients. Please retry.');
    } finally {
      setLoading(false);
    }
  }

  function openCreateModal() {
    setEditingClient(null);
    setFormData({ name: '', email: '', address: '', phone: '' });
    setShowModal(true);
  }

  function openEditModal(client: Client) {
    setEditingClient(client);
    setFormData({
      name: client.name,
      email: client.email || '',
      address: client.address || '',
      phone: client.phone || '',
    });
    setShowModal(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !formData.name.trim()) return;
    setSaving(true);
    setError('');
    try {
      if (editingClient) {
        const { error } = await supabase
          .from('clients')
          .update({ ...formData, name: formData.name.trim() })
          .eq('id', editingClient.id).select('id').single();

        if (error) throw error;
        alert('Client updated successfully!');
      } else {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        const { error } = await supabase
          .from('clients')
          .insert([{ ...formData, name: formData.name.trim(), user_id: user.id }]).select('id').single();

        if (error) throw error;
        alert('Client created successfully!');
      }

      setShowModal(false);
      loadClients();
    } catch (error) {
      console.error('Error saving client:', error);
      alert('Failed to save client');
    } finally { setSaving(false); }
  }

  async function handleArchive(client: Client) {
    if (saving) return;
    const restore = Boolean(client.archived_at);
    if (!confirm(restore ? 'Restore this client for future invoices?' :
      'Archive this client? Existing invoices will remain available.')) return;
    setSaving(true);
    setError('');
    try {
      const { error } = await supabase.from('clients')
        .update({ archived_at: restore ? null : new Date().toISOString() })
        .eq('id', client.id).select('id').single();
      if (error) throw error;
      await loadClients();
    } catch {
      setError('Unable to update client. No invoices were deleted.');
    } finally { setSaving(false); }
  }

  const visibleClients = clients.filter(client => showArchived ? Boolean(client.archived_at) : !client.archived_at);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">Loading clients...</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">Clients</h1>
          <p className="text-gray-600 mt-1">Manage your client information</p>
        </div>
        <Button onClick={openCreateModal}>
          <Plus className="h-4 w-4 mr-2" />
          Add Client
        </Button>
      </div>

      {error && <div role="alert" className="rounded bg-red-50 p-3 text-red-700">{error} <button className="underline" onClick={loadClients}>Retry</button></div>}
      <div className="flex flex-wrap gap-2">
        <Button variant={showArchived ? 'secondary' : 'primary'} onClick={() => setShowArchived(false)}>Active clients</Button>
        <Button variant={showArchived ? 'primary' : 'secondary'} onClick={() => setShowArchived(true)}>Archived clients</Button>
      </div>
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead className="bg-gray-50 border-y border-gray-200">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Name</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Email</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Phone</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Address</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {visibleClients.length > 0 ? (
                visibleClients.map((client) => (
                  <tr key={client.id} className="hover:bg-gray-50">
                    <td className="px-6 py-4 text-sm font-medium text-gray-900">{client.name}</td>
                    <td className="px-6 py-4 text-sm text-gray-600">{client.email || '-'}</td>
                    <td className="px-6 py-4 text-sm text-gray-600">{client.phone || '-'}</td>
                    <td className="px-6 py-4 text-sm text-gray-600">{client.address || '-'}</td>
                    <td className="px-6 py-4 text-sm">
                      <div className="flex flex-wrap gap-2">
                        <button
                          aria-label={`Edit client ${client.name}`} onClick={() => openEditModal(client)}
                          className="text-blue-600 hover:text-blue-800"
                        >
                          <Edit className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => handleArchive(client)} disabled={saving}
                          aria-label={client.archived_at ? "Restore client" : "Archive client"}
                          className="text-gray-600 hover:text-gray-900"
                        >
                          {client.archived_at ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-gray-500">
                    {showArchived ? "No archived clients." : "No active clients found."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        title={editingClient ? 'Edit Client' : 'Add New Client'}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Client Name"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            required
          />
          <Input
            label="Email"
            type="email"
            value={formData.email}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
          />
          <Input
            label="Phone"
            value={formData.phone}
            onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
          />
          <Input
            label="Address"
            value={formData.address}
            onChange={(e) => setFormData({ ...formData, address: e.target.value })}
          />
          <div className="flex justify-end gap-4 pt-4">
            <Button type="button" variant="secondary" onClick={() => setShowModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {editingClient ? 'Update Client' : 'Add Client'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
