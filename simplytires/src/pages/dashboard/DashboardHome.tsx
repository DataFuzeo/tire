import { Link } from "react-router-dom";
import { Car, Heart, Search, ShoppingBag } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/common/EmptyState";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";

export default function DashboardHome() {
  const { user, vehicles } = useAuth();
  const { language, t } = useLanguage();

  const stats = [
    { l: t("Saved vehicles", "Vehicules enregistres"), v: vehicles.length, i: Car, to: "/dashboard/vehicles" },
    { l: t("Wishlist", "Favoris"), v: 0, i: Heart, to: "/dashboard/wishlist" },
    { l: t("Orders", "Commandes"), v: 0, i: ShoppingBag, to: "/dashboard/orders" },
    { l: t("Recent searches", "Recherches recentes"), v: 0, i: Search, to: "/tires/by-vehicle" },
  ];

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold">{t("Welcome back", "Bon retour")}, {user?.firstName}</h1>
        <p className="text-muted-foreground">{t("Here's what's happening with your account.", "Voici ce qui se passe avec votre compte.")}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <Link key={s.l} to={s.to}>
            <Card className="p-5 hover:shadow-lift transition-shadow">
              <div className="flex items-center justify-between">
                <s.i className="h-5 w-5 text-brand" />
                <span className="text-2xl font-bold">{s.v}</span>
              </div>
              <div className="mt-2 text-sm text-muted-foreground">{s.l}</div>
            </Card>
          </Link>
        ))}
      </div>

      <Card className="p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold">{t("Saved vehicles", "Vehicules enregistres")}</h2>
          <Button asChild size="sm" variant="outline"><Link to="/dashboard/vehicles">{t("Manage", "Gerer")}</Link></Button>
        </div>
        {vehicles.length === 0 ? (
          <EmptyState icon={Car} title={t("No saved vehicles yet", "Aucun vehicule enregistre")} description={t("Save a vehicle to instantly see fitment-matched tires.", "Enregistrez un vehicule pour voir instantanement les pneus compatibles.")} actionLabel={t("Add a vehicle", "Ajouter un vehicule")} actionTo="/tires/by-vehicle" />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {vehicles.slice(0, 3).map((v) => (
              <div key={v.id} className="rounded-lg border border-border p-4">
                <div className="font-semibold">{v.year} {v.make} {v.model}</div>
                <div className="text-xs text-muted-foreground">{v.submodel}</div>
                <Button asChild size="sm" variant="ghost" className="mt-2 -ml-2"><Link to="/tires/by-vehicle">{language === "fr" ? "Magasiner compatibilite >" : "Shop fitment >"}</Link></Button>
              </div>
            ))}
          </div>
        )}
      </Card>

    </>
  );
}
