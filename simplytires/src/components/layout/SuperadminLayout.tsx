import { Link, NavLink, useNavigate } from "react-router-dom";
import { AnimatedOutlet } from "./AnimatedOutlet";
import { Activity, BarChart3, Box, FileText, LayoutDashboard, LogOut, Settings, ShieldAlert, ShoppingCart, Users } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";

const links = [
  { to: "/superadmin", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/superadmin/users", label: "Users", icon: Users },
  { to: "/superadmin/products", label: "Products", icon: Box },
  { to: "/superadmin/orders", label: "Orders", icon: ShoppingCart },
  { to: "/superadmin/search-analytics", label: "Search analytics", icon: BarChart3 },
  { to: "/superadmin/api-monitoring", label: "API monitoring", icon: Activity },
  { to: "/superadmin/content", label: "Content", icon: FileText },
  { to: "/superadmin/settings", label: "Settings", icon: Settings },
];

export default function SuperadminLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-metal-900 text-white flex">
      <aside className="hidden lg:flex w-64 flex-col border-r border-white/10 bg-sidebar">
        <div className="p-5 border-b border-white/10"><Logo variant="light" /></div>
        <nav className="flex-1 p-3 space-y-1">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end}
              className={({ isActive }) => cn("flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                isActive ? "bg-brand/15 text-brand" : "text-white/70 hover:bg-white/5 hover:text-white")}>
              <l.icon className="h-4 w-4" /> {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="p-3 border-t border-white/10">
          <Button asChild variant="outline" size="sm" className="w-full border-white/15 bg-transparent text-white hover:bg-white/5 hover:text-white"><Link to="/">View site</Link></Button>
        </div>
      </aside>
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 border-b border-white/10 bg-metal-900/95 backdrop-blur">
          <div className="flex h-14 items-center justify-between px-4 sm:px-6">
            <div className="flex items-center gap-2 text-sm">
              <ShieldAlert className="h-4 w-4 text-brand" />
              <span className="font-semibold">Superadmin Console</span>
              <span className="hidden sm:inline text-white/50">· {user?.email}</span>
            </div>
            <Button onClick={() => { logout(); navigate("/"); }} variant="ghost" size="sm" className="text-white/80 hover:text-white hover:bg-white/5"><LogOut className="mr-2 h-4 w-4" /> Sign out</Button>
          </div>
          <nav className="lg:hidden flex gap-1 overflow-x-auto px-3 pb-2">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.end}
                className={({ isActive }) => cn("whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium",
                  isActive ? "bg-brand/15 text-brand" : "text-white/60 hover:bg-white/5")}>
                {l.label}
              </NavLink>
            ))}
          </nav>
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8 bg-metal-900"><AnimatedOutlet /></main>
      </div>
    </div>
  );
}
