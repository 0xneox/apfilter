import Link from "next/link";
import {
  Bell,
  CreditCard,
  Database,
  History,
  Plug,
  PlusCircle,
  type LucideIcon,
} from "lucide-react";

interface FooterLink {
  href: string;
  label: string;
  icon: LucideIcon;
  external?: boolean;
}

interface ConsoleFooterProps {
  isAdmin: boolean;
  canManageWorkspace: boolean;
}

export function ConsoleFooter({ isAdmin, canManageWorkspace }: ConsoleFooterProps) {
  const links: FooterLink[] = [
    { href: "/console/scans", label: "Scan history", icon: History },
    ...(canManageWorkspace
      ? [{ href: "/console/scans/new", label: "New scan", icon: PlusCircle }]
      : []),
    { href: "/console/alerts", label: "Alerts", icon: Bell },
    ...(canManageWorkspace
      ? [{ href: "/console/billing", label: "Billing", icon: CreditCard }]
      : []),
    ...(isAdmin
      ? [
          { href: "/console/connectors", label: "Connectors", icon: Plug },
          { href: "/api/health", label: "Health API", icon: Database, external: true },
        ]
      : []),
  ];

  return (
    <footer className="mt-auto border-t border-slate-800/80 bg-slate-950/60">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
        <span className="text-xs font-medium text-slate-500">Apfilter</span>
        <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {links.map((link) => {
            const Icon = link.icon;
            return (
              <Link
                key={link.href}
                href={link.href}
                target={link.external ? "_blank" : undefined}
                rel={link.external ? "noreferrer" : undefined}
                className="inline-flex items-center gap-1.5 text-xs text-slate-400 transition hover:text-white"
              >
                <Icon className="h-3.5 w-3.5" />
                {link.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </footer>
  );
}
