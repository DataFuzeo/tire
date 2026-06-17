import { Link } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/context/LanguageContext";

export default function Unauthorized() {
  const { t } = useLanguage();
  return (
    <div className="min-h-[70vh] flex items-center justify-center container-page">
      <div className="text-center max-w-md">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <ShieldAlert className="h-7 w-7" />
        </div>
        <h1 className="mt-5 text-3xl font-bold">{t("Access denied", "Acces refuse")}</h1>
        <p className="mt-2 text-muted-foreground">{t("You don't have permission to view this page. If you think this is a mistake, contact support.", "Vous n'avez pas la permission de voir cette page. Si vous pensez qu'il s'agit d'une erreur, contactez le support.")}</p>
        <div className="mt-6 flex justify-center gap-3">
          <Button asChild><Link to="/">{t("Back home", "Retour accueil")}</Link></Button>
          <Button asChild variant="outline"><Link to="/dashboard">{t("My dashboard", "Mon tableau de bord")}</Link></Button>
        </div>
      </div>
    </div>
  );
}
