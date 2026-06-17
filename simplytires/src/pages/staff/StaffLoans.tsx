import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

type Loan = {
  id: string;
  status: string;
  applicant_first_name?: string;
  applicant_last_name?: string;
  applicant_email?: string;
  applicant_phone?: string;
  applicant_address?: string;
  product?: Record<string, string>;
  pricing?: {
    cashTotal?: number | null;
    financedTotal?: number | null;
    weekly?: number | null;
    biWeekly?: number | null;
  };
  preferred_payment_frequency?: "weekly" | "biweekly" | "";
  preferred_start_date?: string | null;
  approved_payment_frequency?: "weekly" | "biweekly" | "";
  approved_first_withdrawal_date?: string | null;
  approved_installments?: number | null;
  flinks_login_id?: string;
  ibv_payload?: Record<string, unknown>;
  ibv_completed_at?: string | null;
  lendstack_status_payload?: Record<string, unknown>;
  lendstack_loan_id?: string;
  lendstack_loan_status?: string;
  lendstack_loan_status_payload?: Record<string, unknown>;
  payment_schedule?: Array<{
    installmentNumber?: number;
    dueDate?: string;
    amount?: number;
    status?: string;
  }>;
  employment_title?: string;
  employment_company?: string;
  employment_phone?: string;
  employment_duration_months?: number | null;
  reference1_name?: string;
  reference1_relation?: string;
  reference1_phone?: string;
  reference2_name?: string;
  reference2_relation?: string;
  reference2_phone?: string;
  contract_signed_at?: string | null;
  contract_signer_name?: string;
  staff_notes?: string;
  decided_at?: string | null;
  decided_by?: number | string | null;
  created_at?: string;
};

const statusFilters = [
  { value: "all", label: "All statuses" },
  { value: "captured", label: "Captured" },
  { value: "profile_completed", label: "Profile Completed" },
  { value: "ibv_started", label: "IBV Started" },
  { value: "ibv_completed", label: "IBV Completed" },
  { value: "contract_signed", label: "Contract Signed" },
  { value: "under_review", label: "Under Review" },
  { value: "approved", label: "Approved" },
  { value: "declined", label: "Declined" },
];

const decisionStatusOptions = [
  { value: "under_review", label: "Under Review" },
  { value: "approved", label: "Approved" },
  { value: "declined", label: "Declined" },
];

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
    month: "short",
    day: "2-digit",
  });
}

function normalizeKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Generic deep search over the free-form IBV payload, mirroring the backend
// `_find_first_value` helper so staff can read banking data without backend changes.
function deepFindValue(payload: unknown, keys: string[]): string {
  const targets = new Set(keys.map(normalizeKey));
  const visit = (node: unknown): string => {
    if (node === null || node === undefined) return "";
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = visit(item);
        if (found) return found;
      }
      return "";
    }
    if (typeof node === "object") {
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (targets.has(normalizeKey(key)) && value !== null && typeof value !== "object") {
          const text = String(value).trim();
          if (text) return text;
        }
        const found = visit(value);
        if (found) return found;
      }
    }
    return "";
  };
  return visit(payload);
}

function maskAccount(value: string): string {
  if (!value) return "--";
  const digits = value.replace(/\s+/g, "");
  if (digits.length <= 4) return digits;
  return `****${digits.slice(-4)}`;
}

