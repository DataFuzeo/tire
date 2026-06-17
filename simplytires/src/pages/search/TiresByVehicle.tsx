import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  Car,
  CheckCircle2,
  Info,
  Ruler,
  ShieldCheck,
  Target,
} from "lucide-react";
import Breadcrumbs from "@/components/common/Breadcrumbs";
import { useLanguage } from "@/context/LanguageContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import TireConnectWidget from "@/components/widgets/TireConnectWidget";

const steps = [
  {
    n: "01",
    title: { en: "Year", fr: "Annee" },
    desc: { en: "Pick the model year from the widget below.", fr: "Choisissez l'annee du modele dans le widget ci-dessous." },
  },
  {
    n: "02",
    title: { en: "Make & Model", fr: "Marque et modele" },
    desc: { en: "We'll narrow the list to tires that fit that platform.", fr: "Nous limiterons la liste aux pneus compatibles." },
  },
  {
    n: "03",
    title: { en: "Submodel / Option", fr: "Sous-modele / option" },
    desc: { en: "For exact OE matches - wheel size, drive type, and trim-specific fitments.", fr: "Pour une compatibilite OE exacte - jante, transmission et version." },
  },
  {
    n: "04",
    title: { en: "Shop fitted tires", fr: "Magasiner les pneus compatibles" },
    desc: { en: "Only tires engineered for your vehicle. Nothing that won't fit.", fr: "Seulement des pneus prevus pour votre vehicule." },
  },
];

const benefits = [
  {
    icon: Target,
    title: { en: "Zero guesswork", fr: "Aucune approximation" },
    desc: { en: "No measuring sidewalls, no tape measure. Year/make/model is all you need.", fr: "Pas besoin de mesurer les flancs. Annee, marque et modele suffisent." },
  },
  {
    icon: BadgeCheck,
    title: { en: "OE + extended fitments", fr: "OE + dimensions etendues" },
    desc: { en: "Includes plus-sizes and performance fitments approved for your car.", fr: "Inclut les dimensions alternatives approuvees pour votre vehicule." },
  },
  {
    icon: ShieldCheck,
    title: { en: "Fitment guarantee", fr: "Garantie de compatibilite" },
    desc: { en: "If it shows up in a vehicle search, we guarantee it fits. Period.", fr: "Si c'est affiche dans la recherche vehicule, la compatibilite est garantie." },
  },
];

export default function TiresByVehicle() {
  const { language, t } = useLanguage();
  const locale = language === "fr" ? "fr" : "en";

  return (
    <div className="container-page py-10">
      <Breadcrumbs
        items={[{ label: t("Shop Tires", "Magasiner les pneus"), to: "/shop" }, { label: t("By Vehicle", "Par vehicule") }]}
      />

      <Card className="relative mt-6 overflow-hidden bg-gradient-hero p-6 text-white sm:p-8 lg:p-14">
        <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-8">
            <Badge
              variant="outline"
              className="border-white/20 bg-white/5 text-white/80"
            >
              <Car className="mr-1.5 h-3 w-3 text-brand" /> {t("By Vehicle", "Par vehicule")}
            </Badge>
            <h1 className="mt-4 font-display text-3xl font-bold sm:text-4xl lg:text-5xl">
              {t("Search tires by year, make & model", "Rechercher des pneus par annee, marque et modele")}
            </h1>
            <p className="mt-3 max-w-xl text-white/70">
              {t(
                "The most accurate way to find tires that fit. Tell us your vehicle and we'll show only the tires engineered for it - OE fitments, plus-sizes, and performance options included.",
                "La methode la plus precise pour trouver la bonne monte. Donnez votre vehicule et nous afficherons uniquement les pneus compatibles - OE, dimensions alternatives et options performance.",
              )}
            </p>
            <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/65">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-brand" />
                {t("No tire size required", "Aucune dimension requise")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-brand" />
                {t("Fitment guaranteed", "Compatibilite garantie")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-brand" />
                {t("Live inventory", "Stock en direct")}
              </span>
            </div>
          </div>
          <div className="relative hidden lg:col-span-4 lg:block">
            <div className="absolute -right-6 -top-6 h-56 w-56 rounded-full bg-brand/25 blur-3xl" />
            <div className="relative flex h-56 items-center justify-center rounded-2xl border border-white/15 bg-white/5 backdrop-blur-sm">
              <Car className="h-24 w-24 text-white/40" />
            </div>
          </div>
        </div>
      </Card>

      <section className="mt-10">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">{t("Four fields, perfect fitment", "Quatre champs, compatibilite parfaite")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("Work through the steps below inside the search widget.", "Suivez les etapes ci-dessous dans le widget de recherche.")}
            </p>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {steps.map((s) => (
            <Card key={s.n} className="relative overflow-hidden p-6">
              <div className="font-display text-5xl font-bold text-brand/15">
                {s.n}
              </div>
              <h3 className="mt-2 text-base font-semibold">{language === "fr" ? s.title.fr : s.title.en}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{language === "fr" ? s.desc.fr : s.desc.en}</p>
            </Card>
          ))}
        </div>
      </section>

      <section className="mt-10">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">{t("Start with your vehicle", "Commencez avec votre vehicule")}</h2>
            <p className="text-sm text-muted-foreground">
              {t(
                "Use the By Vehicle tab in the widget below and work from year to make to model to submodel.",
                "Utilisez l'onglet vehicule ci-dessous et passez de l'annee a la marque, puis au modele et sous-modele.",
              )}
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
        <div className="mt-3 flex items-start gap-2 rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span>
            {t("Don't see your exact submodel? Pick the closest one.", "Vous ne voyez pas votre sous-modele exact? Prenez l'option la plus proche.")} {" "}
            <Link to="/tires/by-size" className="font-medium text-brand underline-offset-2 hover:underline">
              {t("size search", "recherche par dimension")}
            </Link>
            .
          </span>
        </div>
      </section>

      <section className="mt-12">
        <div className="mb-6">
          <h2 className="text-xl font-bold">
            {t("Why vehicle search is the safest bet", "Pourquoi la recherche vehicule est la plus sure")}
          </h2>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {benefits.map(({ icon: Icon, title, desc }) => (
            <Card key={title.en} className="p-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-brand/10 text-brand">
                <Icon className="h-5 w-5" />
              </div>
              <div className="mt-4 text-lg font-semibold">{language === "fr" ? title.fr : title.en}</div>
              <p className="mt-1 text-sm text-muted-foreground">{language === "fr" ? desc.fr : desc.en}</p>
            </Card>
          ))}
        </div>
      </section>

      <section className="mt-12">
        <Card className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-brand">
              {t("Know your size?", "Vous connaissez votre dimension?")}
            </div>
            <h3 className="mt-1 text-xl font-bold">
              {t("Skip ahead with a tire size search", "Passez directement a la recherche par dimension")}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("e.g. 225/45R17 - drops you straight into matching inventory.", "ex. 225/45R17 - vous arrivez directement sur les pneus compatibles.")}
            </p>
          </div>
          <Button asChild size="lg">
            <Link to="/tires/by-size">
              <Ruler className="mr-2 h-4 w-4" /> {t("Search by size", "Recherche par dimension")}
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
        </Card>
      </section>
    </div>
  );
}
