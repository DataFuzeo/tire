import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  Clock,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Truck,
  Wrench,
} from "lucide-react";
import { useScrollReveal } from "@/hooks/use-scroll-reveal";
import { useLanguage } from "@/context/LanguageContext";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import TireConnectWidget from "@/components/widgets/TireConnectWidget";
import BrandTicker from "@/components/common/BrandTicker";
import heroImg from "@/assets/hero-wheel.jpg";
import catTires from "@/assets/cat-tires.jpg";
import catWinter from "@/assets/cat-winter.jpg";
import catPerf from "@/assets/cat-performance.jpg";

const categories = [
  {
    title: { en: "All Tires", fr: "Tous les pneus" },
    desc: { en: "All-season, summer, winter & all-terrain", fr: "4 saisons, ete, hiver et hors route" },
    img: catTires,
    to: "/shop",
  },
  {
    title: { en: "Winter Tires", fr: "Pneus d'hiver" },
    desc: { en: "Built for snow, ice & cold", fr: "Concu pour la neige, la glace et le froid" },
    img: catWinter,
    to: "/tires/by-size",
  },
  {
    title: { en: "Performance", fr: "Performance" },
    desc: { en: "Track-grade grip & control", fr: "Adherence et controle haute performance" },
    img: catPerf,
    to: "/tires/by-vehicle",
  },
];

const trustItems = [
  {
    icon: BadgeCheck,
    label: { en: "Fitment-verified", fr: "Compatibilite verifiee" },
    sub: { en: "Vehicle-matched results", fr: "Resultats adaptes au vehicule" },
  },
  {
    icon: Truck,
    label: { en: "Fast shipping", fr: "Livraison rapide" },
    sub: { en: "From regional warehouses", fr: "Depuis nos entrepots regionaux" },
  },
  {
    icon: ShieldCheck,
    label: { en: "Secure checkout", fr: "Paiement securise" },
    sub: { en: "PCI-compliant", fr: "Conforme PCI" },
  },
  {
    icon: Clock,
    label: { en: "Real-time stock", fr: "Stock en direct" },
    sub: { en: "Live availability", fr: "Disponibilite en temps reel" },
  },
];

const steps = [
  {
    n: "01",
    title: { en: "Select your vehicle", fr: "Selectionnez votre vehicule" },
    desc: { en: "Year, make, model, submodel - we match exact OE & extended fitments.", fr: "Annee, marque, modele, sous-modele - correspondance OE et etendue." },
  },
  {
    n: "02",
    title: { en: "Browse compatible tires", fr: "Parcourez les pneus compatibles" },
    desc: { en: "Only see tires that fit your vehicle, every time.", fr: "Affiche uniquement les pneus qui conviennent." },
  },
  {
    n: "03",
    title: { en: "Compare & decide", fr: "Comparez et choisissez" },
    desc: { en: "Filter by price, brand, performance and season.", fr: "Filtrez par prix, marque, performance et saison." },
  },
  {
    n: "04",
    title: { en: "Order with confidence", fr: "Commandez en confiance" },
    desc: { en: "Real-time inventory, transparent pricing, fitment guaranteed.", fr: "Stock en direct, prix transparents et compatibilite garantie." },
  },
];

const why = [
  {
    icon: BadgeCheck,
    t: { en: "Fitment accuracy", fr: "Precision de compatibilite" },
    d: { en: "Powered by TireConnect - vehicle, OE & extended fitment data.", fr: "Propulse par TireConnect - donnees vehicule, OE et etendues." },
  },
  {
    icon: Sparkles,
    t: { en: "Premium brands", fr: "Marques premium" },
    d: { en: "Michelin, Bridgestone, Pirelli, Continental - only top tier.", fr: "Michelin, Bridgestone, Pirelli, Continental - uniquement du haut niveau." },
  },
  {
    icon: ShieldCheck,
    t: { en: "Transparent pricing", fr: "Prix transparents" },
    d: { en: "No hidden fees. Clear stock and shipping at every step.", fr: "Aucun frais cache. Stock et livraison clairs a chaque etape." },
  },
  {
    icon: Wrench,
    t: { en: "Expert support", fr: "Support expert" },
    d: { en: "Talk to certified fitment specialists 7 days a week.", fr: "Echangez avec des specialistes 7 jours sur 7." },
  },
];

const brands = [
  "Michelin",
  "Bridgestone",
  "Continental",
  "Pirelli",
  "Goodyear",
  "Hankook",
  "Yokohama",
  "BFGoodrich",
];