export default function StaffLoans() {
  const { token } = useAuth();
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [savingDecision, setSavingDecision] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedLoan, setSelectedLoan] = useState<Loan | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [decisionStatus, setDecisionStatus] = useState("under_review");
  const [approvedFrequency, setApprovedFrequency] = useState<"" | "weekly" | "biweekly">("");
  const [approvedFirstWithdrawalDate, setApprovedFirstWithdrawalDate] = useState("");
  const [approvedInstallments, setApprovedInstallments] = useState("");
  const [staffNotes, setStaffNotes] = useState("");

  const ibvSummary = useMemo(() => {
    const payload = selectedLoan?.ibv_payload ?? {};
    return {
      accountHolder: deepFindValue(payload, [
        "accountHolderName",
        "accountHolder",
        "holderName",
        "fullName",
        "name",
      ]),
      institution: deepFindValue(payload, ["institutionNumber", "institution", "bankId"]),
      transit: deepFindValue(payload, ["transitNumber", "branchNumber", "routingNumber", "transit"]),
      account: deepFindValue(payload, ["accountNumber", "acctNumber"]),
      accountType: deepFindValue(payload, ["accountType", "type", "category"]),
      availableBalance: deepFindValue(payload, ["availableBalance", "available"]),
      currentBalance: deepFindValue(payload, ["currentBalance", "balance", "current"]),
      loginId: deepFindValue(payload, ["loginId", "providerLoginId"]),
    };
  }, [selectedLoan]);

  const hasIbvData = useMemo(() => {
    const payload = selectedLoan?.ibv_payload;
    return Boolean(payload && typeof payload === "object" && Object.keys(payload).length > 0);
  }, [selectedLoan]);

  const queuePath = useMemo(() => {
    const params = new URLSearchParams();
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (search.trim()) params.set("search", search.trim());
    const query = params.toString();
    return `/api/v1/staff/loans/${query ? `?${query}` : ""}`;
  }, [search, statusFilter]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setLoadingQueue(true);
    setError(null);

    apiRequest<{ loans: Loan[] }>(queuePath, { token })
      .then((response) => {
        if (cancelled) return;
        setLoans(response.loans || []);
        if (!selectedId && response.loans?.length) {
          setSelectedId(response.loans[0].id);
        } else if (selectedId && !(response.loans || []).find((loan) => loan.id === selectedId)) {
          setSelectedId(response.loans?.[0]?.id || null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load loan queue.");
      })
      .finally(() => {
        if (cancelled) return;
        setLoadingQueue(false);
      });

    return () => {
      cancelled = true;
    };
  }, [queuePath, selectedId, token]);

  useEffect(() => {
    if (!token || !selectedId) {
      setSelectedLoan(null);
      return;
    }

    let cancelled = false;
    setLoadingDetail(true);
    setError(null);

    apiRequest<{ loan: Loan }>(`/api/v1/staff/loans/${selectedId}/`, { token })
      .then((response) => {
        if (cancelled) return;
        const nextLoan = response.loan;
        setSelectedLoan(nextLoan);
        setDecisionStatus(nextLoan.status === "approved" || nextLoan.status === "declined" ? nextLoan.status : "under_review");
        setApprovedFrequency(nextLoan.approved_payment_frequency || "");
        setApprovedFirstWithdrawalDate(nextLoan.approved_first_withdrawal_date || "");
        setApprovedInstallments(nextLoan.approved_installments ? String(nextLoan.approved_installments) : "");
        setStaffNotes(nextLoan.staff_notes || "");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load loan details.");
      })
      .finally(() => {
        if (cancelled) return;
        setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId, token]);

  const saveDecision = async () => {
    if (!token || !selectedId) return;
    setSavingDecision(true);
    setError(null);

    const installmentsNumber = Number.parseInt(approvedInstallments, 10);
    try {
      const response = await apiRequest<{ ok: boolean; loan: Loan }>(`/api/v1/staff/loans/${selectedId}/decision/`, {
        method: "PATCH",
        token,
        body: {
          status: decisionStatus,
          approvedFrequency: approvedFrequency || undefined,
          approvedFirstWithdrawalDate: approvedFirstWithdrawalDate || null,
          approvedInstallments: Number.isFinite(installmentsNumber) ? installmentsNumber : null,
          staffNotes,
        },
      });
      setSelectedLoan(response.loan);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save decision.");
    } finally {
      setSavingDecision(false);
    }
  };

  return (
    <>
      <Card className="p-6">
        <h1 className="text-2xl font-bold">Loan Management Queue</h1>
        <p className="text-sm text-muted-foreground">
          Review applications, IBV data, contract signatures, and set final debit schedules.
        </p>
      </Card>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="p-4 lg:col-span-4">
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Status</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusFilters.map((status) => (
                    <SelectItem key={status.value} value={status.value}>
                      {status.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Search</Label>
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Email, name, login id" />
            </div>
          </div>

          <div className="mt-4 max-h-[60vh] space-y-2 overflow-auto pr-1">
            {loadingQueue && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading loans...
              </div>
            )}
            {!loadingQueue && loans.length === 0 && (
              <p className="text-sm text-muted-foreground">No applications found.</p>
            )}
            {loans.map((loan) => (
              <button
                key={loan.id}
                type="button"
                onClick={() => setSelectedId(loan.id)}
                className={`w-full rounded-lg border p-3 text-left transition-colors ${
                  selectedId === loan.id ? "border-brand bg-brand/5" : "border-border hover:bg-secondary/40"
                }`}
              >
                <p className="text-sm font-semibold">
                  {(loan.applicant_first_name || "").trim()} {(loan.applicant_last_name || "").trim() || "Unnamed Applicant"}
                </p>
                <p className="text-xs text-muted-foreground">{loan.applicant_email || "No email"}</p>
                <p className="mt-2 text-xs">
                  Status: <span className="font-medium">{loan.status}</span>
                </p>
                <p className="text-xs text-muted-foreground">Created: {formatDate(loan.created_at)}</p>
              </button>
            ))}
          </div>
        </Card>

        <Card className="p-6 lg:col-span-8">
          {!selectedId && <p className="text-sm text-muted-foreground">Select a loan from the queue.</p>}
          {selectedId && loadingDetail && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading details...
            </div>
          )}
          {selectedLoan && !loadingDetail && (
            <div className="space-y-6">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <h2 className="font-semibold">Applicant</h2>
                  <p className="text-sm">{selectedLoan.applicant_first_name} {selectedLoan.applicant_last_name}</p>
                  <p className="text-sm text-muted-foreground">{selectedLoan.applicant_email}</p>
                  <p className="text-sm text-muted-foreground">{selectedLoan.applicant_phone}</p>
                  <p className="text-sm text-muted-foreground">{selectedLoan.applicant_address}</p>
                </div>
                <div>
                  <h2 className="font-semibold">Product and Pricing</h2>
                  <p className="text-sm">{selectedLoan.product?.brand || "--"} {selectedLoan.product?.product || ""}</p>
                  <p className="text-sm text-muted-foreground">Size: {selectedLoan.product?.size || "--"}</p>
                  <p className="text-sm text-muted-foreground">Cash total: {formatMoney(selectedLoan.pricing?.cashTotal)}</p>
                  <p className="text-sm text-muted-foreground">Financed total: {formatMoney(selectedLoan.pricing?.financedTotal)}</p>
                  <p className="text-sm text-muted-foreground">Weekly: {formatMoney(selectedLoan.pricing?.weekly)} | Bi-weekly: {formatMoney(selectedLoan.pricing?.biWeekly)}</p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <h2 className="font-semibold">Employment</h2>
                  <p className="text-sm">{selectedLoan.employment_title || "--"} at {selectedLoan.employment_company || "--"}</p>
                  <p className="text-sm text-muted-foreground">Phone: {selectedLoan.employment_phone || "--"}</p>
                  <p className="text-sm text-muted-foreground">Duration (months): {selectedLoan.employment_duration_months ?? "--"}</p>
                </div>
                <div>
                  <h2 className="font-semibold">References</h2>
                  <p className="text-sm">1) {selectedLoan.reference1_name || "--"} ({selectedLoan.reference1_relation || "--"}) - {selectedLoan.reference1_phone || "--"}</p>
                  <p className="text-sm">2) {selectedLoan.reference2_name || "--"} ({selectedLoan.reference2_relation || "--"}) - {selectedLoan.reference2_phone || "--"}</p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <h2 className="font-semibold">IBV Status</h2>
                  <p className="text-sm text-muted-foreground">Flinks login ID: {selectedLoan.flinks_login_id || ibvSummary.loginId || "--"}</p>
                  <p className="text-sm text-muted-foreground">Application status: {selectedLoan.status}</p>
                  <p className="text-sm text-muted-foreground">IBV completed: {formatDate(selectedLoan.ibv_completed_at)}</p>
                </div>
                <div>
                  <h2 className="font-semibold">Contract</h2>
                  <p className="text-sm text-muted-foreground">Signed at: {formatDate(selectedLoan.contract_signed_at)}</p>
                  <p className="text-sm text-muted-foreground">Signer: {selectedLoan.contract_signer_name || "--"}</p>
                </div>
              </div>

              <div className="rounded-lg border border-border p-4">
                <h2 className="font-semibold">IBV / Banking Data</h2>
                {!hasIbvData && (
                  <p className="mt-2 text-sm text-muted-foreground">No IBV data received yet.</p>
                )}
                {hasIbvData && (
                  <div className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
                    <p className="text-sm">
                      <span className="text-muted-foreground">Account holder:</span>{" "}
                      <span className="font-medium">{ibvSummary.accountHolder || "--"}</span>
                    </p>
                    <p className="text-sm">
                      <span className="text-muted-foreground">Account type:</span>{" "}
                      <span className="font-medium">{ibvSummary.accountType || "--"}</span>
                    </p>
                    <p className="text-sm">
                      <span className="text-muted-foreground">Institution #:</span>{" "}
                      <span className="font-medium">{ibvSummary.institution || "--"}</span>
                    </p>
                    <p className="text-sm">
                      <span className="text-muted-foreground">Transit / branch #:</span>{" "}
                      <span className="font-medium">{ibvSummary.transit || "--"}</span>
                    </p>
                    <p className="text-sm">
                      <span className="text-muted-foreground">Account #:</span>{" "}
                      <span className="font-medium">{maskAccount(ibvSummary.account)}</span>
                    </p>
                    <p className="text-sm">
                      <span className="text-muted-foreground">Available balance:</span>{" "}
                      <span className="font-medium">{ibvSummary.availableBalance || "--"}</span>
                    </p>
                    <p className="text-sm">
                      <span className="text-muted-foreground">Current balance:</span>{" "}
                      <span className="font-medium">{ibvSummary.currentBalance || "--"}</span>
                    </p>
                  </div>
                )}
              </div>

              <div className="space-y-3 rounded-lg border border-border p-4">
                <h2 className="font-semibold">Staff Decision</h2>
                {selectedLoan.decided_at && (
                  <p className="text-xs text-muted-foreground">
                    Last decided {formatDate(selectedLoan.decided_at)}
                    {selectedLoan.decided_by ? ` by user #${selectedLoan.decided_by}` : ""}.
                  </p>
                )}
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Status</Label>
                    <Select value={decisionStatus} onValueChange={setDecisionStatus}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {decisionStatusOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Approved Frequency</Label>
                    <Select value={approvedFrequency || "none"} onValueChange={(value) => setApprovedFrequency(value === "none" ? "" : (value as "weekly" | "biweekly"))}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select frequency" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not set</SelectItem>
                        <SelectItem value="weekly">Weekly</SelectItem>
                        <SelectItem value="biweekly">Bi-weekly</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>First Withdrawal Date</Label>
                    <Input type="date" value={approvedFirstWithdrawalDate} onChange={(e) => setApprovedFirstWithdrawalDate(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Approved Installments</Label>
                    <Input type="number" min={1} max={120} value={approvedInstallments} onChange={(e) => setApprovedInstallments(e.target.value)} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Staff Notes</Label>
                  <Textarea value={staffNotes} onChange={(e) => setStaffNotes(e.target.value)} />
                </div>
                <Button onClick={saveDecision} disabled={savingDecision}>
                  {savingDecision && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save Decision
                </Button>
              </div>

              <details className="rounded-lg border border-border p-4">
                <summary className="cursor-pointer font-semibold">IBV payload JSON</summary>
                <pre className="mt-3 overflow-auto rounded bg-secondary/40 p-3 text-xs">
                  {JSON.stringify(selectedLoan.ibv_payload || {}, null, 2)}
                </pre>
              </details>

              <details className="rounded-lg border border-border p-4">
                <summary className="cursor-pointer font-semibold">LendStack status JSON</summary>
                <pre className="mt-3 overflow-auto rounded bg-secondary/40 p-3 text-xs">
                  {JSON.stringify(selectedLoan.lendstack_status_payload || {}, null, 2)}
                </pre>
              </details>

              <div className="rounded-lg border border-border p-4 space-y-2">
                <p className="font-semibold">LendStack Loan</p>
                <p className="text-sm text-muted-foreground">
                  Loan ID: {selectedLoan.lendstack_loan_id || "--"} | Status: {selectedLoan.lendstack_loan_status || "--"}
                </p>
              </div>

              <details className="rounded-lg border border-border p-4">
                <summary className="cursor-pointer font-semibold">LendStack loan status JSON</summary>
                <pre className="mt-3 overflow-auto rounded bg-secondary/40 p-3 text-xs">
                  {JSON.stringify(selectedLoan.lendstack_loan_status_payload || {}, null, 2)}
                </pre>
              </details>

              <details className="rounded-lg border border-border p-4">
                <summary className="cursor-pointer font-semibold">Payment schedule JSON</summary>
                <pre className="mt-3 overflow-auto rounded bg-secondary/40 p-3 text-xs">
                  {JSON.stringify(selectedLoan.payment_schedule || [], null, 2)}
                </pre>
              </details>
            </div>
          )}
          {error && <p className="mt-4 text-sm text-destructive">{error}</p>}
        </Card>
      </div>
    </>
  );
}
