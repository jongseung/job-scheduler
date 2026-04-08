import { NavLink, Outlet } from 'react-router-dom';
import { LayoutDashboard, Briefcase, GitMerge, ScrollText, Puzzle, KeyRound, Zap } from 'lucide-react';

const PRIMARY_NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/jobs', label: 'Jobs', icon: Briefcase },
  { to: '/workflows', label: 'Workflows', icon: GitMerge },
  { to: '/executions', label: 'Executions', icon: ScrollText },
];

const SECONDARY_NAV = [
  { to: '/plugins', label: 'Plugins', icon: Puzzle },
  { to: '/settings/env', label: 'Environment', icon: KeyRound },
];

export default function Layout() {
  return (
    <div style={{ display: 'flex', height: '100vh' }}>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="sidebar-brand-icon">
            <Zap size={16} />
          </div>
          <span className="sidebar-brand-text">JobScheduler</span>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          <div className="sidebar-section-label">Main</div>
          {PRIMARY_NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
            >
              <Icon />
              <span>{label}</span>
            </NavLink>
          ))}

          <div className="sidebar-section-label">Settings</div>
          {SECONDARY_NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
            >
              <Icon />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-version">v2.0.0 · Job Scheduler</div>
      </aside>

      <main className="main-content" role="main" style={{ flex: 1, overflow: 'auto' }}>
        <Outlet />
      </main>
    </div>
  );
}
