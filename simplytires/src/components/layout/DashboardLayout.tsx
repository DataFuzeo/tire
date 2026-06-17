import { Link, NavLink, useNavigate } from "react-router-dom";
import { AnimatedOutlet } from "./AnimatedOutlet";
import { Car, Heart, LayoutDashboard, LogOut, Settings, ShoppingBag, User as UserIcon } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { cn } from "@/lib/utils";

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const { t } = useLanguage();
  const navigate = useNavigate();
  const links = [
    { to: "/dashboard", label: t("Overview", "Apercu"), icon: LayoutDashboard, end: true },
    { to: "/dashboard/profile", label: t("Profile", "Profil"), icon: UserIcon },
    { to: "/dashboard/orders", label: t("Orders", "Commandes"), icon: ShoppingBag },
    { to: "/dashboard/vehicles", label: t("Vehicles", "Vehicules"), icon: Car },
    { to: "/dashboard/wishlist", label: t("Wishlist", "Favoris"), icon: Heart },
    { to: "/dashboard/settings", label: t("Settings", "Parametres"), icon: Settings },
  ];
  return (
    <div className="min-h-screen bg-secondary/30">
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur">
        <div className="container-page flex h-16 items-center justify-between">
          <Logo />
          <div className="flex items-center gap-2">
            <Button asChild variant="ghost" size="sm"><Link to="/">{t("View site", "Voir le site")}</Link></Button>
            <Button onClick={() => { logout(); navigate("/"); }} variant="outline" size="sm"><LogOut className="mr-2 h-4 w-4" /> {t("Sign out", "Se deconnecter")}</Button>
          </div>
        </div>
      </header>
      <div className="container-page py-8 grid gap-6 lg:grid-cols-12">
        <aside className="lg:col-span-3">
          <div className="rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="mb-3 flex items-center gap-3 border-b border-border pb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-brand text-brand-foreground font-semibold">{user?.firstName?.[0]}{user?.lastName?.[0]}</div>
              <div>
                <div className="text-sm font-semibold">{user?.firstName} {user?.lastName}</div>
                <div className="text-xs text-muted-foreground">{user?.email}</div>
              </div>
            </div>
            <nav className="space-y-1">
              {links.map((l) => (
                <NavLink key={l.to} to={l.to} end={l.end}
                  className={({ isActive }) => cn(
                    "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-all duration-200 group",
                    isActive
                      ? "bg-brand/10 text-brand border-l-2 border-brand pl-[10px]"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground border-l-2 border-transparent pl-[10px]",
                  )}>
                  <l.icon className={cn("h-4 w-4 transition-transform duration-200", "group-hover:scale-110")} /> {l.label}
                </NavLink>
              ))}
            </nav>
          </div>
        </aside>
        <main className="lg:col-span-9 space-y-6"><AnimatedOutlet /></main>
      </div>
    </div>
  );
}
