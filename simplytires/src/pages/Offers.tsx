import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  Mail,
  Percent,
  ShieldCheck,
  Tag,
} from "lucide-react";
import Breadcrumbs from "@/components/common/Breadcrumbs";
import { useLanguage } from "@/context/LanguageContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import TireConnectWidget from "@/components/widgets/TireConnectWidget";

const howItWorks = [
  {
    icon: Tag,
    title: { en: "Pick an offer", fr: "Choisir une promotion" },
    desc: {
      en: "Browse active promotions below - rebates, seasonal discounts and combo deals.",
      fr: "Parcourez les promotions actives - rabais, reductions saisonnieres et offres combinees.",
    },
  },
  {
    icon: BadgeCheck,
    title: { en: "Match your tires", fr: "Associer vos pneus" },
    desc: {
      en: "We'll show which tires qualify - and the final price after the rebate.",
      fr: "Nous affichons les pneus admissibles et le prix final apres rabais.",
    },
  },
  {
    icon: Mail,
    title: { en: "Claim & save", fr: "Reclamer et economiser" },
    desc: {
      en: "Follow the instructions at checkout. No paper forms, no hassle.",
      fr: "Suivez les instructions au paiement. Aucun formulaire papier.",
    },
  },
];

const assurances = [
  { icon: ShieldCheck, label: { en: "Verified daily", fr: "Verifie chaque jour" } },
  { icon: Percent, label: { en: "Real savings, no gimmicks", fr: "Vraies economies, sans piege" } },
  { icon: BadgeCheck, label: { en: "OE-approved brands", fr: "Marques approuvees OE" } },
];

export default function Offers() {
  const { language, t } = useLanguage();
  const locale = language === "fr" ? "fr" : "en";

  const shopRedirect =
    typeof window !== "undefined" ? `${window.location.origin}/shop` : "/shop";

  return (
    <div className="container-page py-10">
      <Breadcrumbs items={[{ label: t("Offers", "Promotions") }]} />

      <Card className="relative mt-6 overflow-hidden bg-gradient-hero p-6 text-white sm:p-8 lg:p-14">
        <Badge className="bg-brand text-brand-foreground hover:bg-brand">
          {t("Current promotions", "Promotions en cours")}
        </Badge>
        <h1 className="mt-4 font-display text-3xl font-bold sm:text-4xl lg:text-5xl">
          {t("Save more on the brands you trust", "Economisez sur les marques que vous aimez")}
        </h1>
        <p className="mt-3 max-w-xl text-white/70">
          {t(
            "Active rebates, seasonal discounts, and combo deals - pulled live from the brand rebate network. Check back weekly; new offers drop every Monday.",
            "Rabais actifs, reductions saisonnieres et offres combinees - recuperes en direct du reseau de marques. Revenez chaque semaine.",
          )}
        </p>
        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-xs text-white/65">
          {assurances.map(({ icon: Icon, label }) => (
            <div key={label.en} className="flex items-center gap-1.5">
              <Icon className="h-3.5 w-3.5 text-brand" />
              <span>{language === "fr" ? label.fr : label.en}</span>
            </div>
          ))}
        </div>
      </Card>

      <section className="mt-8">
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">{t("Active offers", "Promotions actives")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("Click any promotion to see the tires that qualify.", "Cliquez une promotion pour voir les pneus admissibles.")}
            </p>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card p-2 shadow-card sm:p-4">
          <TireConnectWidget locale={locale} kind="offers" redirectUrl={shopRedirect} />
        </div>
      </section>

      <section className="mt-12">
        <div className="mb-6">
          <h2 className="text-xl font-bold">{t("How rebates work", "Comment les rabais fonctionnent")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Three steps between you and the lowest price.", "Trois etapes vers le meilleur prix.")}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {howItWorks.map(({ icon: Icon, title, desc }, i) => (
            <Card
              key={title.en}
              className="relative overflow-hidden p-6 transition-shadow hover:shadow-lift"
            >
              <div className="absolute right-4 top-3 font-display text-4xl font-bold text-brand/10">
                0{i + 1}
              </div>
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
        <Card className="overflow-hidden bg-gradient-hero p-6 text-white sm:p-8 lg:p-12">
          <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-8">
              <h3 className="font-display text-2xl font-bold sm:text-3xl">
                {t("Don't see a tire you like?", "Vous ne trouvez pas le pneu voulu?")}
              </h3>
              <p className="mt-2 max-w-xl text-white/70">
                {t("Jump into the full catalog - offer prices carry over automatically.", "Accedez au catalogue complet - les prix promotionnels sont conserves automatiquement.")}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 lg:col-span-4 lg:justify-end">
              <Button
                asChild
                size="lg"
                className="bg-brand text-brand-foreground hover:bg-brand/90"
              >
                <Link to="/shop">
                  {t("Browse all tires", "Voir tous les pneus")} <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
            </div>
          </div>
        </Card>
      </section>
    </div>
  );
}
