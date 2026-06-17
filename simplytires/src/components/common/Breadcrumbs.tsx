import { Link } from "react-router-dom";
import { ChevronRight, Home } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { cn } from "@/lib/utils";

interface Crumb {
  label: string;
  to?: string;
}

export default function Breadcrumbs({ items, className }: { items: Crumb[]; className?: string }) {
  const { t } = useLanguage();
  return (
    <nav aria-label="Breadcrumb" className={cn("flex items-center gap-1.5 text-sm text-muted-foreground", className)}>
      <Link to="/" className="inline-flex items-center gap-1 hover:text-foreground">
        <Home className="h-3.5 w-3.5" />
        <span className="sr-only">{t("Home", "Accueil")}</span>
      </Link>
      {items.map((c, i) => {
        const last = i === items.length - 1;
        return (
          <span key={i} className="flex items-center gap-1.5">
            <ChevronRight className="h-3.5 w-3.5 opacity-50" />
            {last || !c.to ? (
              <span className={cn("font-medium", last && "text-foreground")}>{c.label}</span>
            ) : (
              <Link to={c.to} className="hover:text-foreground">{c.label}</Link>
            )}
          </span>
        );
      })}
    </nav>
  );
}
