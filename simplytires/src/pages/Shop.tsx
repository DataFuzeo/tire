import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  Car,
  Clock,
  Ruler,
  ShieldCheck,
  Sparkles,
  Tag,
  Truck,
} from "lucide-react";
import Breadcrumbs from "@/components/common/Breadcrumbs";
import { useLanguage } from "@/context/LanguageContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import TireConnectWidget from "@/components/widgets/TireConnectWidget";

const trust = [
  {
    icon: BadgeCheck,
    label: { en: "Fitment-verified", fr: "Compatibilite verifiee" },
    sub: { en: "OE & extended fitments", fr: "Monte OE et options etendues" },
  },
  {
    icon: Truck,
    label: { en: "Fast shipping", fr: "Livraison rapide" },
    sub: { en: "Regional warehouses", fr: "Entrepots regionaux" },
  },
  {
    icon: ShieldCheck,
    label: { en: "Secure checkout", fr: "Paiement securise" },
    sub: { en: "Live, PCI-compliant", fr: "Conforme PCI" },
  },
  {
    icon: Clock,
    label: { en: "Real-time stock", fr: "Stock en temps reel" },
    sub: { en: "Updated every minute", fr: "Mis a jour chaque minute" },
  },
];

const searchPaths = [
  {
    title: { en: "By Vehicle", fr: "Par vehicule" },
    desc: { en: "Year, make, model - matched to OE data.", fr: "Annee, marque, modele - lie aux donnees OE." },
    to: "/tires/by-vehicle",
    icon: Car,
  },
  {
    title: { en: "By Tire Size", fr: "Par dimension" },
    desc: { en: "Already know 225/45R17? Jump straight in.", fr: "Vous connaissez 225/45R17? Commencez directement." },
    to: "/tires/by-size",
    icon: Ruler,
  },
  {
    title: { en: "Current Offers", fr: "Promotions" },
    desc: { en: "Seasonal rebates & combo deals.", fr: "Rabais saisonniers et offres combinees." },
    to: "/offers",
    icon: Tag,
  },
];

export default function Shop() {
  const { language, t } = useLanguage();
  const locale = language === "fr" ? "fr" : "en";

  return (
    <div className="container-page py-10">
      <Breadcrumbs items={[{ label: t("Shop Tires", "Magasiner les pneus") }]} />

      <Card className="relative mt-6 overflow-hidden bg-gradient-hero p-6 text-white sm:p-8 lg:p-14">
        <Badge variant="outline" className="border-white/20 bg-white/5 text-white/80">
          <Sparkles className="mr-1.5 h-3 w-3 text-brand" />
          {t("Full tire catalog - powered by TireConnect", "Catalogue complet - propulse par TireConnect")}
        </Badge>
        <h1 className="mt-4 font-display text-3xl font-bold sm:text-4xl lg:text-5xl">
          {t("Shop the complete tire catalog", "Magasinez le catalogue complet de pneus")}
        </h1>
        <p className="mt-3 max-w-xl text-white/70">
          {t(
            "Search by vehicle, tire size, part number, or VIN. See live pricing and real-time stock across every brand we carry - with fitment guaranteed.",
            "Recherchez par vehicule, dimension, numero de piece ou NIV. Voyez les prix et le stock en direct pour toutes les marques, avec compatibilite garantie.",
          )}
        </p>
      </Card>

      <section className="mt-8">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">{t("Find the perfect fit", "Trouvez la monte ideale")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("Use the tool below to browse in-stock tires for your vehicle.", "Utilisez l'outil ci-dessous pour voir les pneus en stock pour votre vehicule.")}
            </p>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card p-2 shadow-card sm:p-4">
          <TireConnectWidget
            locale={locale}
            allowedProducts={["tire"]}
            fitment="extended"
            interceptCheckoutSubmit
          />
        </div>
      </section>

      <section className="mt-10 rounded-xl border border-border bg-secondary/40">
        <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 sm:gap-6 sm:p-6 lg:grid-cols-4">
          {trust.map(({ icon: Icon, label, sub }) => (
            <div key={label.en} className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-foreground/5 text-brand">
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold">{language === "fr" ? label.fr : label.en}</div>
                <div className="text-xs text-muted-foreground">{language === "fr" ? sub.fr : sub.en}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-10">
        <div className="mb-5">
          <h2 className="text-xl font-bold">{t("Prefer a focused search?", "Vous preferez une recherche ciblee?")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Dedicated flows for every way you know your tires.", "Des parcours dedies selon les infos que vous avez.")}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {searchPaths.map(({ icon: Icon, title, desc, to }) => (
            <Link
              key={to}
              to={to}
              className="group flex flex-col rounded-xl border border-border bg-card p-6 shadow-card transition-all hover:-translate-y-0.5 hover:shadow-lift"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-brand/10 text-brand">
                <Icon className="h-5 w-5" />
              </div>
              <div className="mt-4 text-lg font-semibold">{language === "fr" ? title.fr : title.en}</div>
              <div className="mt-1 text-sm text-muted-foreground">{language === "fr" ? desc.fr : desc.en}</div>
              <div className="mt-4 inline-flex items-center text-sm font-semibold text-brand">
                {t("Start search", "Commencer")}
                <ArrowRight className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-1" />
              </div>
            </Link>
          ))}
        </div>
      </section>

      <section className="mt-12">
        <Card className="overflow-hidden bg-gradient-hero p-6 text-white sm:p-8 lg:p-12">
          <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-8">
              <h3 className="font-display text-2xl font-bold sm:text-3xl">
                {t("Not sure what fits your vehicle?", "Vous n'etes pas certain de la bonne monte?")}
              </h3>
              <p className="mt-2 max-w-xl text-white/70">
                {t(
                  "Select your year, make, and model and we'll only show tires that are guaranteed to fit - OE and extended fitments included.",
                  "Selectionnez l'annee, la marque et le modele: nous afficherons uniquement les pneus compatibles, incluant OE et dimensions etendues.",
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 lg:col-span-4 lg:justify-end">
              <Button
                asChild
                size="lg"
                className="bg-brand hover:bg-brand/90 text-brand-foreground"
              >
                <Link to="/tires/by-vehicle">
                  <Car className="mr-2 h-4 w-4" /> {t("Search by Vehicle", "Recherche par vehicule")}
                </Link>
              </Button>
            </div>
          </div>
        </Card>
      </section>
    </div>
  );
}
