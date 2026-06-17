import { Loader2 } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import Breadcrumbs from "@/components/common/Breadcrumbs";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

const BIWEEKLY_INSTALLMENTS = 8;
const WEEKLY_INSTALLMENTS = 16;
const CONTRACT_READY_STATUSES = new Set([
  "ibv_completed",
  "contract_signed",
  "under_review",
  "approved",
  "declined",
]);

type FinanceApplication = {
  id: string;
  status: string;
  applicant_first_name?: string;
  applicant_last_name?: string;
  applicant_email?: string;
  applicant_phone?: string;
  applicant_address?: string;
  pricing?: {
    cashTotal?: number | null;
    financedTotal?: number | null;
    weekly?: number | null;
    biWeekly?: number | null;
  };
  product?: Record<string, string>;
  preferred_payment_frequency?: "weekly" | "biweekly" | "";
  preferred_start_date?: string | null;
  approved_payment_frequency?: "weekly" | "biweekly" | "";
  approved_first_withdrawal_date?: string | null;
  approved_installments?: number | null;
  flinks_login_id?: string;
  ibv_payload?: Record<string, unknown>;
  lendstack_status_payload?: Record<string, unknown>;
  contract_signed_at?: string | null;
  contract_signer_name?: string;
  contract_signature_text?: string;
};

