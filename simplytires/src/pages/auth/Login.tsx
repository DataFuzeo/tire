import { Link, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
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
import { ApiError } from "@/lib/api";

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useLanguage();
  const routeState = location.state as { from?: string } | undefined;
  const { login } = useAuth();

  const schema = z.object({
    email: z.string().trim().email(t("Enter a valid email", "Entrez une adresse courriel valide")).max(255),
    password: z.string().min(6, t("At least 6 characters", "Au moins 6 caracteres")).max(100),
  });

  const prefilledEmail = useMemo(
    () => new URLSearchParams(location.search).get("email") ?? "",
    [location.search],
  );
  const [show, setShow] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [email, setEmail] = useState(prefilledEmail);
  const [password, setPassword] = useState("");
  const [isShaking, setIsShaking] = useState(false);

  useEffect(() => {
    setEmail(prefilledEmail);
  }, [prefilledEmail]);

  const triggerShake = () => {
    setIsShaking(true);
    setTimeout(() => setIsShaking(false), 500);
  };

  const validateField = (name: "email" | "password", value: string) => {
    const result = schema.shape[name].safeParse(value);
    setErrors((prev) => ({
      ...prev,
      [name]: result.success ? "" : result.error.errors[0].message,
    }));
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = schema.safeParse({ email, password });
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
      const user = await login(email, password);
      toast.success(`${t("Welcome back", "Bon retour")}, ${user.firstName}`);
      const defaultPath =
        user.role === "superadmin"
          ? "/superadmin"
          : user.role === "staff"
            ? "/staff/loans"
            : "/dashboard";
      const dest = routeState?.from && routeState.from !== "/login"
        ? routeState.from
        : defaultPath;
      navigate(dest, { replace: true });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        const details = (error.details ?? {}) as { code?: string; setupPath?: string; detail?: string };
        if (details.code === "password_setup_required") {
          toast.info(details.detail || t("Please set your password before first login.", "Veuillez definir votre mot de passe avant la premiere connexion."));
          navigate(details.setupPath || `/forgot-password?email=${encodeURIComponent(email)}`);
          return;
        }
      }
      toast.error(t("Login failed. Please try again.", "Echec de connexion. Veuillez reessayer."));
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
          <h1 className="mt-10 font-display text-4xl font-bold">{t("Back to the garage.", "Retour au garage.")}</h1>
          <p className="mt-4 text-white/70">{t("Track orders, manage saved vehicles, and re-order in a tap.", "Suivez vos commandes, gerez vos vehicules et recommandez rapidement.")}</p>
        </div>
      </div>
      <div className="flex items-center justify-center p-6">
        <Card className="w-full max-w-md p-8">
          <div className="lg:hidden mb-6"><Logo /></div>
          <h2 className="text-2xl font-bold">{t("Welcome back", "Bon retour")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("Sign in to your Simply Tires account.", "Connectez-vous a votre compte Simply Tires.")}</p>
          <form
            className={cn("mt-6 space-y-4", isShaking && "animate-shake")}
            onSubmit={onSubmit}
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="email">{t("Email", "Courriel")}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => validateField("email", email)}
                aria-invalid={!!errors.email}
                className={cn(errors.email && "border-destructive focus-visible:ring-destructive/50")}
              />
              {errors.email && <p className="text-xs text-destructive animate-slide-in-right">{errors.email}</p>}
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">{t("Password", "Mot de passe")}</Label>
                <Link to="/forgot-password" className="text-xs text-brand hover:underline">{t("Forgot?", "Oublie?")}</Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={show ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onBlur={() => validateField("password", password)}
                  aria-invalid={!!errors.password}
                  className={cn(errors.password && "border-destructive focus-visible:ring-destructive/50")}
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground transition-colors"
                  aria-label={t("Toggle password", "Afficher/Masquer le mot de passe")}
                >
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password && <p className="text-xs text-destructive animate-slide-in-right">{errors.password}</p>}
            </div>
            <div className="flex items-center gap-2">
              <Checkbox id="remember" />
              <Label htmlFor="remember" className="text-sm font-normal text-muted-foreground">{t("Remember me", "Se souvenir de moi")}</Label>
            </div>
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("Signing in...", "Connexion en cours...")}</> : t("Sign in", "Se connecter")}
            </Button>
          </form>
          <div className="mt-6 text-center text-sm text-muted-foreground">
            {t("New to Simply Tires?", "Nouveau sur Simply Tires?")} <Link to="/signup" className="font-semibold text-foreground hover:underline">{t("Create an account", "Creer un compte")}</Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
