import React from 'react';
import type { User } from 'firebase/auth';
import {
  Clock,
  FileDown,
  FolderOpen,
  LayoutDashboard,
  LayoutGrid,
  LogIn,
  LogOut,
  Settings,
  Wand2,
  X,
} from 'lucide-react';
import type { NavSection } from '../lib/types';

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  fileCount: number;
  outputCount: number;
  user: User | null;
  onSignIn: () => void;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: { id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'workspace', label: 'AI Workspace', icon: Wand2 },
  { id: 'files', label: 'My Files', icon: FolderOpen },
  { id: 'generated', label: 'Generated Documents', icon: FileDown },
  { id: 'activity', label: 'Recent Activity', icon: Clock },
  { id: 'templates', label: 'Templates', icon: LayoutGrid },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({
  active,
  onSelect,
  fileCount,
  outputCount,
  user,
  onSignIn,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-[256px] shrink-0">
      {/* Brand header */}
      <div className="px-5 h-16 flex items-center justify-between border-b border-slate-100">
        <button
          onClick={() => {
            onSelect('dashboard');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 cursor-pointer group"
        >
          <span className="w-8 h-8 rounded-xl omni-gradient-btn flex items-center justify-center shadow-sm shrink-0">
            <svg viewBox="0 0 24 24" className="w-4.5 h-4.5 text-white" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M12 3l7.5 4.3v8.7L12 20.3 4.5 16V7.3L12 3z" strokeLinejoin="round" />
              <path d="M12 8v8M8.5 10.5L12 8l3.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="font-display font-bold text-[16px] tracking-tight text-[#171923] whitespace-nowrap">
            OmniCreate AI
          </span>
        </button>
        <button
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 text-slate-500 hover:text-[#171923] rounded-lg cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation items */}
      <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          const count = item.id === 'files' ? fileCount : item.id === 'generated' ? outputCount : null;
          return (
            <button
              key={item.id}
              onClick={() => {
                onSelect(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-[13.5px] font-medium transition-all duration-150 cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-emerald-50/90 text-[#047857]'
                  : 'text-slate-600 hover:text-[#171923] hover:bg-slate-50'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#10B981]' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {count !== null && count > 0 && (
                <span
                  className={`text-xs tabular-nums shrink-0 ${
                    isActive ? 'text-[#047857] font-semibold' : 'text-slate-400'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Account section */}
      <div className="p-3.5 border-t border-slate-100">
        {user ? (
          <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-slate-50">
            <img
              src={user.photoURL || '/src/assets/images/avatar_workspace_user_1798567034314.jpg'}
              alt={user.displayName || 'User'}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover shrink-0 bg-emerald-100"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-[#171923] truncate">
                {user.displayName || 'Workspace User'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
            </div>
            <button
              onClick={onSignOut}
              title="Sign out"
              className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            onClick={onSignIn}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-[#6D28D9] bg-violet-50 hover:bg-violet-100 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogIn className="w-4 h-4" />
            Sign in with Google
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:flex h-screen sticky top-0 shrink-0">{sidebarContent}</aside>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-[#171923]/40 backdrop-blur-[2px] flex"
          onClick={onCloseMobile}
        >
          <div onClick={(e) => e.stopPropagation()}>{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