function appendAccessToken(path: string, accessToken: string | null): string {
  if (!accessToken) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}t=${encodeURIComponent(accessToken)}`;
}

function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "--";
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "--";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "--";
  return parsed.toLocaleDateString("en-CA", {
    year: "numeric",
    month: "long",
    day: "2-digit",
  });
}

function findByKeys(value: unknown, keys: string[], depth = 0): string {
  if (depth > 6 || value === null || value === undefined) return "";
  if (typeof value === "string") return "";
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findByKeys(item, keys, depth + 1);
      if (found) return found;
    }
    return "";
  }
  if (typeof value !== "object") return "";

  const record = value as Record<string, unknown>;
  const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const normalized = new Map<string, unknown>();
  Object.entries(record).forEach(([key, fieldValue]) => {
    normalized.set(normalize(key.trim()), fieldValue);
  });

  for (const key of keys) {
    const match = normalized.get(normalize(key));
    if (typeof match === "string" && match.trim()) return match.trim();
    if (typeof match === "number") return String(match);
  }

  for (const nested of Object.values(record)) {
    const found = findByKeys(nested, keys, depth + 1);
    if (found) return found;
  }

  return "";
}

export default function FinanceContract() {
  const location = useLocation();
  const { token, isAuthenticated } = useAuth();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const applicationId = params.get("applicationId");
  const accessToken = params.get("t");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [application, setApplication] = useState<FinanceApplication | null>(null);
  const [signerName, setSignerName] = useState("");
  const [signatureText, setSignatureText] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!applicationId) {
      setLoading(false);
      setError("Missing finance application ID.");
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    apiRequest<{ application: FinanceApplication }>(
      appendAccessToken(`/api/v1/finance/applications/${applicationId}/`, accessToken),
      {
        token,
      },
    )
      .then((response) => {
        if (cancelled) return;
        const nextApplication = response.application;
        setApplication(nextApplication);
        const defaultName = `${nextApplication.applicant_first_name || ""} ${nextApplication.applicant_last_name || ""}`.trim();
        setSignerName(nextApplication.contract_signer_name || defaultName);
        setSignatureText(nextApplication.contract_signature_text || defaultName);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load contract.");
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, applicationId, token]);

  if (loading) {
    return (
      <div className="container-page py-10">
        <Card className="p-8">
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading contract...
          </div>
        </Card>
      </div>
    );
  }

  if (!application || error) {
    return (
      <div className="container-page py-10">
        <Card className="p-8">
          <p className="text-sm text-destructive">{error || "Contract unavailable."}</p>
          <Button className="mt-4" asChild variant="outline">
            <Link to="/shop">Back to shop</Link>
          </Button>
        </Card>
      </div>
    );
  }

  const contractReady = CONTRACT_READY_STATUSES.has(application.status);
  const applyPath = appendAccessToken(`/finance/apply?applicationId=${application.id}`, accessToken);
  const steps = [
    { id: 1, label: "Profile", state: "done" },
    { id: 2, label: "IBV", state: contractReady ? "done" : "active" },
    { id: 3, label: "Contract", state: contractReady ? "active" : "pending" },
  ] as const;

  if (!contractReady) {
    return (
      <div className="container-page py-10">
        <Breadcrumbs
          items={[
            { label: "Shop Tires", to: "/shop" },
            { label: "Finance", to: applyPath },
            { label: "Contract" },
          ]}
        />
        <Card className="mt-6 p-6 sm:p-8">
          <h1 className="text-2xl font-bold sm:text-3xl">Installment Payment Contract</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Finish IBV first. The contract opens automatically after a successful IBV completion.
          </p>
          <div className="mt-4 grid gap-2 rounded-lg border border-border bg-secondary/20 p-3 sm:grid-cols-3">
            {steps.map((step) => (
              <div
                key={step.id}
                className={`rounded-md px-3 py-2 text-sm ${
                  step.state === "done"
                    ? "bg-brand text-brand-foreground"
                    : step.state === "active"
                      ? "border border-brand/30 bg-brand/10 text-foreground"
                      : "bg-background text-muted-foreground"
                }`}
              >
                <span className="font-semibold">{step.id}. {step.label}</span>
                <span className="ml-2 text-xs">
                  {step.state === "done" ? "Finished" : step.state === "active" ? "In progress" : "Pending"}
                </span>
              </div>
            ))}
          </div>
          <Button className="mt-5" asChild>
            <Link to={applyPath}>Back to IBV step</Link>
          </Button>
        </Card>
      </div>
    );
  }

  const preferredFrequency = application.approved_payment_frequency || application.preferred_payment_frequency || "biweekly";
  const installments = application.approved_installments || (preferredFrequency === "weekly" ? WEEKLY_INSTALLMENTS : BIWEEKLY_INSTALLMENTS);
  const financedTotal = application.pricing?.financedTotal ?? 0;
  const amountPerPayment = installments > 0 ? financedTotal / installments : 0;

  const ibvPayload = application.ibv_payload || {};
  const lendstackPayload = application.lendstack_status_payload || {};
  const combinedIbvPayload = {
    ibv: ibvPayload,
    lendstack: lendstackPayload,
    lendstackResponse:
      (lendstackPayload && typeof lendstackPayload === "object" && "response" in lendstackPayload
        ? (lendstackPayload as Record<string, unknown>).response
        : null) || null,
  };

  const bankInstitution =
    findByKeys(combinedIbvPayload, ["institution", "institution_name", "bank_name", "financial_institution"]) || "--";
  const bankHolder =
    findByKeys(combinedIbvPayload, ["account_holder_name", "holder_name", "account_name", "owner_name", "name"]) || "--";
  const bankTransit = findByKeys(combinedIbvPayload, ["transit", "transit_number", "routing_number", "branch_number"]) || "--";
  const bankInstitutionNumber = findByKeys(combinedIbvPayload, ["institution_number", "institution_no", "bank_code"]) || "--";
  const bankAccountNumber = findByKeys(combinedIbvPayload, ["account_number", "account_no"]) || "--";

  const contractSnapshot = {
    applicationId: application.id,
    flinksLoginId: application.flinks_login_id || "",
    customer: {
      name: `${application.applicant_first_name || ""} ${application.applicant_last_name || ""}`.trim(),
      address: application.applicant_address || "",
      phone: application.applicant_phone || "",
      email: application.applicant_email || "",
    },
    product: application.product || {},
    pricing: application.pricing || {},
    schedule: {
      totalInstallmentPurchasePrice: financedTotal,
      installments,
      frequency: preferredFrequency,
      amountPerPayment,
      preferredStartDate: application.preferred_start_date || null,
      approvedFirstWithdrawalDate: application.approved_first_withdrawal_date || null,
    },
    bank: {
      institution: bankInstitution,
      holder: bankHolder,
      transit: bankTransit,
      institutionNumber: bankInstitutionNumber,
      accountNumber: bankAccountNumber,
    },
  };

  const handleSign = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!applicationId) return;
    if (!accepted) {
      setError("You must confirm agreement before signing.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await apiRequest<{ ok: boolean; application: FinanceApplication }>(
        appendAccessToken(`/api/v1/finance/applications/${applicationId}/contract/sign/`, accessToken),
        {
          method: "POST",
          token,
          body: {
            signerName,
            signatureText,
            contractSnapshot,
          },
        },
      );
      setApplication(response.application);
      setAccepted(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not sign contract.");
    } finally {
      setSubmitting(false);
    }
  };

  const customerName = `${application.applicant_first_name || ""} ${application.applicant_last_name || ""}`.trim() || "--";
  const isSigned = !!application.contract_signed_at;

  return (
    <div className="container-page py-10">
      <Breadcrumbs
        items={[
          { label: "Shop Tires", to: "/shop" },
          { label: "Finance", to: appendAccessToken(`/finance/apply?applicationId=${application.id}`, accessToken) },
          { label: "Contract" },
        ]}
      />

      <Card className="mt-6 p-6 sm:p-8">
        <h1 className="text-2xl font-bold sm:text-3xl">Installment Payment Contract</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Review the agreement details below and sign to submit your finance application.
        </p>
        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}

        <div className="mt-4 grid gap-2 rounded-lg border border-border bg-secondary/20 p-3 sm:grid-cols-3">
          {steps.map((step) => (
            <div
              key={step.id}
              className={`rounded-md px-3 py-2 text-sm ${
                step.state === "done"
                  ? "bg-brand text-brand-foreground"
                  : step.state === "active"
                    ? "border border-brand/30 bg-brand/10 text-foreground"
                    : "bg-background text-muted-foreground"
              }`}
            >
              <span className="font-semibold">{step.id}. {step.label}</span>
              <span className="ml-2 text-xs">
                {step.state === "done" ? "Finished" : step.state === "active" ? "In progress" : "Pending"}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-6 grid gap-4 rounded-lg border border-border bg-secondary/20 p-4 text-sm md:grid-cols-2">
          <div>
            <p className="text-xs text-muted-foreground">Customer</p>
            <p className="font-medium">{customerName}</p>
            <p>{application.applicant_email || "--"}</p>
            <p>{application.applicant_phone || "--"}</p>
            <p>{application.applicant_address || "--"}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Payment Plan</p>
            <p className="font-medium">Total installment purchase price: {formatMoney(financedTotal)}</p>
            <p>Installments: {installments}</p>
            <p>Frequency: {preferredFrequency === "weekly" ? "Weekly" : "Bi-weekly"}</p>
            <p>Amount per payment: {formatMoney(amountPerPayment)}</p>
          </div>
        </div>

        <div className="mt-6 space-y-6 text-sm leading-relaxed">
          <section className="space-y-2">
            <h2 className="font-semibold">CONTRAT D'ACHAT ET DE PAIEMENT PAR VERSEMENTS - SIMPLY TIRES</h2>
            <p>
              Le present Contrat intervient entre Simply Tires et le Client identifie ci-dessous.
            </p>
            <p>
              1. Achat de produits: pneus, roues, accessoires, services d'installation et autres produits/services automobiles.
            </p>
            <p>
              2. Option de paiement par versements: prix d'achat different et plus eleve pour paiement echelonne, sans interet.
            </p>
            <p>
              3. Echeancier des paiements: Prix total {formatMoney(financedTotal)}; Nombre de paiements {installments}; Frequence {preferredFrequency === "weekly" ? "Hebdomadaire" : "Aux deux semaines"}; Montant {formatMoney(amountPerPayment)}.
            </p>
            <p>
              4. Autorisation DPA/PAD: le Client autorise les retraits recurrents selon l'echeancier.
            </p>
            <p>
              5. Frais NSF: 50 $ par paiement refuse, avec possibilite de nouvelle tentative de retrait.
            </p>
            <p>
              6. Propriete des biens: Simply Tires conserve ses droits sur les biens jusqu'au paiement complet.
            </p>
            <p>
              7. Aucune annulation apres installation, sauf exigence legale contraire.
            </p>
            <p>
              8. Declarations du Client: informations exactes et completes, obligations comprises, demande volontaire du plan.
            </p>
            <p>
              9. Defaut: paiements manques, revocation DPA avant solde complet, ou informations trompeuses.
            </p>
            <p>
              10. Loi applicable: Province du Canada applicable selon le dossier client.
            </p>
            <p className="pt-2 font-medium">Informations client</p>
            <p>Nom: {customerName}</p>
            <p>Adresse: {application.applicant_address || "--"}</p>
            <p>Telephone: {application.applicant_phone || "--"}</p>
            <p>Courriel: {application.applicant_email || "--"}</p>
            <p className="pt-2 font-medium">Informations bancaires DPA</p>
            <p>Institution financiere: {bankInstitution}</p>
            <p>Nom du titulaire: {bankHolder}</p>
            <p>Transit: {bankTransit}</p>
            <p>Numero d'institution: {bankInstitutionNumber}</p>
            <p>Numero de compte: {bankAccountNumber}</p>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold">TIRE PURCHASE & INSTALLMENT PAYMENT AGREEMENT - SIMPLY TIRES</h2>
            <p>
              This Agreement is entered into between Simply Tires and the Customer identified below.
            </p>
            <p>
              1. Purchase of goods: tires, wheels, accessories, installation services, and related automotive products/services.
            </p>
            <p>
              2. Installment payment option: higher total purchase price for deferred installment convenience, no interest.
            </p>
            <p>
              3. Payment schedule: Total installment purchase price {formatMoney(financedTotal)}; Number of payments {installments}; Frequency {preferredFrequency === "weekly" ? "Weekly" : "Biweekly"}; Amount per payment {formatMoney(amountPerPayment)}.
            </p>
            <p>
              4. PAD authorization: Customer authorizes recurring PAD withdrawals according to schedule.
            </p>
            <p>
              5. NSF and failed payments: $50 NSF/administrative fee per failed payment, with retry authorization.
            </p>
            <p>
              6. Ownership of goods remains with Simply Tires until full payment where permitted by law.
            </p>
            <p>
              7. No cancellation after installation, except where required by law.
            </p>
            <p>
              8. Customer representations: information is accurate, payment obligations understood, option requested voluntarily.
            </p>
            <p>
              9. Default: missed payments, revoked PAD, or false information may make full balance immediately due.
            </p>
            <p>
              10. Governing law: applicable provincial and Canadian laws.
            </p>
            <p className="pt-2 font-medium">Customer information</p>
            <p>Name: {customerName}</p>
            <p>Address: {application.applicant_address || "--"}</p>
            <p>Phone: {application.applicant_phone || "--"}</p>
            <p>Email: {application.applicant_email || "--"}</p>
            <p className="pt-2 font-medium">Banking information for PAD</p>
            <p>Financial institution: {bankInstitution}</p>
            <p>Account holder name: {bankHolder}</p>
            <p>Transit number: {bankTransit}</p>
            <p>Institution number: {bankInstitutionNumber}</p>
            <p>Account number: {bankAccountNumber}</p>
          </section>
        </div>

        {isSigned ? (
          <div className="mt-6 rounded-lg border border-brand/30 bg-brand/5 p-4 text-sm">
            <p className="font-medium">Contract signed on {formatDate(application.contract_signed_at)}</p>
            <p>Signer: {application.contract_signer_name || signerName || "--"}</p>
            {isAuthenticated ? (
              <Button className="mt-3" asChild>
                <Link to="/dashboard/orders">Go to Loan Section</Link>
              </Button>
            ) : (
              <Button className="mt-3" asChild>
                <Link to={`/login?email=${encodeURIComponent(application.applicant_email || "")}`}>Login to View Your Loan</Link>
              </Button>
            )}
          </div>
        ) : (
          <form className="mt-6 space-y-4" onSubmit={handleSign}>
            <div className="space-y-1.5">
              <Label htmlFor="signerName">Signer Name</Label>
              <Input id="signerName" value={signerName} onChange={(e) => setSignerName(e.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="signatureText">Electronic Signature</Label>
              <Textarea
                id="signatureText"
                value={signatureText}
                onChange={(e) => setSignatureText(e.target.value)}
                placeholder="Type your full legal name to sign"
                required
              />
            </div>
            <div className="flex items-start gap-3 rounded-md border border-border p-3">
              <Checkbox id="accept" checked={accepted} onCheckedChange={(checked) => setAccepted(checked === true)} />
              <Label htmlFor="accept" className="text-sm font-normal">
                I confirm I have read, understood, and agree to this agreement in both French and English.
              </Label>
            </div>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Sign and Submit
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
