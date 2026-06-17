import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/brand/Logo";
import { useLanguage } from "@/context/LanguageContext";

export default function ResetPassword() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const [pw, setPw] = useState("");
  const [cf, setCf] = useState("");
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < 8) { toast.error(t("Password must be at least 8 characters", "Le mot de passe doit avoir au moins 8 caracteres")); return; }
    if (pw !== cf) { toast.error(t("Passwords don't match", "Les mots de passe ne correspondent pas")); return; }
    setLoading(true);
    setTimeout(() => {
      setLoading(false);
      setDone(true);
      toast.success(t("Password updated", "Mot de passe mis a jour"));
      setTimeout(() => navigate("/login"), 1200);
    }, 700);
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-secondary/30">
      <Card className="w-full max-w-md p-8">
        <Logo />
        {done ? (
          <div className="mt-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success/10 text-success">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-xl font-bold">{t("Password updated", "Mot de passe mis a jour")}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{t("Redirecting you to login...", "Redirection vers la connexion...")}</p>
          </div>
        ) : (
          <>
            <h2 className="mt-6 text-2xl font-bold">{t("Set a new password", "Definir un nouveau mot de passe")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("Choose a strong password you haven't used before.", "Choisissez un mot de passe fort que vous n'avez jamais utilise.")}</p>
            <form className="mt-6 space-y-4" onSubmit={submit}>
              <div className="space-y-1.5">
                <Label htmlFor="pw">{t("New password", "Nouveau mot de passe")}</Label>
                <Input id="pw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cf">{t("Confirm new password", "Confirmer le nouveau mot de passe")}</Label>
                <Input id="cf" type="password" value={cf} onChange={(e) => setCf(e.target.value)} />
              </div>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("Updating...", "Mise a jour...")}</> : t("Update password", "Mettre a jour")}
              </Button>
              <div className="text-center text-sm text-muted-foreground"><Link to="/login" className="hover:underline">{t("Back to login", "Retour a la connexion")}</Link></div>
            </form>
          </>
        )}
      </Card>
    </div>
  );
}
