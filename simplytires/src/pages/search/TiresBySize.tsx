import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Car,
  CheckCircle2,
  HelpCircle,
  Info,
  Loader2,
  Ruler,
  Search,
  Snowflake,
  SplitSquareHorizontal,
  Sun,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import Breadcrumbs from "@/components/common/Breadcrumbs";
import { useLanguage } from "@/context/LanguageContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import TireConnectWidget, {
  type TCWidgetInstance,
} from "@/components/widgets/TireConnectWidget";
import {
  ASPECT_RATIOS,
  RIM_DIAMETERS,
  TIRE_WIDTHS,
} from "@/lib/mockCatalog";

type Season = "all" | "summer" | "winter" | "all_season";

const sizeHelp = [
  {
    icon: Ruler,
    title: { en: "Read your sidewall", fr: "Lire le flanc du pneu" },
    desc: { en: "Look for a code like 225/45R17 printed on the tire sidewall.", fr: "Cherchez un code comme 225/45R17 sur le flanc du pneu." },
  },
  {
    icon: Car,
    title: { en: "Check the driver door", fr: "Verifier la porte conducteur" },
    desc: { en: "The factory tire size sticker is on the driver-side door jamb.", fr: "L'etiquette de dimension d'origine est sur le montant de la porte conducteur." },
  },
  {
    icon: HelpCircle,
    title: { en: "Owner's manual", fr: "Manuel du vehicule" },
    desc: { en: "Every vehicle manual lists the recommended tire size and pressure.", fr: "Chaque manuel indique la dimension et la pression recommandees." },
  },
];