const testimonials = [
  {
    name: "Marcus T.",
    car: "2021 Ford F-150",
    quote: {
      en: "Found the exact OE tire size in seconds. Shipping was fast, fitment perfect.",
      fr: "J'ai trouve la bonne dimension OE en quelques secondes. Livraison rapide et compatibilite parfaite.",
    },
  },
  {
    name: "Priya K.",
    car: "2019 BMW M3",
    quote: {
      en: "The vehicle search is the best I've used. Compared 4 sets in one screen.",
      fr: "La recherche vehicule est la meilleure que j'ai utilisee. J'ai compare 4 ensembles sur un seul ecran.",
    },
  },
  {
    name: "Jordan R.",
    car: "2022 Subaru WRX",
    quote: {
      en: "Real photos, accurate fitments, no surprises. I'll buy my next set here.",
      fr: "Photos reelles, compatibilite exacte, aucune surprise. J'acheterai mon prochain ensemble ici.",
    },
  },
];

const faqs = [
  {
    q: {
      en: "How does vehicle fitment search work?",
      fr: "Comment fonctionne la recherche par compatibilite vehicule?",
    },
    a: {
      en: "We use TireConnect fitment data to match your year/make/model/submodel to OE and extended fitments.",
      fr: "Nous utilisons les donnees TireConnect pour relier annee, marque, modele et sous-modele aux montes OE et etendues.",
    },
  },
  {
    q: { en: "Do you ship nationwide?", fr: "Livrez-vous partout au pays?" },
    a: {
      en: "Yes. We ship from regional warehouses and most orders arrive in 2 to 4 business days.",
      fr: "Oui. Nous expedions depuis des entrepots regionaux et la plupart des commandes arrivent en 2 a 4 jours ouvrables.",
    },
  },
  {
    q: { en: "Can I return tires?", fr: "Puis-je retourner des pneus?" },
    a: {
      en: "Unmounted, unused tires can be returned within 30 days. Mounted tires are subject to inspection.",
      fr: "Les pneus non montes et non utilises peuvent etre retournes sous 30 jours. Les pneus montes sont soumis a inspection.",
    },
  },
  {
    q: { en: "Do you offer installation?", fr: "Offrez-vous l'installation?" },
    a: {
      en: "We partner with certified installers and can direct you at checkout.",
      fr: "Nous travaillons avec des installateurs certifies et nous pouvons vous orienter au paiement.",
    },
  },
];

