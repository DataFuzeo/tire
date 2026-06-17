import { Link } from "react-router-dom";
import { Facebook, Instagram, Youtube, MapPin, Phone, Mail, Clock } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { useScrollReveal } from "@/hooks/use-scroll-reveal";
import { useLanguage } from "@/context/LanguageContext";

const shopLinks = [
  { to: "/shop", en: "All Tires", fr: "Tous les pneus" },
  { to: "/tires/by-vehicle", en: "Search by Vehicle", fr: "Recherche par vehicule" },
  { to: "/tires/by-size", en: "Search by Size", fr: "Recherche par dimension" },
];

export default function Footer() {
  const gridRef = useScrollReveal<HTMLDivElement>();
  const { language, t } = useLanguage();

  return (
    <footer className="bg-black text-white">
      <div className="container-page py-16">
        <div ref={gridRef} className="grid gap-12 lg:grid-cols-12 stagger">
          <div className="lg:col-span-4 space-y-5">
            <Logo variant="light" />
            <p className="text-sm text-white/60 max-w-sm leading-relaxed">
              {t(
                "Your trusted partner for premium tires and expert auto care services. Committed to safety, performance, and customer satisfaction since 2005.",
                "Votre partenaire de confiance pour des pneus haut de gamme et des services automobiles experts. Engage envers la securite, la performance et la satisfaction client depuis 2005.",
              )}
            </p>
            <div className="flex gap-3 pt-1">
              <a href="#" aria-label="Facebook" className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white/60 transition hover:border-[#DF313F] hover:text-[#DF313F]">
                <Facebook className="h-4 w-4" />
              </a>
              <a href="#" aria-label="Instagram" className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white/60 transition hover:border-[#DF313F] hover:text-[#DF313F]">
                <Instagram className="h-4 w-4" />
              </a>
              <a href="#" aria-label="YouTube" className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white/60 transition hover:border-[#DF313F] hover:text-[#DF313F]">
                <Youtube className="h-4 w-4" />
              </a>
              <a href="#" aria-label="TikTok" className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-white/60 transition hover:border-[#DF313F] hover:text-[#DF313F]">
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.34 6.34 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.33-6.34V8.69a8.18 8.18 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.01-.07z"/></svg>
              </a>
            </div>
          </div>

          <div className="lg:col-span-3">
            <div className="text-xs font-bold uppercase tracking-widest text-white mb-4">{t("Shop Tires", "Magasiner les pneus")}</div>
            <ul className="space-y-2.5">
              {shopLinks.map((l) => (
                <li key={l.en}>
                  <Link to={l.to} className="text-sm text-white/60 hover:text-white transition-colors">{language === "fr" ? l.fr : l.en}</Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-5">
            <div className="text-xs font-bold uppercase tracking-widest text-white mb-4">{t("Contact Us", "Contactez-nous")}</div>
            <ul className="space-y-3 text-sm text-white/60">
              <li className="flex items-start gap-3">
                <MapPin className="h-4 w-4 text-[#DF313F] mt-0.5 shrink-0" />
                <span>{t("headquarters: 10180, 101 street 3400, Edmonton", "siege social : 10180, 101 street 3400, Edmonton")}</span>
              </li>
              <li className="flex items-center gap-3">
                <Phone className="h-4 w-4 text-[#DF313F] shrink-0" />
                <a href="tel:14165550123" className="hover:text-white transition-colors">(418) 425-7583</a>
              </li>
              <li className="flex items-center gap-3">
                <Mail className="h-4 w-4 text-[#DF313F] shrink-0" />
                <a href="mailto:info@simplytires.ca" className="hover:text-white transition-colors">info@simplytires.ca</a>
              </li>
              <li className="flex items-start gap-3">
                <Clock className="h-4 w-4 text-[#DF313F] mt-0.5 shrink-0" />
                <span>
                  {t("Mon-Fri: 8am - 6pm", "Lun-Ven : 8h - 18h")}
                  <br />
                  {t("Sat: 9am - 5pm · Sun: 10am - 4pm", "Sam : 9h - 17h · Dim : 10h - 16h")}
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div className="border-t border-white/10">
        <div className="container-page flex flex-col sm:flex-row items-center justify-between gap-3 py-5 text-xs text-white/40">
          <span>
            © {new Date().getFullYear()} Simply Tires. {t("All rights reserved.", "Tous droits reserves.")}
          </span>
          <div className="flex items-center gap-4">
            <Link to="/privacy-policy" className="hover:text-white transition-colors">{t("Privacy Policy", "Politique de confidentialite")}</Link>
            <Link to="/terms" className="hover:text-white transition-colors">{t("Terms of Service", "Conditions d'utilisation")}</Link>
            <Link to="/sitemap" className="hover:text-white transition-colors">{t("Sitemap", "Plan du site")}</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
