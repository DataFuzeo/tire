import { Link, useNavigate } from "react-router-dom";
import { useState, useMemo } from "react";
import { Eye, EyeOff, Loader2, CheckCircle2 } from "lucide-react";
import { z } from "zod";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { Logo } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";

export default function Signup() {
  const navigate = useNavigate();
  const { signup } = useAuth();
  const { t } = useLanguage();
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showPw, setShowPw] = useState(false);
  const [showCf, setShowCf] = useState(false);
  const [isShaking, setIsShaking] = useState(false);
  const [form, setForm] = useState({
    firstName: "", lastName: "", email: "", password: "", confirm: "", phone: "", terms: false,
  });

  const schema = z.object({
    firstName: z.string().trim().min(1, t("Required", "Requis")).max(60),
    lastName: z.string().trim().min(1, t("Required", "Requis")).max(60),
    email: z.string().trim().email(t("Enter a valid email", "Entrez une adresse courriel valide")).max(255),
    password: z.string().min(8, t("Min 8 characters", "Min 8 caracteres")).max(100),
    confirm: z.string(),
    phone: z.string().trim().max(20).optional().or(z.literal("")),
    terms: z.literal(true, { errorMap: () => ({ message: t("You must accept the terms", "Vous devez accepter les conditions") }) }),
  }).refine((d) => d.password === d.confirm, { path: ["confirm"], message: t("Passwords don't match", "Les mots de passe ne correspondent pas") });

  const set = (k: keyof typeof form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  const strength = useMemo(() => {
    const p = form.password;
    if (!p) return 0;
    let s = 0;
    if (p.length >= 8) s++;
    if (p.length >= 12) s++;
    if (/[A-Z]/.test(p)) s++;
    if (/[0-9]/.test(p)) s++;
    if (/[^A-Za-z0-9]/.test(p)) s++;
    return s;
  }, [form.password]);

  const strengthMeta = [
    { label: "", color: "bg-border" },
    { label: t("Very weak", "Tres faible"), color: "bg-destructive" },
    { label: t("Weak", "Faible"), color: "bg-destructive/70" },
    { label: t("Fair", "Moyen"), color: "bg-warning" },
    { label: t("Strong", "Fort"), color: "bg-success" },
    { label: t("Very strong", "Tres fort"), color: "bg-green-500" },
  ][strength];

  const triggerShake = () => {
    setIsShaking(true);
    setTimeout(() => setIsShaking(false), 500);
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = schema.safeParse(form);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      parsed.error.errors.forEach((er) => { errs[er.path[0] as string] = er.message; });
      setErrors(errs);
      triggerShake();
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await signup({ firstName: form.firstName, lastName: form.lastName, email: form.email, password: form.password, phone: form.phone || undefined });
      toast.success(t("Account created", "Compte cree"));
      navigate("/onboarding", { replace: true });
    } catch {
      toast.error(t("Signup failed. Please check your info and try again.", "Echec de l'inscription. Verifiez vos informations et reessayez."));
      triggerShake();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2">
      <div className="hidden lg:flex relative overflow-hidden bg-gradient-hero items-center p-12">
        <div className="relative z-10 max-w-md text-white">
          <Logo variant="light" />
          <h1 className="mt-10 font-display text-4xl font-bold">{t("Join Simply Tires.", "Rejoignez Simply Tires.")}</h1>
          <p className="mt-4 text-white/70">{t("Save vehicles, track orders, and unlock fitment-matched recommendations across all top brands.", "Sauvegardez vos vehicules, suivez vos commandes et accedez aux recommandations compatibles.")}</p>
        </div>
      </div>
      <div className="flex items-center justify-center p-6">
        <Card className="w-full max-w-md p-8">
          <div className="lg:hidden mb-6"><Logo /></div>
          <h2 className="text-2xl font-bold">{t("Create your account", "Creez votre compte")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("Free, takes less than a minute.", "Gratuit, moins d'une minute.")}</p>
          <form className={cn("mt-6 space-y-4", isShaking && "animate-shake")} onSubmit={onSubmit} noValidate>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="fn">{t("First name", "Prenom")}</Label>
                <Input id="fn" value={form.firstName} onChange={(e) => set("firstName", e.target.value)} aria-invalid={!!errors.firstName} className={cn(errors.firstName && "border-destructive")} />
                {errors.firstName && <p className="text-xs text-destructive animate-slide-in-right">{errors.firstName}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ln">{t("Last name", "Nom")}</Label>
                <Input id="ln" value={form.lastName} onChange={(e) => set("lastName", e.target.value)} aria-invalid={!!errors.lastName} className={cn(errors.lastName && "border-destructive")} />
                {errors.lastName && <p className="text-xs text-destructive animate-slide-in-right">{errors.lastName}</p>}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="em">{t("Email", "Courriel")}</Label>
              <Input id="em" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} aria-invalid={!!errors.email} className={cn(errors.email && "border-destructive")} />
              {errors.email && <p className="text-xs text-destructive animate-slide-in-right">{errors.email}</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ph">{t("Phone", "Telephone")} <span className="text-muted-foreground font-normal">({t("optional", "optionnel")})</span></Label>
              <Input id="ph" type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pw">{t("Password", "Mot de passe")}</Label>
                <div className="relative">
                  <Input id="pw" type={showPw ? "text" : "password"} value={form.password} onChange={(e) => set("password", e.target.value)} aria-invalid={!!errors.password} className={cn(errors.password && "border-destructive")} />
                  <button type="button" onClick={() => setShowPw((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground transition-colors" aria-label={t("Toggle password", "Afficher/Masquer le mot de passe")}>
                    {showPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {form.password.length > 0 && (
                  <div className="space-y-1 animate-fade-in">
                    <div className="flex gap-1">
                      {[1, 2, 3, 4, 5].map((i) => (
                        <div
                          key={i}
                          className={cn(
                            "h-1 flex-1 rounded-full transition-all duration-300",
                            i <= strength ? strengthMeta.color : "bg-border",
                          )}
                        />
                      ))}
                    </div>
                    <p className={cn("text-xs transition-colors duration-200", strengthMeta.color.replace("bg-", "text-"))}>
                      {strengthMeta.label}
                    </p>
                  </div>
                )}
                {errors.password && <p className="text-xs text-destructive animate-slide-in-right">{errors.password}</p>}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cf">{t("Confirm", "Confirmer")}</Label>
                <div className="relative">
                  <Input id="cf" type={showCf ? "text" : "password"} value={form.confirm} onChange={(e) => set("confirm", e.target.value)} aria-invalid={!!errors.confirm} className={cn(errors.confirm && "border-destructive", form.confirm && form.confirm === form.password && "border-success")} />
                  {form.confirm && form.confirm === form.password && (
                    <CheckCircle2 className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-success animate-bounce-in" />
                  )}
                  {form.confirm && form.confirm !== form.password && (
                    <button type="button" onClick={() => setShowCf((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground transition-colors" aria-label={t("Toggle confirm", "Afficher/Masquer la confirmation")}>
                      {showCf ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </div>
                {errors.confirm && <p className="text-xs text-destructive animate-slide-in-right">{errors.confirm}</p>}
              </div>
            </div>
            <div className="flex items-start gap-2 pt-1">
              <Checkbox id="t" checked={form.terms} onCheckedChange={(v) => set("terms", !!v)} />
              <Label htmlFor="t" className="text-xs font-normal text-muted-foreground leading-snug">
                {t("I agree to the", "J'accepte les")} <Link to="/terms" className="text-foreground hover:underline">{t("Terms", "conditions")}</Link> {t("and", "et la")} <Link to="/privacy-policy" className="text-foreground hover:underline">{t("Privacy Policy", "politique de confidentialite")}</Link>.
              </Label>
            </div>
            {errors.terms && <p className="text-xs text-destructive animate-slide-in-right">{errors.terms}</p>}
            <Button type="submit" className="w-full transition-all duration-200 active:scale-[0.98]" disabled={submitting}>
              {submitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("Creating...", "Creation...")}</> : t("Create account", "Creer le compte")}
            </Button>
          </form>
          <div className="mt-6 text-center text-sm text-muted-foreground">
            {t("Already have an account?", "Vous avez deja un compte?")} <Link to="/login" className="font-semibold text-foreground hover:underline">{t("Sign in", "Se connecter")}</Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
