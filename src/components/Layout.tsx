import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LayoutDashboard, FileText, Users, Receipt, Settings, LogOut, Plus, Menu, X, PanelLeftClose, PanelLeftOpen, Landmark, Wallet } from 'lucide-react';
import { signOut } from '../lib/auth';

type Page = 'dashboard' | 'invoices' | 'clients' | 'create' | 'settings' | 'expenses' | 'bank';
interface LayoutProps {
  children: ReactNode;
  currentPage: Page;
  onNavigate: (page: Page) => void;
}

const navItems = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'invoices', label: 'Invoices', icon: FileText },
  { id: 'create', label: 'Create Invoice', icon: Plus },
  { id: 'expenses', label: 'Expenses', icon: Wallet },
  { id: 'bank', label: 'Bank Accounts', icon: Landmark },
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'settings', label: 'Settings', icon: Settings },
] as const;

export default function Layout({ children, currentPage, onNavigate }: LayoutProps) {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('rapidnest-sidebar-collapsed') === 'true'; } catch { return false; }
  });
  const drawer = useRef<HTMLDialogElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    function closeAtDesktop() { if (query.matches && drawer.current?.open) drawer.current.close(); }
    query.addEventListener('change', closeAtDesktop);
    return () => query.removeEventListener('change', closeAtDesktop);
  }, []);

  function toggleSidebar() {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem('rapidnest-sidebar-collapsed', String(next)); } catch { /* optional preference */ }
  }

  function navigate(page: Page) {
    drawer.current?.close();
    onNavigate(page);
    window.scrollTo(0, 0);
  }
  async function handleSignOut() {
    if (confirm('Are you sure you want to sign out?')) {
      try { await signOut(); window.location.reload(); } catch { alert('Unable to sign out. Please retry.'); }
    }
  }

  function navigation(compact: boolean) {
    return <>
      <div className="workspace-brand">
        <span className="brand-mark"><Receipt size={24} aria-hidden="true" /></span>
        {!compact && <div><div className="brand-name">RapidNest</div><div className="brand-caption">Finance Tracker</div></div>}
      </div>
      <nav aria-label="Main navigation" className="workspace-nav">
        {navItems.map(({ id, label, icon: Icon }) => <button type="button" key={id}
          aria-current={currentPage === id ? 'page' : undefined} aria-label={label} title={compact ? label : undefined}
          className={`workspace-link ${currentPage === id ? 'active' : ''} ${id === 'create' ? 'create-link' : ''}`}
          onClick={() => navigate(id)}>
          <Icon size={19} aria-hidden="true" />{!compact && <span>{label}</span>}
        </button>)}
      </nav>
      <div className="workspace-bottom">
        <button type="button" onClick={handleSignOut} aria-label="Sign Out" title={compact ? 'Sign Out' : undefined} className="workspace-link"><LogOut size={19} aria-hidden="true" />{!compact && <span>Sign Out</span>}</button>
      </div>
    </>;
  }

  return <div className={`workspace ${collapsed ? 'sidebar-collapsed' : ''}`}>
    <a href="#main-content" className="skip-link">Skip to content</a>
    <aside className="workspace-sidebar">
      {navigation(collapsed)}
    </aside>
    <dialog ref={drawer} className="mobile-drawer" aria-label="Navigation" onClick={e => {
      if (e.target === e.currentTarget) e.currentTarget.close();
    }} onClose={() => menuButton.current?.focus()}>
      <div className="drawer-content">
        <button className="drawer-close" aria-label="Close navigation" onClick={() => drawer.current?.close()}><X size={22} /></button>
        {navigation(false)}
      </div>
    </dialog>
    <div className="workspace-body">
      <header className="workspace-header">
        <button ref={menuButton} type="button" className="mobile-menu icon-button" aria-label="Open navigation" onClick={() => drawer.current?.showModal()}><Menu size={23} /></button>
        <button type="button" className="desktop-toggle icon-button" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} onClick={toggleSidebar}>{collapsed ? <PanelLeftOpen size={21} /> : <PanelLeftClose size={21} />}</button>
        <div className="header-location"><span>RapidNest</span><span className="header-divider">/</span><strong>{navItems.find(i => i.id === currentPage)?.label}</strong></div>
        <div className="header-account"><span className="account-avatar" aria-hidden="true">RN</span><span>Company workspace</span></div>
      </header>
      <main id="main-content" tabIndex={-1} className="workspace-main">{children}</main>
    </div>
  </div>;
}
