import Breadcrumbs from "@/components/common/Breadcrumbs";
import { useLanguage } from "@/context/LanguageContext";

export default function Legal({ title, kind }: { title: string; kind: "privacy" | "terms" }) {
  const { language, t } = useLanguage();
  const localizedTitle =
    kind === "privacy"
      ? t("Privacy Policy", "Politique de confidentialite")
      : t("Terms of Service", "Conditions d'utilisation");

  return (
    <div className="container-page py-10">
      <Breadcrumbs items={[{ label: localizedTitle }]} />
      <article className="mt-6 prose prose-neutral max-w-3xl">
        <h1 className="text-3xl font-bold">{localizedTitle || title}</h1>
        <p className="mt-3 text-muted-foreground">
          {t("Last updated:", "Derniere mise a jour :")} {new Date().toLocaleDateString(language === "fr" ? "fr-CA" : "en-CA")}
        </p>
        <p className="mt-6 text-muted-foreground">
          {kind === "privacy"
            ? t(
                "We respect your privacy. This page outlines what data we collect, how we use it, and your rights. We never sell personal information to third parties.",
                "Nous respectons votre vie privee. Cette page decrit les donnees collectees, leur utilisation et vos droits. Nous ne vendons jamais vos informations personnelles.",
              )
            : t(
                "By using Simply Tires you agree to these terms. They cover acceptable use, purchases, returns, warranties and dispute resolution.",
                "En utilisant Simply Tires, vous acceptez ces conditions. Elles couvrent l'utilisation, les achats, les retours, les garanties et la resolution des litiges.",
              )}
        </p>
        <h2 className="mt-8 text-xl font-bold">1. {t("Overview", "Apercu")}</h2>
        <p className="mt-2 text-muted-foreground">
          {t("Placeholder content. Replace with your own legal copy reviewed by counsel.", "Contenu provisoire. Remplacez par votre texte legal valide par votre conseiller juridique.")}
        </p>
        <h2 className="mt-6 text-xl font-bold">2. {t("Contact", "Contact")}</h2>
        <p className="mt-2 text-muted-foreground">{t("Questions? Email legal@simplytires.com.", "Des questions? Ecrivez a legal@simplytires.com.")}</p>
      </article>
    </div>
  );
}
