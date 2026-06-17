import { Link, useLocation } from "react-router-dom";
import { useMemo, useState } from "react";
import { Mail, Loader2, CheckCircle2, LockKeyhole, Phone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/brand/Logo";
import { useLanguage } from "@/context/LanguageContext";
import { ApiError, apiRequest } from "@/lib/api";

type AccountSetupResponse = {
  ok: boolean;
  token: string;
};

export default function ForgotPassword() {
  const location = useLocation();
  const { t } = useLanguage();
  const prefilledEmail = useMemo(
    () => new URLSearchParams(location.search).get("email") ?? "",
    [location.search],
  );
  const [email, setEmail] = useState(prefilledEmail);
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.includes("@")) {
      toast.error(t("Enter a valid email", "Entrez une adresse courriel valide"));
      return;
    }
    if (!phone.trim()) {
      toast.error(t("Enter your phone number", "Entrez votre numero de telephone"));
      return;
    }
    if (password.length < 8) {
      toast.error(t("Password must be at least 8 characters", "Le mot de passe doit avoir au moins 8 caracteres"));
      return;
    }
    if (password !== confirmPassword) {
      toast.error(t("Passwords do not match", "Les mots de passe ne correspondent pas"));
      return;
    }

    setLoading(true);
    try {
      await apiRequest<AccountSetupResponse>("/api/v1/auth/account-setup/", {
        method: "POST",
        body: {
          email,
          phone,
          password,
          confirmPassword,
        },
      });
      setSent(true);
      toast.success(t("Password set successfully. You can now login.", "Mot de passe defini. Vous pouvez maintenant vous connecter."));
    } catch (error) {
      if (error instanceof ApiError) {
        toast.error(error.message || t("Could not set password.", "Impossible de definir le mot de passe."));
      } else {
        toast.error(t("Could not set password.", "Impossible de definir le mot de passe."));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-secondary/30">
      <Card className="w-full max-w-md p-8">
        <Logo />
        <div className="mt-6">
          {sent ? (
            <div className="text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success/10 text-success">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-xl font-bold">{t("Password set", "Mot de passe defini")}</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {t("Your password was created for", "Votre mot de passe a ete cree pour")} <span className="text-foreground">{email}</span>.
              </p>
              <Button asChild className="mt-6 w-full">
                <Link to={`/login?email=${encodeURIComponent(email)}`}>{t("Go to login", "Aller a la connexion")}</Link>
              </Button>
            </div>
          ) : (
            <>
              <h2 className="text-2xl font-bold">{t("Set your password", "Definir votre mot de passe")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Verify your account with email + phone, then choose a new password.", "Verifiez votre compte avec courriel + telephone, puis choisissez un nouveau mot de passe.")}
              </p>
              <form className="mt-6 space-y-4" onSubmit={onSubmit}>
                <div className="space-y-1.5">
                  <Label htmlFor="em">{t("Email", "Courriel")}</Label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="em"
                      type="email"
                      className="pl-9"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ph">{t("Phone", "Telephone")}</Label>
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="ph"
                      type="text"
                      className="pl-9"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pwd">{t("New password", "Nouveau mot de passe")}</Label>
                  <div className="relative">
                    <LockKeyhole className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="pwd"
                      type="password"
                      className="pl-9"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cpwd">{t("Confirm password", "Confirmer le mot de passe")}</Label>
                  <div className="relative">
                    <LockKeyhole className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      id="cpwd"
                      type="password"
                      className="pl-9"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                </div>
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("Setting password...", "Definition du mot de passe...")}
                    </>
                  ) : (
                    t("Set password", "Definir le mot de passe")
                  )}
                </Button>
                <div className="text-center text-sm text-muted-foreground">
                  <Link to="/login" className="hover:underline">
                    {t("Back to login", "Retour a la connexion")}
                  </Link>
                </div>
              </form>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