export default function TiresBySize() {
  const { language, t } = useLanguage();
  const locale = language === "fr" ? "fr" : "en";

  const SEASONS: { value: Season; label: string; icon: typeof Sun }[] = [
    { value: "all", label: t("Any season", "Toutes saisons"), icon: Sparkles },
    { value: "summer", label: t("Summer", "Ete"), icon: Sun },
    { value: "all_season", label: t("All-season", "4 saisons"), icon: Car },
    { value: "winter", label: t("Winter", "Hiver"), icon: Snowflake },
  ];

  const [width, setWidth] = useState<string | undefined>();
  const [aspect, setAspect] = useState<string | undefined>();
  const [rim, setRim] = useState<string | undefined>();

  const [staggered, setStaggered] = useState(false);
  const [rearWidth, setRearWidth] = useState<string | undefined>();
  const [rearAspect, setRearAspect] = useState<string | undefined>();
  const [rearRim, setRearRim] = useState<string | undefined>();

  const [rawSize, setRawSize] = useState("");
  const [season, setSeason] = useState<Season>("all");

  const [widget, setWidget] = useState<TCWidgetInstance | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const widgetContainerRef = useRef<HTMLDivElement>(null);

  const ready = !!widget;

  const scrollToWidget = () => {
    widgetContainerRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const currentSeasonParam = season === "all" ? undefined : season;

  const submitStructured = () => {
    if (!widget?.searchTiresBySize) {
      toast.error(t("The search widget isn't ready yet - try again in a second.", "Le widget n'est pas encore pret - reessayez dans une seconde."));
      return;
    }
    if (!width || !aspect || !rim) {
      toast.error(t("Please select width, aspect ratio and rim diameter.", "Veuillez choisir la largeur, le ratio et le diametre de jante."));
      return;
    }
    if (staggered && (!rearWidth || !rearAspect || !rearRim)) {
      toast.error(t("Please complete the rear tire size or turn off staggered fitment.", "Veuillez completer la dimension arriere ou desactiver la monte decalee."));
      return;
    }

    setSubmitting(true);
    try {
      widget.searchTiresBySize({
        size: {
          front: {
            size_part_1: width,
            size_part_2: aspect,
            size_part_3: rim,
          },
          ...(staggered && rearWidth && rearAspect && rearRim
            ? {
                rear: {
                  size_part_1: rearWidth,
                  size_part_2: rearAspect,
                  size_part_3: rearRim,
                },
              }
            : {}),
        },
        season_id: currentSeasonParam,
      });
      scrollToWidget();
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Search failed", "La recherche a echoue");
      toast.error(message);
    } finally {
      setTimeout(() => setSubmitting(false), 400);
    }
  };

  const submitRaw = () => {
    if (!widget?.searchTiresByRawSize) {
      toast.error(t("The search widget isn't ready yet - try again in a second.", "Le widget n'est pas encore pret - reessayez dans une seconde."));
      return;
    }
    const cleaned = rawSize.trim();
    if (!cleaned) {
      toast.error(t("Enter a tire size, e.g. 225/45R17.", "Entrez une dimension, ex. 225/45R17."));
      return;
    }
    setSubmitting(true);
    try {
      widget.searchTiresByRawSize({
        size: cleaned,
        season_id: currentSeasonParam,
      });
      scrollToWidget();
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Search failed", "La recherche a echoue");
      toast.error(message);
    } finally {
      setTimeout(() => setSubmitting(false), 400);
    }
  };

  return (
    <div className="container-page py-10">
      <Breadcrumbs
        items={[{ label: t("Shop Tires", "Magasiner les pneus"), to: "/shop" }, { label: t("By Size", "Par dimension") }]}
      />

      <Card className="relative mt-6 overflow-hidden bg-gradient-hero p-6 text-white sm:p-8 lg:p-14">
        <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-8">
            <Badge
              variant="outline"
              className="border-white/20 bg-white/5 text-white/80"
            >
              <Ruler className="mr-1.5 h-3 w-3 text-brand" /> {t("By Tire Size", "Par dimension")}
            </Badge>
            <h1 className="mt-4 font-display text-3xl font-bold sm:text-4xl lg:text-5xl">
              {t("Know your size? Jump right in.", "Vous connaissez la dimension? Commencez maintenant.")}
            </h1>
            <p className="mt-3 max-w-xl text-white/70">
              {t(
                "Enter width, aspect ratio and rim diameter and we'll drop you straight into matching inventory - with live pricing and real-time stock.",
                "Entrez largeur, ratio et diametre de jante pour acceder directement au stock compatible, avec prix en direct.",
              )}
            </p>
            <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/65">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-brand" />
                {t("Staggered fitments supported", "Monte decalee prise en charge")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-brand" />
                {t("Raw size input (e.g. 225/45R17)", "Saisie libre (ex. 225/45R17)")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-brand" />
                {t("Season filtering", "Filtre par saison")}
              </span>
            </div>
          </div>
          <div className="relative hidden lg:col-span-4 lg:block">
            <div className="absolute -right-6 -top-6 h-56 w-56 rounded-full bg-brand/25 blur-3xl" />
            <div className="relative flex h-56 items-center justify-center rounded-2xl border border-white/15 bg-white/5 backdrop-blur-sm">
              <Ruler className="h-24 w-24 text-white/40" />
            </div>
          </div>
        </div>
      </Card>

      <Card className="mt-8 p-6 shadow-card sm:p-8">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold">{t("Enter your tire size", "Entrez votre dimension")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("Two ways to search - pick whichever you prefer.", "Deux methodes de recherche - choisissez celle que vous preferez.")}
            </p>
          </div>
          {!ready && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t("Widget loading...", "Chargement du widget...")}
            </span>
          )}
        </div>

        <Tabs defaultValue="structured">
          <TabsList className="grid w-full max-w-md grid-cols-2">
            <TabsTrigger value="structured" className="gap-2">
              <SplitSquareHorizontal className="h-4 w-4" />
              <span>{t("Width / Aspect / Rim", "Largeur / Ratio / Jante")}</span>
            </TabsTrigger>
            <TabsTrigger value="raw" className="gap-2">
              <Ruler className="h-4 w-4" />
              <span>{t("Raw size", "Dimension libre")}</span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="structured" className="mt-6 animate-fade-in">
            <div className="grid gap-4 md:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
              <div>
                <Label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("Width", "Largeur")}
                </Label>
                <Select value={width} onValueChange={setWidth}>
                  <SelectTrigger>
                    <SelectValue placeholder="225" />
                  </SelectTrigger>
                  <SelectContent>
                    {TIRE_WIDTHS.map((w) => (
                      <SelectItem key={w} value={w}>
                        {w}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("Aspect ratio", "Ratio")}
                </Label>
                <Select value={aspect} onValueChange={setAspect}>
                  <SelectTrigger>
                    <SelectValue placeholder="45" />
                  </SelectTrigger>
                  <SelectContent>
                    {ASPECT_RATIOS.map((w) => (
                      <SelectItem key={w} value={w}>
                        {w}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("Rim diameter", "Diametre de jante")}
                </Label>
                <Select value={rim} onValueChange={setRim}>
                  <SelectTrigger>
                    <SelectValue placeholder='17"' />
                  </SelectTrigger>
                  <SelectContent>
                    {RIM_DIAMETERS.map((w) => (
                      <SelectItem key={w} value={w}>
                        {w}&quot;
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end">
                <Button
                  onClick={submitStructured}
                  disabled={submitting || !ready}
                  size="lg"
                  className="w-full bg-brand text-brand-foreground hover:bg-brand/90 md:w-auto md:px-8"
                >
                  {submitting ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="mr-2 h-4 w-4" />
                  )}
                  {t("Search", "Rechercher")}
                </Button>
              </div>
            </div>

            <div className="mt-6 rounded-lg border border-border bg-secondary/30 p-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold">
                    {t("Staggered fitment?", "Monte decalee?")}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {t("Different rear size than front - common on RWD performance cars.", "Dimension arriere differente de l'avant - courant sur les voitures performance propulsion.")}
                  </div>
                </div>
                <Switch
                  checked={staggered}
                  onCheckedChange={setStaggered}
                  aria-label={t("Toggle staggered fitment", "Activer la monte decalee")}
                />
              </div>
              {staggered && (
                <div className="mt-4 grid gap-4 md:grid-cols-3 animate-fade-in">
                  <div>
                    <Label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {t("Rear width", "Largeur arriere")}
                    </Label>
                    <Select value={rearWidth} onValueChange={setRearWidth}>
                      <SelectTrigger>
                        <SelectValue placeholder="265" />
                      </SelectTrigger>
                      <SelectContent>
                        {TIRE_WIDTHS.map((w) => (
                          <SelectItem key={w} value={w}>
                            {w}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {t("Rear aspect", "Ratio arriere")}
                    </Label>
                    <Select value={rearAspect} onValueChange={setRearAspect}>
                      <SelectTrigger>
                        <SelectValue placeholder="40" />
                      </SelectTrigger>
                      <SelectContent>
                        {ASPECT_RATIOS.map((w) => (
                          <SelectItem key={w} value={w}>
                            {w}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {t("Rear rim", "Jante arriere")}
                    </Label>
                    <Select value={rearRim} onValueChange={setRearRim}>
                      <SelectTrigger>
                        <SelectValue placeholder='17"' />
                      </SelectTrigger>
                      <SelectContent>
                        {RIM_DIAMETERS.map((w) => (
                          <SelectItem key={w} value={w}>
                            {w}&quot;
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="raw" className="mt-6 animate-fade-in">
            <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
              <div>
                <Label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("Size", "Dimension")}
                </Label>
                <Input
                  value={rawSize}
                  onChange={(e) => setRawSize(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && submitRaw()}
                  placeholder={t("e.g. 225/45R17", "ex. 225/45R17")}
                  className="text-lg"
                  autoCapitalize="none"
                />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {t("Also accepts 225/45ZR17, P225/45R17, LT265/70R17 etc.", "Accepte aussi 225/45ZR17, P225/45R17, LT265/70R17, etc.")}
                </p>
              </div>
              <div className="flex items-end">
                <Button
                  onClick={submitRaw}
                  disabled={submitting || !ready}
                  size="lg"
                  className="w-full bg-brand text-brand-foreground hover:bg-brand/90 sm:w-auto sm:px-8"
                >
                  {submitting ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="mr-2 h-4 w-4" />
                  )}
                  {t("Search", "Rechercher")}
                </Button>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        <div className="mt-6 border-t border-border pt-5">
          <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t("Filter by season", "Filtrer par saison")}
          </div>
          <div className="flex flex-wrap gap-2">
            {SEASONS.map(({ value, label, icon: Icon }) => {
              const active = season === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSeason(value)}
                  className={
                    "inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-medium transition-colors " +
                    (active
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-border bg-card text-foreground hover:bg-secondary")
                  }
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      <section className="mt-10">
        <div
          ref={widgetContainerRef}
          className="mb-4 flex items-end justify-between gap-4 scroll-mt-24"
        >
          <div>
            <h2 className="text-xl font-bold">{t("Results", "Resultats")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("Hit search above and we'll populate matching inventory here.", "Lancez une recherche ci-dessus et les pneus compatibles apparaitront ici.")}
            </p>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card p-2 shadow-card sm:p-4">
          <TireConnectWidget
            locale={locale}
            allowedProducts={["tire"]}
            fitment="extended"
            interceptCheckoutSubmit
            onReady={(w) => setWidget(w)}
          />
        </div>
        <div className="mt-3 flex items-start gap-2 rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span>
            {t("Size search not finding enough options? Try", "La recherche par dimension ne suffit pas? Essayez")}{" "}
            <Link
              to="/tires/by-vehicle"
              className="font-medium text-brand underline-offset-2 hover:underline"
            >
              {t("vehicle search", "la recherche vehicule")}
            </Link>{" "}
            {t("instead.", "a la place.")}
          </span>
        </div>
      </section>

      <section className="mt-12">
        <div className="mb-6">
          <h2 className="text-xl font-bold">{t("Where to find your tire size", "Ou trouver la dimension de vos pneus")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Three quick places to check.", "Trois endroits rapides a verifier.")}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {sizeHelp.map(({ icon: Icon, title, desc }) => (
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
              {t("Not sure?", "Pas certain?")}
            </div>
            <h3 className="mt-1 text-xl font-bold">
              {t("Search by vehicle instead", "Essayez plutot la recherche vehicule")}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("Year, make, model - we'll pick the right size for you.", "Annee, marque, modele - nous trouverons la bonne dimension pour vous.")}
            </p>
          </div>
          <Button asChild size="lg">
            <Link to="/tires/by-vehicle">
              <Car className="mr-2 h-4 w-4" /> {t("Search by vehicle", "Recherche par vehicule")}
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
        </Card>
      </section>
    </div>
  );
}