export default function Index() {
  const { language, t } = useLanguage();
  const locale = language === "fr" ? "fr" : "en";

  const trustRef = useScrollReveal<HTMLElement>();
  const catRef = useScrollReveal<HTMLElement>();
  const howRef = useScrollReveal<HTMLElement>();
  const whyRef = useScrollReveal<HTMLElement>();
  const brandsRef = useScrollReveal<HTMLElement>();
  const testiRef = useScrollReveal<HTMLElement>();
  const faqRef = useScrollReveal<HTMLElement>();
  const ctaRef = useScrollReveal<HTMLElement>();

  const shopRedirect =
    typeof window !== "undefined" ? `${window.location.origin}/shop` : "/shop";

  return (
    <>
      <section className="relative overflow-hidden surface-dark">
        <div className="absolute inset-0">
          <img
            src={heroImg}
            alt=""
            className="h-full w-full object-cover opacity-40"
            width={1920}
            height={1080}
          />
          <div className="absolute inset-0 bg-gradient-to-r from-metal-900 via-metal-900/85 to-transparent" />
        </div>
        <div className="container-page relative grid gap-10 py-16 sm:py-20 lg:grid-cols-12 lg:py-28">
          <div className="animate-fade-up space-y-6 lg:col-span-7">
            <Badge
              variant="outline"
              className="border-white/20 bg-white/5 text-white/80"
            >
              <Sparkles className="mr-1.5 h-3 w-3 text-brand" />
              {t("Fitment-first tire shopping", "Magasinage de pneus axe compatibilite")}
            </Badge>
            <h1 className="font-display text-4xl font-bold leading-tight text-white sm:text-5xl lg:text-6xl">
              {t("The right tires.", "Les bons pneus.")}
              <br />
              <span className="text-gradient-brand">{t("Guaranteed to fit.", "Compatibilite garantie.")}</span>
            </h1>
            <p className="max-w-xl text-base text-white/70 sm:text-lg">
              {t(
                "Search by your exact vehicle or tire size. See real-time inventory across top brands - backed by certified fitment data and expert support.",
                "Recherchez par vehicule exact ou par dimension. Voyez le stock en temps reel des meilleures marques, avec donnees certifiees et support expert.",
              )}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                asChild
                size="lg"
                className="bg-brand text-brand-foreground shadow-glow hover:bg-brand/90"
              >
                <Link to="/shop">
                  {t("Shop Tires", "Magasiner")} <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-white/25 bg-white/5 text-white hover:bg-white/10 hover:text-white"
              >
                <Link to="/tires/by-vehicle">
                  <Search className="mr-2 h-4 w-4" /> {t("Search by Vehicle", "Recherche par vehicule")}
                </Link>
              </Button>
            </div>
          </div>
          <div className="lg:col-span-5">
            <Card className="rounded-xl border-white/10 bg-white p-4 shadow-lift sm:p-5">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5 text-brand" /> {t("Quick search", "Recherche rapide")}
              </div>
              <TireConnectWidget locale={locale} kind="search" redirectUrl={shopRedirect} />
              <p className="mt-3 text-xs text-muted-foreground">
                {t("Full catalog on", "Catalogue complet sur")} {" "}
                <Link
                  to="/shop"
                  className="font-semibold text-brand hover:underline"
                >
                  /shop
                </Link>
                .
              </p>
            </Card>
          </div>
        </div>
        <div
          className="absolute bottom-8 left-1/2 flex -translate-x-1/2 flex-col items-center gap-2 text-white/50"
          aria-hidden="true"
        >
          <div className="hero-scroll-line" />
          <span className="text-[10px] font-semibold uppercase tracking-[0.2em]">
            {t("Scroll", "Defiler")}
          </span>
        </div>
      </section>

      <BrandTicker />

      <section
        ref={trustRef}
        className="reveal border-y border-border bg-secondary/40"
      >
        <div className="container-page grid grid-cols-1 gap-4 py-6 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4 stagger">
          {trustItems.map(({ icon: Icon, label, sub }) => (
            <div key={label.en} className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-foreground/5 text-brand">
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-foreground">
                  {language === "fr" ? label.fr : label.en}
                </div>
                <div className="text-xs text-muted-foreground">{language === "fr" ? sub.fr : sub.en}</div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section ref={catRef} className="reveal container-page py-16 sm:py-20">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div>
            <h2 className="text-3xl font-bold sm:text-4xl">{t("Shop by category", "Magasiner par categorie")}</h2>
            <p className="mt-2 text-muted-foreground">
              {t("Curated for every season, every drive.", "Selection pour chaque saison et chaque type de conduite.")}
            </p>
          </div>
          <Button asChild variant="ghost" className="hidden sm:inline-flex">
            <Link to="/shop">
              {t("Browse all", "Tout voir")} <ArrowRight className="ml-1 h-4 w-4" />
            </Link>
          </Button>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 stagger">
          {categories.map((c) => (
            <Link
              key={c.title.en}
              to={c.to}
              className="group relative overflow-hidden rounded-xl border border-border bg-card shadow-card transition-all hover:-translate-y-0.5 hover:shadow-lift"
            >
              <div className="aspect-[4/5] overflow-hidden bg-secondary">
                <img
                  src={c.img}
                  alt={language === "fr" ? c.title.fr : c.title.en}
                  loading="lazy"
                  className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              </div>
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-metal-900/95 via-metal-900/60 to-transparent p-5">
                <div className="text-lg font-bold text-white">{language === "fr" ? c.title.fr : c.title.en}</div>
                <div className="text-sm text-white/70">{language === "fr" ? c.desc.fr : c.desc.en}</div>
                <div className="mt-3 inline-flex items-center text-xs font-semibold text-brand">
                  {t("Shop now", "Magasiner")}
                  <ArrowRight className="ml-1 h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                </div>
              </div>
            </Link>
          ))}
        </div>
      </section>

      <section
        ref={howRef}
        className="reveal border-y border-border bg-secondary/40"
      >
        <div className="container-page py-16 sm:py-20">
          <div className="mx-auto mb-12 max-w-2xl text-center">
            <h2 className="text-3xl font-bold sm:text-4xl">{t("How it works", "Comment ca marche")}</h2>
            <p className="mt-3 text-muted-foreground">
              {t("From vehicle to checkout in four steps - no guesswork.", "Du vehicule au paiement en 4 etapes - sans approximation.")}
            </p>
          </div>
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4 stagger">
            {steps.map((s) => (
              <Card key={s.n} className="relative overflow-hidden p-6">
                <div className="font-display text-5xl font-bold text-brand/15">
                  {s.n}
                </div>
                <h3 className="mt-2 text-lg font-semibold">{language === "fr" ? s.title.fr : s.title.en}</h3>
                <p className="mt-2 text-sm text-muted-foreground">{language === "fr" ? s.desc.fr : s.desc.en}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section
        ref={whyRef}
        className="reveal border-y border-border bg-secondary/40"
      >
        <div className="container-page py-16 sm:py-20">
          <div className="mx-auto mb-12 max-w-2xl text-center">
            <h2 className="text-3xl font-bold sm:text-4xl">
              {t("Why drivers choose Simply Tires", "Pourquoi les conducteurs choisissent Simply Tires")}
            </h2>
            <p className="mt-3 text-muted-foreground">
              {t("Built for serious shoppers who care about fit, value, and time.", "Concu pour les clients qui veulent la bonne monte, le bon prix et un service rapide.")}
            </p>
          </div>
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4 stagger">
            {why.map(({ icon: Icon, t: title, d }) => (
              <Card key={title.en} className="p-6">
                <div className="flex h-11 w-11 items-center justify-center rounded-md bg-brand/10 text-brand">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="mt-4 text-lg font-semibold">{language === "fr" ? title.fr : title.en}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{language === "fr" ? d.fr : d.en}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section ref={brandsRef} className="reveal container-page py-16">
        <div className="mb-6 text-center text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t("Trusted tire brands we stock", "Marques de pneus de confiance en stock")}
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8 stagger">
          {brands.map((b) => (
            <div
              key={b}
              className="flex h-14 items-center justify-center rounded-md border border-border bg-card font-display text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
            >
              {b}
            </div>
          ))}
        </div>
      </section>

      <section ref={testiRef} className="reveal container-page pb-20">
        <div className="mx-auto mb-10 max-w-2xl text-center">
          <h2 className="text-3xl font-bold sm:text-4xl">{t("What drivers say", "Ce que disent les clients")}</h2>
          <p className="mt-3 text-muted-foreground">
            {t("Real reviews from real owners.", "De vrais avis de vrais proprietaires.")}
          </p>
        </div>
        <div className="grid gap-5 md:grid-cols-3 stagger">
          {testimonials.map((item) => (
            <Card key={item.name} className="p-6">
              <div className="flex gap-0.5 text-warning">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star key={i} className="h-4 w-4 fill-warning" />
                ))}
              </div>
              <p className="mt-3 text-sm text-foreground">"{language === "fr" ? item.quote.fr : item.quote.en}"</p>
              <div className="mt-4 border-t border-border pt-3">
                <div className="text-sm font-semibold">{item.name}</div>
                <div className="text-xs text-muted-foreground">{item.car}</div>
              </div>
            </Card>
          ))}
        </div>
      </section>

      <section ref={faqRef} className="reveal container-page pb-20">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h2 className="text-3xl font-bold sm:text-4xl">{t("Frequently asked", "Questions frequentes")}</h2>
            <p className="mt-3 text-muted-foreground">
              {t("Quick answers to common shopping and fitment questions.", "Reponses rapides aux questions de magasinage et de compatibilite.")}
            </p>
            <Button asChild variant="outline" className="mt-5">
              <Link to="/faq">{t("All FAQs", "Toutes les FAQ")}</Link>
            </Button>
          </div>
          <div className="lg:col-span-8">
            <Accordion type="single" collapsible className="w-full">
              {faqs.map((f, i) => (
                <AccordionItem key={i} value={`f${i}`}>
                  <AccordionTrigger className="text-left">
                    {language === "fr" ? f.q.fr : f.q.en}
                  </AccordionTrigger>
                  <AccordionContent className="text-muted-foreground">
                    {language === "fr" ? f.a.fr : f.a.en}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </div>
      </section>

      <section ref={ctaRef} className="reveal container-page pb-24">
        <Card className="overflow-hidden bg-gradient-hero p-6 text-white sm:p-10 lg:p-14">
          <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-7">
              <h2 className="font-display text-3xl font-bold sm:text-4xl">
                {t("Ready to find the right tires for your vehicle?", "Pret a trouver les bons pneus pour votre vehicule?")}
              </h2>
              <p className="mt-3 max-w-xl text-white/70">
                {t("Search by vehicle in seconds - fitment guaranteed.", "Recherche par vehicule en quelques secondes - compatibilite garantie.")}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 lg:col-span-5 lg:justify-end">
              <Button
                asChild
                size="lg"
                className="bg-brand text-brand-foreground hover:bg-brand/90"
              >
                <Link to="/tires/by-vehicle">{t("Search by Vehicle", "Recherche par vehicule")}</Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-white/25 bg-white/5 text-white hover:bg-white/10 hover:text-white"
              >
                <Link to="/shop">{t("Browse tires", "Voir les pneus")}</Link>
              </Button>
            </div>
          </div>
        </Card>
      </section>
    </>
  );
}
