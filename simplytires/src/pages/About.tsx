import Breadcrumbs from "@/components/common/Breadcrumbs";
import { Card } from "@/components/ui/card";
import { ShieldCheck, Sparkles, Users, Wrench } from "lucide-react";
import { useScrollReveal } from "@/hooks/use-scroll-reveal";
import { useLanguage } from "@/context/LanguageContext";

export default function About() {
  const { language, t } = useLanguage();
  const statsRef = useScrollReveal<HTMLDivElement>();
  const valsRef = useScrollReveal<HTMLDivElement>();
  const stats = [
    { n: "1.2M+", l: { en: "Drivers served", fr: "Conducteurs servis" } },
    { n: "50K+", l: { en: "Vehicle fitments", fr: "Compatibilites vehicules" } },
    { n: "30+", l: { en: "Premium brands", fr: "Marques premium" } },
    { n: "4.9*", l: { en: "Avg. rating", fr: "Note moyenne" } },
  ];
  const vals = [
    {
      i: ShieldCheck,
      t: { en: "Fitment first", fr: "Compatibilite d'abord" },
      d: { en: "Every product is matched to your vehicle - no guesswork.", fr: "Chaque produit est associe a votre vehicule - sans approximation." },
    },
    {
      i: Sparkles,
      t: { en: "Premium only", fr: "Premium uniquement" },
      d: { en: "We curate top-tier brands, not bargain knock-offs.", fr: "Nous selectionnons des marques haut de gamme, pas des copies bon marche." },
    },
    {
      i: Users,
      t: { en: "Customer obsessed", fr: "Obsede par le client" },
      d: { en: "Real humans in support, not chatbots.", fr: "De vraies personnes au support, pas des robots." },
    },
    {
      i: Wrench,
      t: { en: "Expertise", fr: "Expertise" },
      d: { en: "Decades of combined automotive retail experience.", fr: "Des decennies d'experience combinee en automobile." },
    },
  ];

  return (
    <div className="container-page py-10">
      <Breadcrumbs items={[{ label: t("About", "A propos") }]} />
      <div className="mt-6 max-w-3xl">
        <h1 className="text-3xl font-bold sm:text-5xl">{t("Built by drivers, for drivers.", "Cree par des conducteurs, pour des conducteurs.")}</h1>
        <p className="mt-4 text-lg text-muted-foreground">
          {t(
            "Simply Tires started with one frustration: buying tires online was confusing, slow and full of fitment errors. We rebuilt the experience around fitment-first search, real-time inventory and premium-only brands.",
            "Simply Tires est ne d'une frustration: acheter des pneus en ligne etait confus, lent et plein d'erreurs de compatibilite. Nous avons reconstruit l'experience autour de la compatibilite, du stock en direct et des marques premium.",
          )}
        </p>
      </div>
      <div ref={statsRef} className="mt-10 grid grid-cols-2 gap-4 sm:grid-cols-4 stagger">
        {stats.map((s) => (
          <Card key={s.l.en} className="p-6 text-center">
            <div className="font-display text-3xl font-bold text-brand">{s.n}</div>
            <div className="mt-1 text-xs uppercase tracking-wider text-muted-foreground">{language === "fr" ? s.l.fr : s.l.en}</div>
          </Card>
        ))}
      </div>
      <div ref={valsRef} className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4 stagger">
        {vals.map(({ i: I, t: title, d }) => (
          <Card key={title.en} className="p-6">
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-brand/10 text-brand"><I className="h-5 w-5" /></div>
            <h3 className="mt-3 font-semibold">{language === "fr" ? title.fr : title.en}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{language === "fr" ? d.fr : d.en}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
