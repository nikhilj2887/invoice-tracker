import { useState } from 'react';
import { AuthProvider } from './lib/AuthContext';
import { useAuth } from './lib/authState';
import SecurityGate from './components/SecurityGate';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import InvoiceList from './pages/InvoiceList';
import CreateInvoice from './pages/CreateInvoice';
import InvoiceDetail from './pages/InvoiceDetail';
import ClientManagement from './pages/ClientManagement';
import CompanySettings from './pages/CompanySettings';
import Auth from './pages/Auth';
import FinanceWorkspace from './pages/FinanceWorkspace';

type Page = 'dashboard' | 'invoices' | 'clients' | 'create' | 'invoice-detail' | 'settings' | 'expenses' | 'bank';

function AppContent() {
  const { user, loading } = useAuth();
  const [currentPage, setCurrentPage] = useState<Page>('dashboard');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [duplicateInvoiceId, setDuplicateInvoiceId] = useState<string | null>(null);

  function handleNavigate(page: 'dashboard' | 'invoices' | 'clients' | 'create' | 'settings' | 'expenses' | 'bank') {
    setCurrentPage(page);
    setSelectedInvoiceId(null);
    setEditingInvoiceId(null);
    setDuplicateInvoiceId(null);
  }

  function handleViewInvoice(invoiceId: string) {
    setSelectedInvoiceId(invoiceId);
    setEditingInvoiceId(null);
    setDuplicateInvoiceId(null);
    setCurrentPage('invoice-detail');
  }

  function handleEditInvoice(invoiceId: string) {
    setSelectedInvoiceId(invoiceId);
    setEditingInvoiceId(invoiceId);
    setDuplicateInvoiceId(null);
    setCurrentPage('create');
  }

  function handleDuplicateInvoice(invoiceId: string) {
    setSelectedInvoiceId(invoiceId);
    setEditingInvoiceId(null);
    setDuplicateInvoiceId(invoiceId);
    setCurrentPage('create');
  }

  function handleInvoiceCreated() {
    setCurrentPage('invoices');
    setSelectedInvoiceId(null);
    setEditingInvoiceId(null);
    setDuplicateInvoiceId(null);
  }

  function handleBackToInvoices() {
    setCurrentPage('invoices');
    setSelectedInvoiceId(null);
    setEditingInvoiceId(null);
    setDuplicateInvoiceId(null);
  }

  function handleBackToInvoiceDetail() {
    if (selectedInvoiceId) {
      setCurrentPage('invoice-detail');
    } else {
      setCurrentPage('invoices');
    }
    setEditingInvoiceId(null);
    setDuplicateInvoiceId(null);
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-gray-500">Loading...</div>
      </div>
    );
  }

  if (!user) {
    return <Auth onAuthSuccess={() => window.location.reload()} />;
  }

  return (
    <Layout currentPage={currentPage === 'invoice-detail' ? 'invoices' : currentPage} onNavigate={handleNavigate}>
      {currentPage === 'dashboard' && <Dashboard onViewInvoice={handleViewInvoice} onViewAll={() => handleNavigate("invoices")} onCreateInvoice={() => handleNavigate("create")} onExpenses={()=>handleNavigate("expenses")} onBank={()=>handleNavigate("bank")} />}
      {currentPage === 'invoices' && <InvoiceList onViewInvoice={handleViewInvoice} />}
      {currentPage === 'create' && (
        <CreateInvoice
          invoiceId={editingInvoiceId ?? undefined}
          duplicateFromId={duplicateInvoiceId ?? undefined}
          onSuccess={handleInvoiceCreated}
          onCancel={handleBackToInvoiceDetail}
        />
      )}
      {currentPage === 'invoice-detail' && selectedInvoiceId && (
        <InvoiceDetail
          invoiceId={selectedInvoiceId}
          onBack={handleBackToInvoices}
          onEdit={handleEditInvoice}
          onDuplicate={handleDuplicateInvoice}
        />
      )}
      {(currentPage === 'expenses' || currentPage === 'bank') && <FinanceWorkspace key={currentPage} mode={currentPage} onBank={()=>handleNavigate('bank')} onViewInvoice={handleViewInvoice}/>}
      {currentPage === 'clients' && <ClientManagement />}
      {currentPage === 'settings' && <CompanySettings />}
    </Layout>
  );
}

function App() {
  return (
    <AuthProvider>
      <SecurityGate><AppContent /></SecurityGate>
    </AuthProvider>
  );
}

export default App;
