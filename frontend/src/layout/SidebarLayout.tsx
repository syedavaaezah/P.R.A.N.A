import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  House,
  CloudUpload,
  FlaskConical,
  Share2,
  ShieldPlus,
  Info,
  HeartPulse,
  Bell,
  LogOut,
  MoreHorizontal,
  ChevronDown,
  Lock,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { NotificationSettingsModal } from '../components/reminders/NotificationSettingsModal';
import { BottomSheet } from '../components/ui';
import { ThemeToggleButton } from '../lib/themeContext';

// Exact 6 sidebar labels and icons per 02_DESIGN_UI.md §3
const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/records', label: 'Upload Records', icon: CloudUpload },
  { to: '/labs', label: 'Lab Trends', icon: FlaskConical },
  { to: '/sharing', label: 'Sharing Links', icon: Share2 },
  { to: '/emergency', label: 'Emergency QR', icon: ShieldPlus },
  { to: '/about', label: 'About', icon: Info },
];

export function SidebarLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);

  const initials = (user?.full_name || 'P')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex bg-bg text-text">
      {/* Desktop Sidebar (240px, >= 1024px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 bg-surface border-r border-border no-print">
        <div className="px-5 py-5 flex items-center justify-between gap-2 border-b border-border/60">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-primary text-white flex items-center justify-center shadow-xs">
              <HeartPulse className="w-5 h-5" />
            </div>
            <span className="text-[19px] font-bold tracking-tight text-text">PRANA</span>
          </div>
          <ThemeToggleButton className="!px-2 !min-h-[34px]" />
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Main navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[14px] font-medium transition-colors min-h-[44px] ${
                  isActive
                    ? 'bg-primary-soft text-primary font-semibold'
                    : 'text-muted hover:text-text hover:bg-slate-50'
                }`
              }
            >
              <Icon className="w-[18px] h-[18px] shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        {/* Bottom user menu */}
        <div className="p-3 border-t border-border relative">
          {userMenuOpen && (
            <div className="mb-2 rounded-xl border border-border bg-surface shadow-lg p-1.5 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setUserMenuOpen(false);
                  setNotifOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium text-text hover:bg-slate-50 cursor-pointer min-h-[40px]"
              >
                <Bell className="w-4 h-4 text-muted" /> Notification settings
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] font-medium text-danger hover:bg-danger-soft cursor-pointer min-h-[40px]"
              >
                <LogOut className="w-4 h-4" /> Log out
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setUserMenuOpen((o) => !o)}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-slate-50 transition-colors cursor-pointer min-h-[44px]"
          >
            <div className="w-8 h-8 rounded-full bg-navy text-white text-[12px] font-semibold flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="flex-1 text-left min-w-0">
              <p className="text-[13px] font-semibold text-text truncate">{user?.full_name}</p>
              <p className="text-[11px] text-muted truncate">{user?.email}</p>
            </div>
            <ChevronDown className="w-4 h-4 text-muted shrink-0" />
          </button>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0 pb-20 lg:pb-0">
        {/* Top subtle security strip on mobile */}
        <header className="lg:hidden flex items-center justify-between px-4 py-3 bg-surface border-b border-border sticky top-0 z-30 no-print">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-primary text-white flex items-center justify-center">
              <HeartPulse className="w-4 h-4" />
            </div>
            <span className="text-[17px] font-bold text-text">PRANA</span>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggleButton className="!px-2 !min-h-[34px]" />
            <span className="inline-flex items-center gap-1 rounded-full bg-success-soft text-success px-2.5 py-1 text-[11px] font-medium">
              <Lock className="w-3 h-3" /> Encrypted
            </span>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1100px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <Outlet context={{ openNotifSettings: () => setNotifOpen(true) }} />
        </main>

        {/* Clean footer */}
        <footer className="max-w-[1100px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-4 border-t border-border/70 text-[12px] text-muted flex flex-wrap items-center justify-between gap-2 no-print">
          <span>
            PRANA · Personal Medical Timeline, Reminders &amp; Emergency QR
          </span>
          <NavLink to="/about" className="text-primary hover:underline">
            About &amp; Privacy
          </NavLink>
        </footer>
      </div>

      {/* Mobile bottom tab bar (< 1024px): 5 items per 02_DESIGN_UI.md §2 */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-surface border-t border-border grid grid-cols-5 h-16 no-print"
        aria-label="Mobile navigation"
      >
        {[
          { to: '/', label: 'Home', icon: House, end: true },
          { to: '/records', label: 'Upload', icon: CloudUpload },
          { to: '/labs', label: 'Labs', icon: FlaskConical },
          { to: '/emergency', label: 'Emergency', icon: ShieldPlus },
        ].map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                isActive ? 'text-primary' : 'text-muted'
              }`
            }
          >
            <Icon className="w-5 h-5" />
            <span>{label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          onClick={() => setMoreSheetOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted cursor-pointer"
        >
          <MoreHorizontal className="w-5 h-5" />
          <span>More</span>
        </button>
      </nav>

      <BottomSheet open={moreSheetOpen} onClose={() => setMoreSheetOpen(false)} title="More options">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => {
              setMoreSheetOpen(false);
              navigate('/sharing');
            }}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl hover:bg-slate-50 text-[15px] font-medium text-text cursor-pointer"
          >
            <Share2 className="w-5 h-5 text-primary" /> Sharing Links
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreSheetOpen(false);
              navigate('/about');
            }}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl hover:bg-slate-50 text-[15px] font-medium text-text cursor-pointer"
          >
            <Info className="w-5 h-5 text-primary" /> About
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreSheetOpen(false);
              setNotifOpen(true);
            }}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl hover:bg-slate-50 text-[15px] font-medium text-text cursor-pointer"
          >
            <Bell className="w-5 h-5 text-primary" /> Notification settings
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl hover:bg-danger-soft text-[15px] font-medium text-danger cursor-pointer"
          >
            <LogOut className="w-5 h-5" /> Log out
          </button>
        </div>
      </BottomSheet>

      <NotificationSettingsModal open={notifOpen} onClose={() => setNotifOpen(false)} />
    </div>
  );
}

export type LayoutContext = { openNotifSettings: () => void };
