import { useNavigate } from "react-router-dom";
import { useState } from "react";
import { Car, ArrowLeft, ArrowRight, CheckCircle2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import VehicleSelector, { type VehicleSelection } from "@/components/search/VehicleSelector";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { Logo } from "@/components/brand/Logo";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export default function Onboarding() {
  const navigate = useNavigate();
  const { user, completeOnboarding } = useAuth();
  const { language, t } = useLanguage();

  const STEPS = [
    t("Welcome", "Bienvenue"),
    t("Intent", "Objectif"),
    t("Vehicle", "Vehicule"),
    t("Search method", "Methode de recherche"),
    t("Preferences", "Preferences"),
    t("Done", "Termine"),
  ];

  const intents = [
    { v: "daily", label: t("Daily driver", "Usage quotidien"), desc: t("A reliable set for everyday driving", "Un ensemble fiable pour tous les jours") },
    { v: "winter", label: t("Winter setup", "Configuration hiver"), desc: t("Dedicated snow/ice-ready tires", "Pneus dedies neige et glace") },
    { v: "performance", label: t("Performance", "Performance"), desc: t("Summer / track-oriented tires", "Pneus ete / orientee piste") },
  ];

  const methods = [
    { v: "vehicle", label: t("By Vehicle", "Par vehicule"), desc: t("Year, Make, Model, Submodel", "Annee, marque, modele, sous-modele") },
    { v: "size", label: t("By Tire Size", "Par dimension"), desc: t("Width / Aspect / Diameter", "Largeur / Ratio / Diametre") },
  ];

  const seasons = [
    t("All season", "4 saisons"),
    t("Summer", "Ete"),
    t("Winter", "Hiver"),
    t("All terrain", "Tout-terrain"),
  ];

  const [step, setStep] = useState(0);
  const [intent, setIntent] = useState<"daily" | "winter" | "performance" | undefined>();
  const [vehicle, setVehicle] = useState<VehicleSelection>({});
  const [method, setMethod] = useState<"vehicle" | "size" | undefined>();
  const [budget, setBudget] = useState<string | undefined>();
  const [season, setSeason] = useState<string | undefined>();

  const total = STEPS.length;
  const pct = Math.round((step / (total - 1)) * 100);

  const next = () => {
    if (step === 1 && !intent) { toast.error(t("Please choose an option", "Veuillez choisir une option")); return; }
    if (step === 2 && (!vehicle.year || !vehicle.make || !vehicle.model)) { toast.error(t("Please select your vehicle", "Veuillez selectionner votre vehicule")); return; }
    if (step === 3 && !method) { toast.error(t("Please choose a search method", "Veuillez choisir une methode de recherche")); return; }
    setStep((s) => Math.min(s + 1, total - 1));
  };
  const back = () => setStep((s) => Math.max(s - 1, 0));

  const finish = () => {
    completeOnboarding(
      { intent, searchMethod: method, budget, season },
      vehicle.year && vehicle.make && vehicle.model
        ? { year: Number(vehicle.year), make: vehicle.make!, model: vehicle.model!, submodel: vehicle.submodel ?? "Base" }
        : undefined,
    );
    toast.success(t("Setup complete", "Configuration terminee"));
    navigate("/dashboard", { replace: true });
  };

  return (
    <div className="min-h-screen bg-secondary/30 py-10">
      <div className="container-page max-w-3xl">
        <div className="flex items-center justify-between">
          <Logo />
          <Button variant="ghost" size="sm" onClick={() => navigate("/dashboard")}>{t("Skip for now", "Passer pour l'instant")}</Button>
        </div>

        <div className="mt-6 flex items-center justify-between text-xs text-muted-foreground">
          <span>{t("Step", "Etape")} {step + 1} {t("of", "sur")} {total}</span>
          <span>{STEPS[step]}</span>
        </div>
        <Progress value={pct} className="mt-2" />

        <Card className="mt-6 p-8 sm:p-10 animate-fade-in">
          {step === 0 && (
            <div className="text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-brand/10 text-brand"><Sparkles className="h-6 w-6" /></div>
              <h2 className="mt-4 text-2xl font-bold">{t("Welcome", "Bienvenue")}{user?.firstName ? `, ${user.firstName}` : ""}</h2>
              <p className="mt-2 text-muted-foreground max-w-md mx-auto">{t("Let's set up your account so we can show you fitment-matched products and skip the guesswork.", "Configurons votre compte pour afficher les produits compatibles et eviter les erreurs.")}</p>
            </div>
          )}

          {step === 1 && (
            <>
              <h2 className="text-2xl font-bold">{t("What are you shopping for?", "Que cherchez-vous?")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("Pick what brought you to Simply Tires today.", "Choisissez ce qui vous amene chez Simply Tires aujourd'hui.")}</p>
              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                {intents.map((opt) => (
                  <button
                    key={opt.v}
                    onClick={() => setIntent(opt.v as typeof intent)}
                    className={cn(
                      "rounded-lg border p-5 text-left transition-all hover:border-brand hover:shadow-card",
                      intent === opt.v ? "border-brand bg-brand/5 ring-2 ring-brand/30" : "border-border bg-card",
                    )}
                  >
                    <div className="font-semibold">{opt.label}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h2 className="text-2xl font-bold flex items-center gap-2"><Car className="h-5 w-5 text-brand" /> {t("Add your primary vehicle", "Ajoutez votre vehicule principal")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("We'll use this to show only fitment-compatible products.", "Nous utiliserons ceci pour afficher uniquement les produits compatibles.")}</p>
              <div className="mt-6"><VehicleSelector value={vehicle} onChange={setVehicle} /></div>
            </>
          )}

          {step === 3 && (
            <>
              <h2 className="text-2xl font-bold">{t("Preferred search method", "Methode de recherche preferee")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("We'll default to this when you start a new search.", "Cette methode sera utilisee par defaut.")}</p>
              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                {methods.map((opt) => (
                  <button
                    key={opt.v}
                    onClick={() => setMethod(opt.v as typeof method)}
                    className={cn(
                      "rounded-lg border p-5 text-left transition-all hover:border-brand",
                      method === opt.v ? "border-brand bg-brand/5 ring-2 ring-brand/30" : "border-border bg-card",
                    )}
                  >
                    <div className="font-semibold">{opt.label}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <h2 className="text-2xl font-bold">{t("A few preferences", "Quelques preferences")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("Optional - helps us recommend the right products.", "Optionnel - nous aide a recommander les bons produits.")}</p>
              <div className="mt-6 space-y-6">
                <div>
                  <div className="mb-2 text-sm font-semibold">{t("Budget per tire", "Budget par pneu")}</div>
                  <div className="flex flex-wrap gap-2">
                    {[t("Under $100", "Moins de 100$"), "$100-$200", "$200-$400", "$400+"].map((b) => (
                      <button key={b} onClick={() => setBudget(b)} className={cn("rounded-full border px-4 py-1.5 text-sm transition-colors", budget === b ? "border-brand bg-brand/10 text-brand" : "border-border hover:bg-secondary")}>{b}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-2 text-sm font-semibold">{t("Seasonal preference", "Preference saisonniere")}</div>
                  <div className="flex flex-wrap gap-2">
                    {seasons.map((s) => (
                      <button key={s} onClick={() => setSeason(s)} className={cn("rounded-full border px-4 py-1.5 text-sm transition-colors", season === s ? "border-brand bg-brand/10 text-brand" : "border-border hover:bg-secondary")}>{s}</button>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}

          {step === 5 && (
            <div className="text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success/10 text-success"><CheckCircle2 className="h-6 w-6" /></div>
              <h2 className="mt-4 text-2xl font-bold">{t("You're all set", "Tout est pret")}</h2>
              <p className="mt-2 text-muted-foreground max-w-md mx-auto">{t("Your preferences are saved. Jump into your dashboard or start shopping right away.", "Vos preferences sont enregistrees. Accedez au tableau de bord ou commencez vos achats.")}</p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Button onClick={finish}>{t("Go to dashboard", "Aller au tableau de bord")}</Button>
                <Button variant="outline" onClick={() => { finish(); navigate("/shop"); }}>{t("Start shopping", "Commencer les achats")}</Button>
              </div>
            </div>
          )}

          {step < 5 && (
            <div className="mt-8 flex items-center justify-between">
              <Button variant="ghost" onClick={back} disabled={step === 0}><ArrowLeft className="mr-2 h-4 w-4" /> {t("Back", "Retour")}</Button>
              <Button onClick={next}>{step === 4 ? t("Review", "Verifier") : t("Continue", "Continuer")} <ArrowRight className="ml-2 h-4 w-4" /></Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
