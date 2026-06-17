import Breadcrumbs from "@/components/common/Breadcrumbs";
import { useLanguage } from "@/context/LanguageContext";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { useScrollReveal } from "@/hooks/use-scroll-reveal";
import { isTireLoanEnabled } from "@/lib/featureFlags";

export default function Faq() {
  const { language, t } = useLanguage();
  const gridRef = useScrollReveal<HTMLDivElement>();

  const paymentMethodsAnswer = isTireLoanEnabled()
    ? {
        en: "All major cards, Apple Pay, Google Pay, and financing through our financing flow.",
        fr: "Toutes les cartes majeures, Apple Pay, Google Pay et le financement via notre parcours de financement.",
      }
    : {
        en: "All major cards, Apple Pay, and Google Pay.",
        fr: "Toutes les cartes majeures, Apple Pay et Google Pay.",
      };

  const groups = [
    {
      cat: { en: "Ordering", fr: "Commande" },
      qa: [
        {
          q: { en: "How do I place an order?", fr: "Comment passer une commande?" },
          a: { en: "Search by vehicle, size or part. Add to cart and check out - fitment is verified at every step.", fr: "Recherchez par vehicule, dimension ou piece. Ajoutez au panier puis payez - la compatibilite est verifiee a chaque etape." },
        },
        {
          q: { en: "Can I get a quote first?", fr: "Puis-je obtenir une soumission?" },
          a: { en: "Yes. You can save your configuration and request follow-up from our team.", fr: "Oui. Vous pouvez sauvegarder votre configuration et demander un suivi de notre equipe." },
        },
      ],
    },
    {
      cat: { en: "Shipping", fr: "Livraison" },
      qa: [
        {
          q: { en: "How long does shipping take?", fr: "Quel est le delai de livraison?" },
          a: { en: "Most orders arrive in 2 to 4 business days from regional warehouses.", fr: "La plupart des commandes arrivent en 2 a 4 jours ouvrables." },
        },
        {
          q: { en: "Do you ship to Alaska/Hawaii?", fr: "Livrez-vous en Alaska/Hawai?" },
          a: { en: "Coverage depends on carrier availability. Contact us for destination confirmation.", fr: "La couverture depend de la disponibilite du transporteur. Contactez-nous pour confirmer votre destination." },
        },
      ],
    },
    {
      cat: { en: "Fitment", fr: "Compatibilite" },
      qa: [
        {
          q: { en: "What if a tire doesn't fit?", fr: "Que faire si un pneu ne convient pas?" },
          a: { en: "If a fitment issue happens, we work with you to correct the order quickly.", fr: "Si un probleme de compatibilite survient, nous corrigeons rapidement la commande avec vous." },
        },
        {
          q: { en: "Can I use plus-sizing?", fr: "Puis-je utiliser des dimensions alternatives?" },
          a: { en: "Yes - extended fitments are clearly labeled in search results.", fr: "Oui - les dimensions etendues sont clairement indiquees dans les resultats." },
        },
      ],
    },
    {
      cat: { en: "Returns", fr: "Retours" },
      qa: [
        {
          q: { en: "What is the return policy?", fr: "Quelle est la politique de retour?" },
          a: { en: "30 days on unmounted, unused products. Mounted products are subject to inspection.", fr: "30 jours pour les produits non montes et non utilises. Les produits montes sont soumis a inspection." },
        },
      ],
    },
    {
      cat: { en: "Account", fr: "Compte" },
      qa: [
        {
          q: { en: "How do I save vehicles?", fr: "Comment enregistrer mes vehicules?" },
          a: { en: "Create an account and click Save Vehicle from any vehicle search.", fr: "Creez un compte et cliquez sur Enregistrer le vehicule depuis la recherche vehicule." },
        },
      ],
    },
    {
      cat: { en: "Payments", fr: "Paiements" },
      qa: [
        {
          q: { en: "What payment methods do you accept?", fr: "Quels moyens de paiement acceptez-vous?" },
          a: paymentMethodsAnswer,
        },
      ],
    },
  ];

  return (
    <div className="container-page py-10">
      <Breadcrumbs items={[{ label: "FAQ" }]} />
      <h1 className="mt-6 text-3xl font-bold sm:text-4xl">{t("Frequently asked questions", "Questions frequentes")}</h1>
      <p className="mt-2 text-muted-foreground">{t("Quick answers across ordering, fitment, shipping and more.", "Reponses rapides sur les commandes, la compatibilite, la livraison et plus.")}</p>
      <div ref={gridRef} className="mt-8 grid gap-8 lg:grid-cols-2 stagger">
        {groups.map((g) => (
          <div key={g.cat.en}>
            <h2 className="text-lg font-bold mb-2">{language === "fr" ? g.cat.fr : g.cat.en}</h2>
            <Accordion type="single" collapsible className="rounded-lg border border-border bg-card px-4">
              {g.qa.map((x, i) => (
                <AccordionItem key={i} value={`${g.cat.en}-${i}`}>
                  <AccordionTrigger className="text-left">{language === "fr" ? x.q.fr : x.q.en}</AccordionTrigger>
                  <AccordionContent className="text-muted-foreground">{language === "fr" ? x.a.fr : x.a.en}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        ))}
      </div>
    </div>
  );
}
