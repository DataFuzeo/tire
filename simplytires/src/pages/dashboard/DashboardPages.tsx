import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import EmptyState from "@/components/common/EmptyState";
import { Car, Heart, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import VehicleSelector, { type VehicleSelection } from "@/components/search/VehicleSelector";
import { Link } from "react-router-dom";
import { apiRequest } from "@/lib/api";

export function DashboardProfile() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [form, setForm] = useState({ firstName: user?.firstName ?? "", lastName: user?.lastName ?? "", email: user?.email ?? "", phone: user?.phone ?? "" });
  return (
    <Card className="p-6">
      <h1 className="text-xl font-bold">{t("Profile", "Profil")}</h1>
      <p className="text-sm text-muted-foreground">{t("Update your personal details.", "Mettez a jour vos informations personnelles.")}</p>
      <form className="mt-5 space-y-4" onSubmit={(e) => { e.preventDefault(); toast.success(t("Profile updated", "Profil mis a jour")); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label>{t("First name", "Prenom")}</Label><Input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></div>
          <div className="space-y-1.5"><Label>{t("Last name", "Nom")}</Label><Input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} /></div>
        </div>
        <div className="space-y-1.5"><Label>{t("Email", "Courriel")}</Label><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
        <div className="space-y-1.5"><Label>{t("Phone", "Telephone")}</Label><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
        <Button type="submit">{t("Save changes", "Enregistrer")}</Button>
      </form>
      <div className="mt-8 border-t pt-6">
        <h2 className="font-semibold">{t("Change password", "Changer le mot de passe")}</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5"><Label>{t("Current", "Actuel")}</Label><Input type="password" /></div>
          <div className="space-y-1.5"><Label>{t("New", "Nouveau")}</Label><Input type="password" /></div>
          <div className="space-y-1.5"><Label>{t("Confirm", "Confirmer")}</Label><Input type="password" /></div>
        </div>
        <Button className="mt-4" variant="outline" onClick={() => toast.success(t("Password updated", "Mot de passe mis a jour"))}>{t("Update password", "Mettre a jour")}</Button>
      </div>
    </Card>
  );
}

export function DashboardOrders() {
  const { token } = useAuth();
  const { language, t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overview, setOverview] = useState<{
    hasFinance: boolean;
    loanCount: number;
    loans: Array<{
      id: string;
      status: string;
      orderType?: string;
      clientStatus?: string;
      capturedAt: string | null;
      createdAt: string;
      preferred_payment_frequency?: "weekly" | "biweekly" | "";
      preferred_start_date?: string | null;
      approved_payment_frequency?: "weekly" | "biweekly" | "";
      approved_first_withdrawal_date?: string | null;
      approved_installments?: number | null;
      contract_signed_at?: string | null;
      paymentSchedule?: Array<{
        installmentNumber?: number;
        dueDate?: string;
        amount?: number;
        status?: string;
      }>;
      nextPayment?: {
        dueDate?: string;
        amount?: number;
        installmentNumber?: number;
      } | null;
      paymentsMade?: number;
      paymentsRemaining?: number;
      lendstackLoanStatus?: string;
      pricing: {
        cashTotal: number | null;
        financedTotal: number | null;
        weekly: number | null;
        biWeekly: number | null;
      };
      product: Record<string, string>;
      shipment?: null | {
        carrier: string;
        status: string;
        tracking_number: string;
        tracking_numbers: string[];
        package_count: number;
        tracking_url: string;
        service_type: string;
        packaging_type: string;
        ship_date: string | null;
        eta_date: string | null;
        lastTrackingAt: string | null;
        createdAt: string;
        updatedAt: string;
      };
    }>;
    hasOrders: boolean;
    orderCount: number;
    orders: Array<{
      id: string;
      status: string;
      stripe_session_id: string;
      stripe_payment_intent_id: string;
      widget_order_id: string;
      currency: string;
      subtotal_amount_cents: number | null;
      shipping_amount_cents: number | null;
      tax_amount_cents: number | null;
      total_amount_cents: number | null;
      customer_email: string;
      customer_name: string;
      shipping_name: string;
      shipping_city: string;
      shipping_state: string;
      shipping_postal_code: string;
      shipping_country: string;
      createdAt: string;
      paidAt: string | null;
      shipmentCreatedAt: string | null;
      shipment: null | {
        carrier: string;
        status: string;
        tracking_number: string;
        tracking_numbers: string[];
        package_count: number;
        tracking_url: string;
        service_type: string;
        packaging_type: string;
        ship_date: string | null;
        eta_date: string | null;
        lastTrackingAt: string | null;
        createdAt: string;
        updatedAt: string;
      };
    }>;
  } | null>(null);

  useEffect(() => {
    if (!token) {
      setOverview(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    apiRequest<{
      hasFinance: boolean;
      loanCount: number;
      loans: Array<{
        id: string;
        status: string;
        orderType?: string;
        clientStatus?: string;
        capturedAt: string | null;
        createdAt: string;
        preferred_payment_frequency?: "weekly" | "biweekly" | "";
        preferred_start_date?: string | null;
        approved_payment_frequency?: "weekly" | "biweekly" | "";
        approved_first_withdrawal_date?: string | null;
        approved_installments?: number | null;
        contract_signed_at?: string | null;
        paymentSchedule?: Array<{
          installmentNumber?: number;
          dueDate?: string;
          amount?: number;
          status?: string;
        }>;
        nextPayment?: {
          dueDate?: string;
          amount?: number;
          installmentNumber?: number;
        } | null;
        paymentsMade?: number;
        paymentsRemaining?: number;
        lendstackLoanStatus?: string;
        pricing: {
          cashTotal: number | null;
          financedTotal: number | null;
          weekly: number | null;
          biWeekly: number | null;
        };
        product: Record<string, string>;
        shipment?: null | {
          carrier: string;
          status: string;
          tracking_number: string;
          tracking_numbers: string[];
          package_count: number;
          tracking_url: string;
          service_type: string;
          packaging_type: string;
          ship_date: string | null;
          eta_date: string | null;
          lastTrackingAt: string | null;
          createdAt: string;
          updatedAt: string;
        };
      }>;
      hasOrders: boolean;
      orderCount: number;
      orders: Array<{
        id: string;
        status: string;
        stripe_session_id: string;
        stripe_payment_intent_id: string;
        widget_order_id: string;
        currency: string;
        subtotal_amount_cents: number | null;
        shipping_amount_cents: number | null;
        tax_amount_cents: number | null;
        total_amount_cents: number | null;
        customer_email: string;
        customer_name: string;
        shipping_name: string;
        shipping_city: string;
        shipping_state: string;
        shipping_postal_code: string;
        shipping_country: string;
        createdAt: string;
        paidAt: string | null;
        shipmentCreatedAt: string | null;
        shipment: null | {
          carrier: string;
          status: string;
          tracking_number: string;
          tracking_numbers: string[];
          package_count: number;
          tracking_url: string;
          service_type: string;
          packaging_type: string;
          ship_date: string | null;
          eta_date: string | null;
          lastTrackingAt: string | null;
          createdAt: string;
          updatedAt: string;
        };
      }>;
    }>("/api/v1/dashboard/loan-overview/", { token })
      .then((response) => {
        if (cancelled) return;
        setOverview(response);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : t("Could not load loan data.", "Impossible de charger les donnees."));
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token, t]);

  const formatMoney = (value: number | null | undefined) => {
    if (value === null || value === undefined || Number.isNaN(value)) return "--";
    return new Intl.NumberFormat(language === "fr" ? "fr-CA" : "en-CA", {
      style: "currency",
      currency: "CAD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  };

  const formatCents = (value: number | null | undefined, currency = "CAD") => {
    if (value === null || value === undefined || Number.isNaN(value)) return "--";
    return new Intl.NumberFormat(language === "fr" ? "fr-CA" : "en-CA", {
      style: "currency",
      currency: (currency || "cad").toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value / 100);
  };

  const formatDate = (value: string | null) => {
    if (!value) return "--";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "--";
    return parsed.toLocaleDateString(language === "fr" ? "fr-CA" : "en-CA", {
      year: "numeric",
      month: "short",
      day: "2-digit",
    });
  };

  const installmentsForFrequency = (frequency: string | null | undefined): number | null => {
    if (frequency === "weekly") return 16;
    if (frequency === "biweekly") return 8;
    return null;
  };

  const frequencyLabel = (frequency: string | null | undefined): string => {
    if (frequency === "weekly") return t("Weekly", "Hebdomadaire");
    if (frequency === "biweekly") return t("Bi-weekly", "Aux deux semaines");
    return "--";
  };

  const FINANCE_MARKUP_MULTIPLIER = 1.55;
  const FINANCE_PER_TIRE_FEE = 4.5 + 15;
  const WEEKLY_INSTALLMENTS = 16;
  const BIWEEKLY_INSTALLMENTS = 8;
  const MAX_REASONABLE_TIRE_QTY = 12;

  const toPositiveInt = (value: unknown): number => {
    const numeric = Number.parseInt(String(value ?? "").trim(), 10);
    if (!Number.isFinite(numeric) || numeric <= 0) return 0;
    return numeric;
  };

  const sanitizeQtyCandidate = (value: unknown, max = MAX_REASONABLE_TIRE_QTY): number => {
    const parsed = toPositiveInt(value);
    if (parsed <= 0 || parsed > max) return 0;
    return parsed;
  };

  const parseCheckoutContext = (loan: { product: Record<string, string> }) => {
    const raw = loan.product.checkoutContext;
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as {
        inference?: Record<string, unknown>;
      };
      return parsed;
    } catch {
      return null;
    }
  };

  const resolveDisplayedTireQty = (loan: {
    pricing: {
      cashTotal: number | null;
      financedTotal: number | null;
      weekly: number | null;
      biWeekly: number | null;
    };
    product: Record<string, string>;
  }) => {
    const pricingWithQty = loan.pricing as typeof loan.pricing & { tireQuantity?: number };
    const qtyFromPricing = sanitizeQtyCandidate(pricingWithQty.tireQuantity);
    const qtyFromProduct = sanitizeQtyCandidate(loan.product.tireQuantity);
    const checkoutContext = parseCheckoutContext(loan);
    const inference = checkoutContext?.inference ?? {};
    const qtyFromAmount = sanitizeQtyCandidate(inference.qtyFromAmount);
    const qtyFromRecycling = sanitizeQtyCandidate(inference.qtyFromRecycling);
    const qtyFromFields = sanitizeQtyCandidate(inference.qtyFromFields);
    const qtyFromSelect = sanitizeQtyCandidate(inference.qtyFromSelect);
    const qtyFromText = sanitizeQtyCandidate(inference.qtyFromText, 8);

    if (qtyFromAmount > 0 && qtyFromRecycling > 0) {
      return Math.abs(qtyFromAmount - qtyFromRecycling) <= 1
        ? Math.max(qtyFromAmount, qtyFromRecycling)
        : qtyFromAmount;
    }
    if (qtyFromAmount > 0) return qtyFromAmount;
    if (qtyFromRecycling > 0) return qtyFromRecycling;
    if (qtyFromFields > 0) return qtyFromFields;
    if (qtyFromSelect > 1) return qtyFromSelect;
    if (qtyFromText > 1) return qtyFromText;
    if (qtyFromPricing > 0) return qtyFromPricing;
    if (qtyFromProduct > 0) return qtyFromProduct;
    if (qtyFromSelect > 0) return qtyFromSelect;
    return 1;
  };

  const resolveDisplayedPricing = (loan: {
    pricing: {
      cashTotal: number | null;
      financedTotal: number | null;
      weekly: number | null;
      biWeekly: number | null;
    };
    product: Record<string, string>;
  }) => {
    const qty = resolveDisplayedTireQty(loan);
    if (loan.pricing.cashTotal === null || loan.pricing.cashTotal === undefined) {
      return { ...loan.pricing, tireQuantity: qty };
    }

    const recomputedFinancedTotal = Number(
      (loan.pricing.cashTotal * FINANCE_MARKUP_MULTIPLIER + qty * FINANCE_PER_TIRE_FEE).toFixed(2),
    );
    return {
      ...loan.pricing,
      financedTotal: recomputedFinancedTotal,
      weekly: recomputedFinancedTotal / WEEKLY_INSTALLMENTS,
      biWeekly: recomputedFinancedTotal / BIWEEKLY_INSTALLMENTS,
      tireQuantity: qty,
    };
  };

  const statusLabel = (status: string) => {
    switch (status) {
      case "profile_completed":
        return t("Profile Completed", "Profil complete");
      case "ibv_completed":
        return t("IBV Completed", "IBV complete");
      case "ibv_started":
        return t("IBV Started", "IBV commence");
      case "contract_signed":
        return t("Contract Signed", "Contrat signe");
      case "under_review":
        return t("Under Review", "En revision");
      case "approved":
        return t("Approved", "Approuve");
      case "declined":
        return t("Declined", "Refuse");
      default:
        return t("Captured", "Capture");
    }
  };

  const clientStatusLabel = (clientStatus: string | undefined, fallbackStatus: string) => {
    switch (clientStatus || fallbackStatus) {
      case "in_progress":
        return t("In Progress", "En cours");
      case "under_review":
        return t("Under Review", "En revision");
      case "approved":
        return t("Approved", "Approuve");
      case "declined":
        return t("Declined", "Refuse");
      default:
        return statusLabel(fallbackStatus);
    }
  };

  const orderStatusLabel = (status: string) => {
    switch (status) {
      case "paid":
        return t("Paid", "Paye");
      case "shipment_pending":
        return t("Shipment Pending", "Expedition en attente");
      case "shipment_created":
        return t("Shipment Created", "Expedition creee");
      case "in_transit":
        return t("In Transit", "En transit");
      case "out_for_delivery":
        return t("Out for Delivery", "En livraison");
      case "delivered":
        return t("Delivered", "Livre");
      case "payment_failed":
        return t("Payment Failed", "Paiement echoue");
      case "exception":
        return t("Exception", "Exception");
      case "cancelled":
        return t("Cancelled", "Annule");
      default:
        return t("Pending", "En attente");
    }
  };

  const shipmentStatusLabel = (status: string | undefined) => {
    if (!status) return "--";
    switch (status) {
      case "label_created":
        return t("Label Created", "Etiquette creee");
      case "in_transit":
        return t("In Transit", "En transit");
      case "out_for_delivery":
        return t("Out for Delivery", "En livraison");
      case "delivered":
        return t("Delivered", "Livre");
      case "exception":
        return t("Exception", "Exception");
      case "failed":
        return t("Failed", "Echoue");
      case "cancelled":
        return t("Cancelled", "Annule");
      default:
        return t("Pending", "En attente");
    }
  };

  const shipmentTrackingNumbers = (
    shipment:
      | {
          tracking_number: string;
          tracking_numbers: string[];
        }
      | null
      | undefined,
  ): string[] => {
    if (!shipment) return [];
    const normalized = (shipment.tracking_numbers || [])
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    if (normalized.length > 0) return normalized;
    const single = String(shipment.tracking_number || "").trim();
    return single ? [single] : [];
  };

  if (loading) {
    return (
      <Card className="p-6">
        <h1 className="text-xl font-bold">{t("Orders", "Commandes")}</h1>
        <p className="text-sm text-muted-foreground">{t("Loading your account data...", "Chargement des donnees du compte...")}</p>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="p-6">
        <h1 className="text-xl font-bold">{t("Orders", "Commandes")}</h1>
        <p className="text-sm text-destructive">{error}</p>
      </Card>
    );
  }

  const hasFinance = !!overview?.hasFinance && (overview?.loanCount ?? 0) > 0;
  const hasOrders = !!overview?.hasOrders && (overview?.orderCount ?? 0) > 0;
  if (!hasFinance && !hasOrders) {
    return (
      <Card className="p-6">
        <h1 className="text-xl font-bold">{t("Orders", "Commandes")}</h1>
        <p className="text-sm text-muted-foreground">{t("Your order history.", "Historique de vos commandes.")}</p>
        <div className="mt-6"><EmptyState icon={ShoppingBag} title={t("No orders yet", "Aucune commande")} description={t("Once you check out, your orders will appear here.", "Apres votre premier achat, vos commandes apparaitront ici.")} actionLabel={t("Start shopping", "Commencer vos achats")} actionTo="/shop" /></div>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      <h1 className="text-xl font-bold">{t("Orders", "Commandes")}</h1>
      <p className="text-sm text-muted-foreground">{t("Track your deliveries and financing applications.", "Suivez vos livraisons et vos demandes de financement.")}</p>

      {hasOrders && (
        <div className="mt-5 space-y-4">
          {overview?.orders.map((order) => (
            <div key={order.id} className="rounded-lg border border-border p-4">
              {shipmentTrackingNumbers(order.shipment).length > 0 && (
                <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs">
                  <span className="text-muted-foreground">
                    {t("Tracking", "Suivi")} : {shipmentTrackingNumbers(order.shipment).join(", ")}
                  </span>
                  {order.shipment?.package_count > 1 && (
                    <span className="text-muted-foreground">{t("Packages", "Colis")} : {order.shipment.package_count}</span>
                  )}
                  {order.shipment?.tracking_url && (
                    <Button asChild size="sm" variant="outline">
                      <a href={order.shipment.tracking_url} target="_blank" rel="noreferrer">
                        {t("Track Package", "Suivre le colis")}
                      </a>
                    </Button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">
                  {order.widget_order_id ? `${t("Order", "Commande")} ${order.widget_order_id}` : `${t("Stripe Order", "Commande Stripe")} ${order.stripe_session_id.slice(-10)}`}
                </p>
                <span className="rounded-full bg-brand/10 px-2.5 py-1 text-xs font-semibold text-brand">
                  {orderStatusLabel(order.status)}
                </span>
              </div>

              <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">{t("Total", "Total")}</p>
                  <p className="font-medium">{formatCents(order.total_amount_cents, order.currency)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("Shipping Fee", "Frais de livraison")}</p>
                  <p className="font-medium">{formatCents(order.shipping_amount_cents, order.currency)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("Tax", "Taxes")}</p>
                  <p className="font-medium">{formatCents(order.tax_amount_cents, order.currency)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t("Paid", "Paye")}</p>
                  <p className="font-medium">{formatDate(order.paidAt || order.createdAt)}</p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
                <span>
                  {t("Delivery", "Livraison")} : {order.shipping_city || "--"}{order.shipping_state ? `, ${order.shipping_state}` : ""} {order.shipping_postal_code || ""}
                </span>
                <span>{t("Shipment", "Expedition")} : {shipmentStatusLabel(order.shipment?.status)}</span>
                <span>{t("ETA", "ETA")} : {formatDate(order.shipment?.eta_date || null)}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {hasFinance && (
        <div className={hasOrders ? "mt-8 space-y-4 border-t border-border pt-6" : "mt-5 space-y-4"}>
          <h2 className="text-base font-semibold">{t("Financing Orders", "Commandes financees")}</h2>
          {overview?.loans.map((loan) => {
            const displayPricing = resolveDisplayedPricing(loan);
            const clientStatus = loan.clientStatus || loan.status;
            const isApproved = clientStatus === "approved";
            const approvedFrequency = loan.approved_payment_frequency || "";
            const approvedInstallments = loan.approved_installments || installmentsForFrequency(approvedFrequency);
            const approvedAmount =
              displayPricing.financedTotal && approvedInstallments
                ? displayPricing.financedTotal / approvedInstallments
                : approvedFrequency === "weekly"
                  ? displayPricing.weekly
                  : approvedFrequency === "biweekly"
                    ? displayPricing.biWeekly
                    : null;
            const rawProductTitle = (loan.product.product || "").trim();
            const safeProductTitle = /flinks|login\s*id/i.test(rawProductTitle)
              ? ""
              : rawProductTitle;
            const loanTrackingNumbers = shipmentTrackingNumbers(loan.shipment);

            return (
              <div key={loan.id} className="rounded-lg border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">
                    {safeProductTitle || t("Tire Financing Order", "Commande financee pneus")}
                  </p>
                  <span className="rounded-full bg-brand/10 px-2.5 py-1 text-xs font-semibold text-brand">
                    {clientStatusLabel(loan.clientStatus, loan.status)}
                  </span>
                </div>

                {!isApproved && (
                  <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
                    <span>{t("Submitted", "Soumis")} : {formatDate(loan.capturedAt)}</span>
                    <Button asChild size="sm" variant="outline">
                      <Link to={`/finance/contract?applicationId=${loan.id}`}>{t("View Contract", "Voir le contrat")}</Link>
                    </Button>
                  </div>
                )}

                {isApproved && (
                  <>
                    <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <p className="text-xs text-muted-foreground">{t("Financed Total", "Total finance")}</p>
                        <p className="font-medium">{formatMoney(displayPricing.financedTotal)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">{t("Installment", "Versement")}</p>
                        <p className="font-medium">
                          {frequencyLabel(approvedFrequency)}
                          {approvedInstallments ? ` (${approvedInstallments})` : ""}
                        </p>
                        <p className="text-xs text-muted-foreground">{approvedAmount ? formatMoney(approvedAmount) : "--"}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">{t("Payments Made", "Paiements effectues")}</p>
                        <p className="font-medium">
                          {loan.paymentsMade ?? 0}
                          {loan.paymentsRemaining !== undefined ? ` / ${(loan.paymentsMade ?? 0) + (loan.paymentsRemaining ?? 0)}` : ""}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">{t("Next Payment", "Prochain paiement")}</p>
                        <p className="font-medium">{formatDate(loan.nextPayment?.dueDate || loan.approved_first_withdrawal_date || null)}</p>
                        <p className="text-xs text-muted-foreground">
                          {loan.nextPayment?.amount ? formatMoney(loan.nextPayment.amount) : approvedAmount ? formatMoney(approvedAmount) : "--"}
                        </p>
                      </div>
                    </div>

                    {loanTrackingNumbers.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs">
                        <span className="text-muted-foreground">
                          {t("Tracking", "Suivi")} : {loanTrackingNumbers.join(", ")}
                        </span>
                        {loan.shipment?.package_count && loan.shipment.package_count > 1 && (
                          <span className="text-muted-foreground">{t("Packages", "Colis")} : {loan.shipment.package_count}</span>
                        )}
                        {loan.shipment?.tracking_url && (
                          <Button asChild size="sm" variant="outline">
                            <a href={loan.shipment.tracking_url} target="_blank" rel="noreferrer">
                              {t("Track Package", "Suivre le colis")}
                            </a>
                          </Button>
                        )}
                      </div>
                    )}

                    <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
                      <span>{t("Delivery", "Livraison")} : {shipmentStatusLabel(loan.shipment?.status)}</span>
                      <span>{t("ETA", "ETA")} : {formatDate(loan.shipment?.eta_date || null)}</span>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function DashboardVehicles() {
  const { vehicles, addVehicle, removeVehicle } = useAuth();
  const { t } = useLanguage();
  const [v, setV] = useState<VehicleSelection>({});
  const add = () => {
    if (!v.year || !v.make || !v.model) return toast.error(t("Complete the selection", "Completez la selection"));
    addVehicle({ year: Number(v.year), make: v.make, model: v.model, submodel: v.submodel ?? "Base" });
    setV({});
    toast.success(t("Vehicle saved", "Vehicule enregistre"));
  };
  return (
    <>
      <Card className="p-6">
        <h1 className="text-xl font-bold">{t("Add a vehicle", "Ajouter un vehicule")}</h1>
        <p className="text-sm text-muted-foreground">{t("Save vehicles to instantly see fitment-matched products.", "Enregistrez vos vehicules pour voir instantanement les produits compatibles.")}</p>
        <div className="mt-4"><VehicleSelector value={v} onChange={setV} /></div>
        <Button onClick={add} className="mt-4"><Plus className="mr-2 h-4 w-4" /> {t("Save vehicle", "Enregistrer")}</Button>
      </Card>
      <Card className="p-6">
        <h2 className="font-bold mb-4">{t("Saved vehicles", "Vehicules enregistres")}</h2>
        {vehicles.length === 0 ? (
          <EmptyState icon={Car} title={t("No vehicles saved", "Aucun vehicule enregistre")} description={t("Add your first vehicle above.", "Ajoutez votre premier vehicule ci-dessus.")} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {vehicles.map((veh) => (
              <div key={veh.id} className="rounded-lg border border-border p-4 flex items-center justify-between">
                <div>
                  <div className="font-semibold">{veh.year} {veh.make} {veh.model}</div>
                  <div className="text-xs text-muted-foreground">{veh.submodel}</div>
                </div>
                <div className="flex items-center gap-1">
                  <Button asChild size="sm" variant="ghost"><Link to="/tires/by-vehicle">{t("Shop", "Magasiner")}</Link></Button>
                  <Button onClick={() => removeVehicle(veh.id)} size="icon" variant="ghost" className="text-destructive"><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

export function DashboardWishlist() {
  const { t } = useLanguage();
  return (
    <Card className="p-6">
      <h1 className="text-xl font-bold">{t("Wishlist", "Favoris")}</h1>
      <div className="mt-6"><EmptyState icon={Heart} title={t("Your wishlist is empty", "Votre liste de favoris est vide")} description={t("Save products you're considering for later.", "Sauvegardez les produits qui vous interessent pour plus tard.")} actionLabel={t("Browse products", "Voir les produits")} actionTo="/shop" /></div>
    </Card>
  );
}

export function DashboardSettings() {
  const { language, t } = useLanguage();
  const settingsRows = [
    { en: "Email notifications", fr: "Notifications courriel", enDesc: "Order updates and shipping notifications.", frDesc: "Mises a jour de commande et notifications de livraison." },
    { en: "Promotional emails", fr: "Courriels promotionnels", enDesc: "Deals, rebates and seasonal offers.", frDesc: "Aubaines, rabais et offres saisonnieres." },
    { en: "SMS updates", fr: "Mises a jour SMS", enDesc: "Text alerts for shipping and delivery.", frDesc: "Alertes SMS de livraison." },
    { en: "Two-factor auth", fr: "Authentification a deux facteurs", enDesc: "Add an extra layer of security to your account.", frDesc: "Ajoutez une couche de securite supplementaire a votre compte." },
  ];
  return (
    <Card className="p-6">
      <h1 className="text-xl font-bold">{t("Settings", "Parametres")}</h1>
      <div className="mt-5 space-y-5">
        {settingsRows.map((s, i) => (
          <div key={i} className="flex items-center justify-between border-b border-border pb-4 last:border-0">
            <div><div className="font-medium">{language === "fr" ? s.fr : s.en}</div><div className="text-sm text-muted-foreground">{language === "fr" ? s.frDesc : s.enDesc}</div></div>
            <Switch defaultChecked={i < 2} />
          </div>
        ))}
      </div>
      <div className="mt-8 border-t pt-6">
        <Button variant="destructive">{t("Delete account", "Supprimer le compte")}</Button>
      </div>
    </Card>
  );
}
