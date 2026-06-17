import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { Globe, Menu, Search, ShoppingBag, User as UserIcon, LogOut, LayoutDashboard, Heart, Car } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Logo } from "@/components/brand/Logo";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/", en: "Home", fr: "Accueil", end: true },
  { to: "/shop", en: "Shop", fr: "Boutique" },
  { to: "/tires/by-vehicle", en: "By Vehicle", fr: "Par Vehicule" },
  { to: "/tires/by-size", en: "By Size", fr: "Par Dimension" },
  { to: "/about", en: "About", fr: "A propos" },
  { to: "/contact", en: "Contact", fr: "Contact" },
];

export default function Navbar() {
  const { isAuthenticated, user, logout } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => setOpen(false), [location.pathname]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 60);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const handleLogout = () => {
    logout();
    navigate("/");
  };
  const accountHomePath =
    user?.role === "superadmin"
      ? "/superadmin"
      : user?.role === "staff"
        ? "/staff/loans"
        : "/dashboard";
  const isCustomer = user?.role === "customer";

  return (
    <div className="sticky top-0 z-50 w-full">
      {/* Top utility bar */}
      <div className="bg-black text-white">
        <div className="container-page flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1 text-xs">
          <div className="flex items-center gap-2 text-white/80">
            <Globe className="h-3 w-3" />
            <div className="inline-flex overflow-hidden rounded-sm border border-white/20">
              <button
                type="button"
                onClick={() => setLanguage("en")}
                className={cn(
                  "px-2 py-0.5 text-[11px] font-semibold transition-colors",
                  language === "en" ? "bg-white text-black" : "bg-transparent text-white/80 hover:bg-white/10",
                )}
                aria-label="Switch to English"
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLanguage("fr")}
                className={cn(
                  "px-2 py-0.5 text-[11px] font-semibold transition-colors",
                  language === "fr" ? "bg-white text-black" : "bg-transparent text-white/80 hover:bg-white/10",
                )}
                aria-label="Basculer en francais"
              >
                FR
              </button>
            </div>
          </div>
          <div className="flex items-center gap-1 text-white/80">
            <UserIcon className="h-3 w-3" />
            {isAuthenticated ? (
              <span className="max-w-[44vw] truncate">{user?.firstName} {user?.lastName}</span>
            ) : (
              <Link to="/login" className="hover:text-white transition-colors">{t("Login", "Connexion")}</Link>
            )}
          </div>
        </div>
      </div>

      {/* Main header */}
      <header className={cn("bg-white border-b border-gray-100 transition-shadow duration-300", scrolled ? "shadow-md" : "shadow-sm")}>
        <div className="container-page flex h-[72px] items-center justify-between gap-4">
          {/* Logo */}
          <Logo />

          {/* Desktop nav */}
          <nav className="hidden lg:flex items-center gap-0">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  cn(
                    "relative px-4 py-2 text-sm font-semibold uppercase tracking-wide transition-colors duration-150",
                    !isActive && "nav-link-hover",
                    isActive
                      ? "text-[#DF313F]"
                      : "text-gray-800 hover:text-[#DF313F]",
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {language === "fr" ? n.fr : n.en}
                    {isActive && (
                      <span className="absolute bottom-0 left-1/2 h-0.5 w-4/5 -translate-x-1/2 bg-[#DF313F]" />
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          {/* Right actions */}
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" aria-label={t("Search", "Rechercher")} className="text-gray-700 hover:text-[#DF313F]">
              <Search className="h-5 w-5" />
            </Button>

            <Button variant="ghost" size="icon" aria-label={t("Cart", "Panier")} className="relative text-gray-700 hover:text-[#DF313F]">
              <ShoppingBag className="h-5 w-5" />
            </Button>

            {isAuthenticated && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="text-gray-700 hover:text-[#DF313F]" aria-label={t("Account", "Compte")}>
                    <UserIcon className="h-5 w-5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="flex flex-col">
                    <span className="font-semibold">{user?.firstName} {user?.lastName}</span>
                    <span className="text-xs font-normal text-muted-foreground">{user?.email}</span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate(accountHomePath)}>
                    <LayoutDashboard className="mr-2 h-4 w-4" /> {t("Dashboard", "Tableau de bord")}
                  </DropdownMenuItem>
                  {isCustomer && (
                    <DropdownMenuItem onClick={() => navigate("/dashboard/vehicles")}>
                      <Car className="mr-2 h-4 w-4" /> {t("My Vehicles", "Mes vehicules")}
                    </DropdownMenuItem>
                  )}
                  {isCustomer && (
                    <DropdownMenuItem onClick={() => navigate("/dashboard/wishlist")}>
                      <Heart className="mr-2 h-4 w-4" /> {t("Wishlist", "Favoris")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                    <LogOut className="mr-2 h-4 w-4" /> {t("Sign out", "Se deconnecter")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {/* Hamburger */}
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="lg:hidden text-gray-700 hover:text-[#DF313F]" aria-label={t("Open menu", "Ouvrir le menu")}>
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="w-[88%] max-w-sm p-0">
                <SheetHeader className="border-b p-4">
                  <SheetTitle className="text-left"><Logo /></SheetTitle>
                </SheetHeader>
                <div className="flex flex-col p-2">
                  {NAV.map((n) => (
                    <NavLink
                      key={n.to}
                      to={n.to}
                      end={n.end}
                      className={({ isActive }) =>
                        cn(
                          "rounded-md px-3 py-3 text-base font-semibold uppercase tracking-wide transition-colors",
                          isActive ? "text-[#DF313F] bg-red-50" : "text-gray-800 hover:text-[#DF313F] hover:bg-red-50",
                        )
                      }
                    >
                      {language === "fr" ? n.fr : n.en}
                    </NavLink>
                  ))}
                  <div className="mt-2 flex items-center gap-2 border-t px-3 pt-3">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {t("Language", "Langue")}
                    </span>
                    <div className="inline-flex overflow-hidden rounded-sm border border-border">
                      <button
                        type="button"
                        onClick={() => setLanguage("en")}
                        className={cn(
                          "px-2 py-0.5 text-xs font-semibold",
                          language === "en" ? "bg-foreground text-background" : "text-foreground/80",
                        )}
                      >
                        EN
                      </button>
                      <button
                        type="button"
                        onClick={() => setLanguage("fr")}
                        className={cn(
                          "px-2 py-0.5 text-xs font-semibold",
                          language === "fr" ? "bg-foreground text-background" : "text-foreground/80",
                        )}
                      >
                        FR
                      </button>
                    </div>
                  </div>
                  {isAuthenticated && (
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t pt-3">
                      <Button asChild variant="outline"><Link to={accountHomePath}><LayoutDashboard className="mr-2 h-4 w-4" />{t("Dashboard", "Tableau")}</Link></Button>
                      <Button onClick={handleLogout} variant="destructive"><LogOut className="mr-2 h-4 w-4" />{t("Sign out", "Sortir")}</Button>
                    </div>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>
    </div>
  );
}
