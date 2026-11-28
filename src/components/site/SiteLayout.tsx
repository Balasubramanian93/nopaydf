import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Logo } from "./Logo";

const nav = [
  { to: "/tools", label: "Tools" },
  { to: "/send", label: "Get signatures" },
  { to: "/workflows", label: "Workflows" },
  { to: "/features", label: "Features" },
  { to: "/compare", label: "Compare" },
  { to: "/privacy", label: "Privacy" },
  { to: "/docs", label: "Docs" },
] as const;

export function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-6">
          <Link to="/" aria-label="NoPayDF home">
            <Logo />
          </Link>
          <nav className="hidden gap-6 text-sm text-muted-foreground md:flex">
            {nav.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className="hover:text-foreground"
                activeProps={{ className: "text-foreground" }}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Button asChild variant="ghost" className="rounded-full">
              <a
                href="https://github.com/Balasubramanian93/nopaydf"
                target="_blank"
                rel="noreferrer"
              >
                GitHub
              </a>
            </Button>
            <Button asChild className="rounded-full">
              <Link to="/editor">Open editor</Link>
            </Button>
          </div>
        </div>
      </header>
      <main>{children}</main>
      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-10 text-sm text-muted-foreground md:flex-row md:justify-between">
          <Logo />
          <p>
            Free and open source (MIT). Tools process files in your browser and never upload them;
            signing requests are end-to-end encrypted.
          </p>
        </div>
      </footer>
    </div>
  );
}
