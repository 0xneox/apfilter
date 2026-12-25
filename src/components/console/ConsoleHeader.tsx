"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Activity,
  Bot,
  Coins,
  FileSpreadsheet,
  ListChecks,
  LogOut,
  Menu,
  Search,
  Shield,
  Target,
  X,
  type LucideIcon,
} from "lucide-react";

interface NavLink {
  href: string;
  label: string;
  icon: LucideIcon;
  external?: boolean;
}

const PRIMARY_LINKS: NavLink[] = [
  { href: "/console", label: "Dashboard", icon: Activity },
  { href: "/console/discoveries", label: "Discoveries", icon: Search },
  { href: "/console/review", label: "Review", icon: ListChecks },
  { href: "/console/reports", label: "Reports", icon: FileSpreadsheet },
];

const WORKSPACE_LINKS: NavLink[] = [
  { href: "/console/agents", label: "Agents", icon: Bot },
];

const ADMIN_HEADER_LINKS: NavLink[] = [
  { href: "/console/target", label: "Target", icon: Target },
];

function NavLinkItem({
  link,
  onClick,
  block,
}: {
  link: NavLink;
  onClick?: () => void;
  block?: boolean;
}) {
  const Icon = link.icon;
  const className = block
    ? "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800/70 hover:text-white"
    : "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white";
  return (
    <Link
      href={link.href}
      onClick={onClick}
      target={link.external ? "_blank" : undefined}
      rel={link.external ? "noreferrer" : undefined}
      className={className}
    >
      <Icon className={block ? "h-4 w-4" : "h-3.5 w-3.5"} />
      {link.label}
    </Link>
  );
}

interface ConsoleHeaderProps {
  isAdmin: boolean;
  email: string;
  planLabel: string | null;
  planActive: boolean;
  workspaceLabel: string;
  canManageWorkspace: boolean;
}

export function ConsoleHeader({
  isAdmin,
  email,
  planLabel,
  planActive,
  workspaceLabel,
  canManageWorkspace,
}: ConsoleHeaderProps) {
  const [open, setOpen] = useState(false);
  const links = [
    ...PRIMARY_LINKS,
    ...(canManageWorkspace ? WORKSPACE_LINKS : []),
    ...(isAdmin ? ADMIN_HEADER_LINKS : []),
  ];

  return (
    <header className="border-b border-slate-800/80 bg-slate-950/80 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/console" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <Shield className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">Apfilter</div>
              <div className="text-[11px] text-slate-400">{workspaceLabel}</div>
            </div>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {links.map((link) => (
              <NavLinkItem key={link.href} link={link} />
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {planLabel && (
            <Link
              href="/console/billing"
              className={`hidden items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition sm:inline-flex ${
                planActive
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
              }`}
            >
              <Coins className="h-3.5 w-3.5" />
              {planLabel}
            </Link>
          )}
          <span className="hidden text-xs text-slate-400 lg:inline">{email}</span>
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls="console-mobile-nav"
            aria-label={open ? "Close navigation menu" : "Open navigation menu"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-700 bg-slate-900 text-slate-200 transition hover:bg-slate-800 md:hidden"
          >
            {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
          <form action="/api/auth/signout" method="post">
            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </form>
        </div>
      </div>

      {open && (
        <nav
          id="console-mobile-nav"
          className="border-t border-slate-800/80 bg-slate-950/95 md:hidden"
        >
          <div className="mx-auto flex max-w-7xl flex-col gap-1 px-4 py-3 sm:px-6">
            <div className="mb-1 px-1 text-[11px] text-slate-500">{email}</div>
            {links.map((link) => (
              <NavLinkItem key={link.href} link={link} block onClick={() => setOpen(false)} />
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
