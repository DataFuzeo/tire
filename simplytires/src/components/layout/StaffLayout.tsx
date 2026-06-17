import { Link, NavLink, useNavigate } from "react-router-dom";
import { ClipboardList, LogOut } from "lucide-react";
import { AnimatedOutlet } from "./AnimatedOutlet";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";

const links = [
  { to: "/staff/loans", label: "Loan Queue", end: true },
];

export default function StaffLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-secondary/25">
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="container-page flex h-16 items-center justify-between">
          <div className="flex items-center gap-4">
            <Logo />
            <div className="hidden items-center gap-2 rounded-full bg-brand/10 px-3 py-1 text-xs font-semibold text-brand md:flex">
              <ClipboardList className="h-3.5 w-3.5" />
              Staff Loan Portal
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild variant="ghost" size="sm">
              <Link to="/">View site</Link>
            </Button>
            <Button
              onClick={() => {
                logout();
                navigate("/");
              }}
              variant="outline"
              size="sm"
            >
              <LogOut className="mr-2 h-4 w-4" />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <div className="container-page grid gap-6 py-8 lg:grid-cols-12">
        <aside className="lg:col-span-3">
          <div className="rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="mb-4 border-b border-border pb-3">
              <div className="text-sm font-semibold">{user?.firstName} {user?.lastName}</div>
              <div className="text-xs text-muted-foreground">{user?.email}</div>
            </div>
            <nav className="space-y-1">
              {links.map((link) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  end={link.end}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center rounded-md px-3 py-2 text-sm font-medium transition-colors",
                      isActive ? "bg-brand/10 text-brand" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                    )
                  }
                >
                  {link.label}
                </NavLink>
              ))}
            </nav>
          </div>
        </aside>
        <main className="space-y-6 lg:col-span-9">
          <AnimatedOutlet />
        </main>
      </div>
    </div>
  );
}
