import React from 'react';
import { HeartPulse } from 'lucide-react';
import { ThemeToggleButton } from '../lib/themeContext';

export function PublicLayout({
  maxWidth = 'max-w-[480px]',
  children,
}: {
  maxWidth?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-bg text-text flex flex-col">
      <header className="bg-surface border-b border-border px-4 py-3 no-print">
        <div className={`${maxWidth} mx-auto flex items-center justify-between gap-3`}>
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary text-white flex items-center justify-center">
              <HeartPulse className="w-4 h-4" />
            </div>
            <span className="text-[16px] font-bold tracking-tight">PRANA</span>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="text-[11px] font-medium text-muted hidden sm:inline">Secure Health Record</span>
            <ThemeToggleButton className="!px-2 !min-h-[32px] !text-[12px]" />
          </div>
        </div>
      </header>
      <main className={`flex-1 w-full ${maxWidth} mx-auto px-4 py-4`}>{children}</main>
    </div>
  );
}
