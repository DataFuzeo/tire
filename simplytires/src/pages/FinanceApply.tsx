import { ArrowLeft, ExternalLink, Loader2 } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import Breadcrumbs from "@/components/common/Breadcrumbs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ApiError, apiRequest } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

const DEFAULT_FINANCE_WIDGET_URL =
  "https://alphaloans-ca-iframe.private.fin.ag/v2/?accountSelectorEnable=false&confirmationTitle=Please+wait+for+the+next+step&demo=true&tag=SimplyTires.ca";

type FinanceApplication = {
  id: string;
  status: string;
  applicant_first_name?: string;
  applicant_last_name?: string;
  applicant_email?: string;
  applicant_phone?: string;
  applicant_address?: string;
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
  preferred_payment_frequency?: "weekly" | "biweekly" | "";
  preferred_start_date?: string | null;
  reference_consent?: boolean;
  flinks_login_id?: string;
  form_fields?: Record<string, string | string[]>;
};

type FinanceProfileForm = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  shippingAddressLine1: string;
  shippingAddressLine2: string;
  shippingCity: string;
  shippingState: string;
  shippingPostalCode: string;
  shippingCountry: string;
  jobTitle: string;
  jobPhone: string;
  reference1Name: string;
  reference1Phone: string;
  reference2Name: string;
  reference2Phone: string;
  preferredFrequency: "weekly" | "biweekly";
  preferredStartDate: string;
  password: string;
  confirmPassword: string;
  referenceConsent: boolean;
};

type ContactCheckResponse = {
  emailExists: boolean;
  phoneExists: boolean;
  canProceed: boolean;
  loginPath?: string;
  email?: string;
};

function normalizeLoginId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function looksLikeLoginId(value: string): boolean {
  return /^[A-Za-z0-9_-]{8,128}$/.test(value);
}

const FLINKS_LOGIN_ID_KEYS = ["flinksLoginId", "flinks_login_id", "loginId", "login_id"];
const FLINKS_STEP_KEYS = ["step", "event", "currentStep", "status"];
const FLINKS_SUCCESS_STEPS = new Set(["redirect", "success", "completed", "done"]);

function extractLoginIdFromUrl(urlValue: unknown): string | null {
  if (typeof urlValue !== "string" || !urlValue.trim()) return null;
  try {
    const parsed = new URL(urlValue);
    for (const key of FLINKS_LOGIN_ID_KEYS) {
      const candidate = normalizeLoginId(parsed.searchParams.get(key));
      if (candidate && looksLikeLoginId(candidate)) return candidate;
    }
  } catch {
    return null;
  }
  return null;
}

function findFlinksLoginId(value: unknown, depth = 0): string | null {
  if (depth > 5 || value === null || value === undefined) return null;

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFlinksLoginId(item, depth + 1);
      if (found) return found;
    }
    return null;
  }

  if (typeof value !== "object") return null;
  const record = value as Record<string, unknown>;

  for (const key of FLINKS_LOGIN_ID_KEYS) {
    const direct = normalizeLoginId(record[key]);
    if (direct && looksLikeLoginId(direct)) return direct;
  }

  const fromUrl =
    extractLoginIdFromUrl(record.redirectUrl) ||
    extractLoginIdFromUrl(record.redirect_url) ||
    extractLoginIdFromUrl(record.url);
  if (fromUrl) return fromUrl;

  for (const nestedValue of Object.values(record)) {
    if (typeof nestedValue === "object" && nestedValue !== null) {
      const found = findFlinksLoginId(nestedValue, depth + 1);
      if (found) return found;
    }
  }

  return null;
}

function findFlinksStep(value: unknown, depth = 0): string {
  if (depth > 5 || value === null || value === undefined) return "";

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFlinksStep(item, depth + 1);
      if (found) return found;
    }
    return "";
  }

  if (typeof value !== "object") return "";
  const record = value as Record<string, unknown>;

  for (const key of FLINKS_STEP_KEYS) {
    const raw = record[key];
    if (typeof raw === "string" && raw.trim()) return raw.trim().toLowerCase();
  }

  for (const nestedValue of Object.values(record)) {
    if (typeof nestedValue === "object" && nestedValue !== null) {
      const found = findFlinksStep(nestedValue, depth + 1);
      if (found) return found;
    }
  }

  return "";
}

function isIbvSuccessEvent(payload: unknown): boolean {
  const step = findFlinksStep(payload);
  return !!step && FLINKS_SUCCESS_STEPS.has(step);
}

function isTrustedIbvOrigin(origin: string, currentIbvUrl: string): boolean {
  try {
    const source = new URL(currentIbvUrl);
    const eventHost = new URL(origin).hostname.toLowerCase();
    const sourceHost = source.hostname.toLowerCase();
    if (eventHost === sourceHost) return true;
    return eventHost.endsWith(".fin.ag") || eventHost.endsWith(".flinks.com");
  } catch {
    return false;
  }
}

function readFormField(
  fields: Record<string, string | string[]> | undefined,
  ...keys: string[]
): string {
  if (!fields) return "";

  const normalized = new Map<string, string>();
  Object.entries(fields).forEach(([key, value]) => {
    const normalizedKey = key.trim().toLowerCase();
    if (!normalizedKey) return;
    if (Array.isArray(value)) {
      const first = value.find((v) => v && v.trim());
      if (first) normalized.set(normalizedKey, first.trim());
      return;
    }
    if (value && value.trim()) normalized.set(normalizedKey, value.trim());
  });

  for (const key of keys) {
    const value = normalized.get(key.trim().toLowerCase());
    if (value) return value;
  }
  return "";
}

function normalizeText(value: unknown): string {
  return String(value ?? "").trim();
}

function normalizeCountryCode(value: unknown): string {
  const raw = normalizeText(value);
  if (!raw) return "";

  const normalized = raw.toLowerCase().replace(/[^a-z]/g, "");
  if (normalized === "ca" || normalized === "can" || normalized === "canada") return "CA";
  if (normalized === "us" || normalized === "usa" || normalized === "unitedstates" || normalized === "unitedstatesofamerica") return "US";

  const upper = raw.toUpperCase();
  if (/^[A-Z]{2,3}$/.test(upper)) return upper;
  return raw;
}

function normalizeDigits(value: unknown): string {
  return normalizeText(value).replace(/\D/g, "");
}

function isEmailLike(value: unknown): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeText(value));
}

function isPhoneLike(value: unknown): boolean {
  const digits = normalizeDigits(value);
  return digits.length >= 10 && digits.length <= 15;
}

function readFirstFieldValueMatching(
  fields: Record<string, string | string[]> | undefined,
  matcher: (value: string) => boolean,
): string {
  if (!fields) return "";
  for (const value of Object.values(fields)) {
    const values = Array.isArray(value) ? value : [value];
    for (const candidate of values) {
      const text = normalizeText(candidate);
      if (!text) continue;
      if (matcher(text)) return text;
    }
  }
  return "";
}

function appendAccessToken(path: string, accessToken: string | null): string {
  if (!accessToken) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}t=${encodeURIComponent(accessToken)}`;
}

function composeShippingAddress(form: FinanceProfileForm): string {
  const cityState = [form.shippingCity, form.shippingState].filter((value) => value.trim()).join(", ");
  const cityStatePostal = [cityState, form.shippingPostalCode].filter((value) => value.trim()).join(" ");
  return [
    form.shippingAddressLine1,
    form.shippingAddressLine2,
    cityStatePostal,
    normalizeCountryCode(form.shippingCountry),
  ]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(", ");
}

function buildInitialForm(application: FinanceApplication | null): FinanceProfileForm {
  const fields = application?.form_fields;
  const applicantEmail = normalizeText(application?.applicant_email);
  const capturedEmail = readFormField(fields, "email", "email address");
  const fallbackEmail = readFirstFieldValueMatching(fields, (value) => isEmailLike(value));
  const applicantPhone = normalizeText(application?.applicant_phone);
  const capturedPhone = readFormField(fields, "phone", "phone number", "telephone", "tel", "mobile");
  const fallbackPhone = readFirstFieldValueMatching(fields, (value) => isPhoneLike(value));
  const shippingCountry = normalizeCountryCode(
    readFormField(fields, "shipping_country", "shipping country", "country", "country code", "pays"),
  );

  return {
    firstName: application?.applicant_first_name || readFormField(fields, "first name", "firstname", "prenom"),
    lastName: application?.applicant_last_name || readFormField(fields, "last name", "lastname", "nom"),
    email: isEmailLike(applicantEmail)
      ? applicantEmail
      : isEmailLike(capturedEmail)
        ? capturedEmail
        : fallbackEmail,
    phone: isPhoneLike(applicantPhone)
      ? applicantPhone
      : isPhoneLike(capturedPhone)
        ? capturedPhone
        : fallbackPhone,
    shippingAddressLine1:
      readFormField(
        fields,
        "shipping_address_line1",
        "shipping address line 1",
        "shipping address 1",
        "address line 1",
        "address",
      ) || normalizeText(application?.applicant_address),
    shippingAddressLine2: readFormField(
      fields,
      "shipping_address_line2",
      "shipping address line 2",
      "shipping address 2",
      "address line 2",
      "apartment",
      "suite",
      "unit",
    ),
    shippingCity: readFormField(fields, "shipping_city", "shipping city", "city", "ville"),
    shippingState: readFormField(fields, "shipping_state", "shipping province", "shipping state", "province", "state", "region"),
    shippingPostalCode: readFormField(
      fields,
      "shipping_postal_code",
      "shipping postal code",
      "postal code",
      "zip",
      "zip code",
      "postcode",
    ),
    shippingCountry: shippingCountry || "CA",
    jobTitle: application?.employment_title || "",
    jobPhone: application?.employment_phone || "",
    reference1Name: application?.reference1_name || "",
    reference1Phone: application?.reference1_phone || "",
    reference2Name: application?.reference2_name || "",
    reference2Phone: application?.reference2_phone || "",
    preferredFrequency: application?.preferred_payment_frequency === "weekly" ? "weekly" : "biweekly",
    preferredStartDate: application?.preferred_start_date || "",
    password: "",
    confirmPassword: "",
    referenceConsent: !!application?.reference_consent,
  };
}

function isIbvPhaseStatus(status: string): boolean {
  return [
    "profile_completed",
    "ibv_started",
    "ibv_completed",
    "contract_signed",
    "under_review",
    "approved",
    "declined",
  ].includes(status);
}

function isContractPhaseStatus(status: string): boolean {
  return [
    "ibv_completed",
    "contract_signed",
    "under_review",
    "approved",
    "declined",
  ].includes(status);
}

export default function FinanceApply() {
  const location = useLocation();
  const navigate = useNavigate();
  const { token, loginWithToken } = useAuth();

  const searchParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const applicationId = searchParams.get("applicationId");
  const accessToken = searchParams.get("t");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [application, setApplication] = useState<FinanceApplication | null>(null);
  const [form, setForm] = useState<FinanceProfileForm>(() => buildInitialForm(null));
  const [phase, setPhase] = useState<"profile" | "ibv">("profile");
  const [ibvUrl, setIbvUrl] = useState(DEFAULT_FINANCE_WIDGET_URL);
  const [savingProfile, setSavingProfile] = useState(false);
  const [ibvSaving, setIbvSaving] = useState(false);
  const [checkingIbv, setCheckingIbv] = useState(false);
  const [syncState, setSyncState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [syncedLoginId, setSyncedLoginId] = useState<string | null>(null);
  const [showIbvInfoDialog, setShowIbvInfoDialog] = useState(false);
  const [profileReadyForIbv, setProfileReadyForIbv] = useState(false);
  const [existingLoginPath, setExistingLoginPath] = useState<string | null>(null);
  const [emailExists, setEmailExists] = useState(false);
  const [phoneExists, setPhoneExists] = useState(false);
  const syncedIdsRef = useRef<Set<string>>(new Set());

  const contractPath = useMemo(() => {
    if (!applicationId) return "/finance/contract";
    return appendAccessToken(`/finance/contract?applicationId=${applicationId}`, accessToken);
  }, [accessToken, applicationId]);

  const isProfileComplete = useMemo(() => {
    const required = [
      form.firstName,
      form.lastName,
      form.email,
      form.phone,
      form.shippingAddressLine1,
      form.shippingCity,
      form.shippingState,
      form.shippingPostalCode,
      form.shippingCountry,
      form.jobTitle,
      form.jobPhone,
      form.reference1Name,
      form.reference1Phone,
      form.reference2Name,
      form.reference2Phone,
      form.preferredStartDate,
      form.password,
      form.confirmPassword,
    ];
    return required.every((value) => value.trim().length > 0)
      && form.referenceConsent
      && form.password.length >= 6
      && form.password === form.confirmPassword;
  }, [form]);

  useEffect(() => {
    if (!applicationId) {
      setLoading(false);
      setError("Missing finance application ID. Start from checkout and click Finance.");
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
        setForm(buildInitialForm(nextApplication));
        setPhase(isIbvPhaseStatus(nextApplication.status) ? "ibv" : "profile");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load finance application.");
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, applicationId, token]);

  const checkContactAvailability = async (email: string, phone: string) => {
    const response = await apiRequest<ContactCheckResponse>("/api/v1/finance/contact-check/", {
      method: "POST",
      token,
      body: {
        email: email.trim(),
        phone: phone.trim(),
      },
    });
    setEmailExists(response.emailExists);
    setPhoneExists(response.phoneExists);
    setExistingLoginPath(response.loginPath || "/login");
    return response;
  };

  const startIbv = async () => {
    if (!applicationId) return;
    setIbvSaving(true);
    setError(null);
    try {
      const response = await apiRequest<{ ok: boolean; ibvUrl?: string; application: FinanceApplication }>(
        appendAccessToken(`/api/v1/finance/applications/${applicationId}/ibv/start/`, accessToken),
        {
          method: "POST",
          token,
        },
      );
      setApplication(response.application);
      setIbvUrl(response.ibvUrl || DEFAULT_FINANCE_WIDGET_URL);
      setPhase("ibv");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not start IBV.");
    } finally {
      setIbvSaving(false);
    }
  };

  const refreshIbvStatus = async () => {
    if (!applicationId) return;
    setCheckingIbv(true);
    setError(null);
    try {
      const response = await apiRequest<{ application: FinanceApplication }>(
        appendAccessToken(`/api/v1/finance/applications/${applicationId}/`, accessToken),
        { token },
      );
      setApplication(response.application);
      const completed =
        response.application.status === "ibv_completed" &&
        !!response.application.flinks_login_id;
      if (completed) {
        setSyncState("saved");
        navigate(contractPath, { replace: true });
      } else {
        setSyncState("error");
        setError("IBV is not completed yet. Please finish the IBV flow before continuing.");
      }
    } catch (err: unknown) {
      setSyncState("error");
      setError(err instanceof Error ? err.message : "Could not verify IBV status.");
    } finally {
      setCheckingIbv(false);
    }
  };

  const confirmAndStartIbv = async () => {
    setShowIbvInfoDialog(false);
    if (!profileReadyForIbv) return;
    setProfileReadyForIbv(false);
    await startIbv();
  };

  const checkContactOnBlur = async () => {
    if (!form.email.trim() && !form.phone.trim()) return;
    try {
      await checkContactAvailability(form.email, form.phone);
    } catch {
      // Ignore soft validation errors during blur checks.
    }
  };

  const onSubmitProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!applicationId) return;
    if (!form.referenceConsent) {
      setError("Please confirm consent for reference contact before continuing.");
      return;
    }
    if (!isProfileComplete) {
      setError("Please fill all required fields before continuing.");
      return;
    }

    setSavingProfile(true);
    setError(null);
    setExistingLoginPath(null);
    setEmailExists(false);
    setPhoneExists(false);

    try {
      const contact = await checkContactAvailability(form.email, form.phone);
      if (!contact.canProceed) {
        const loginPath = contact.loginPath || "/login";
        setExistingLoginPath(loginPath);
        setEmailExists(contact.emailExists);
        setPhoneExists(contact.phoneExists);
        setError("This email or phone already exists. Login to continue.");
        return;
      }

      const shippingAddress = composeShippingAddress(form);
      const response = await apiRequest<{ ok: boolean; application: FinanceApplication; accountCreated?: boolean; token?: string }>(
        appendAccessToken(`/api/v1/finance/applications/${applicationId}/profile/`, accessToken),
        {
          method: "POST",
          token,
          body: {
            firstName: form.firstName,
            lastName: form.lastName,
            email: form.email,
            phone: form.phone,
            address: shippingAddress,
            shippingAddressLine1: form.shippingAddressLine1,
            shippingAddressLine2: form.shippingAddressLine2,
            shippingCity: form.shippingCity,
            shippingState: form.shippingState,
            shippingPostalCode: form.shippingPostalCode,
            shippingCountry: normalizeCountryCode(form.shippingCountry),
            jobTitle: form.jobTitle,
            employer: "",
            jobPhone: form.jobPhone,
            jobDurationMonths: null,
            reference1Name: form.reference1Name,
            reference1Relation: "",
            reference1Phone: form.reference1Phone,
            reference2Name: form.reference2Name,
            reference2Relation: "",
            reference2Phone: form.reference2Phone,
            preferredFrequency: form.preferredFrequency,
            preferredStartDate: form.preferredStartDate,
            referenceConsent: form.referenceConsent,
            password: form.password,
            confirmPassword: form.confirmPassword,
          },
        },
      );
      if (response.accountCreated && response.token) {
        await loginWithToken(response.token);
      }
      setApplication(response.application);
      setProfileReadyForIbv(true);
      setShowIbvInfoDialog(true);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409) {
        const details = (err.details || {}) as Record<string, unknown>;
        const loginPath = typeof details.loginPath === "string" ? details.loginPath : "/login";
        setExistingLoginPath(loginPath);
        setEmailExists(Boolean(details.emailExists));
        setPhoneExists(Boolean(details.phoneExists));
      }
      setError(err instanceof Error ? err.message : "Could not save finance profile.");
    } finally {
      setSavingProfile(false);
    }
  };

  useEffect(() => {
    if (!applicationId || phase !== "ibv") return;

    const submitIbv = async (loginId: string, payload: unknown) => {
      if (syncedIdsRef.current.has(loginId)) return;
      syncedIdsRef.current.add(loginId);
      setSyncState("saving");

      try {
        const response = await apiRequest<{ ok: boolean; nextPath?: string; application: FinanceApplication }>(
          "/api/v1/finance/ibv/",
          {
            method: "POST",
            token,
            body: {
              applicationId,
              publicToken: accessToken,
              flinksLoginId: loginId,
              payload: typeof payload === "object" && payload !== null ? payload : { raw: payload },
            },
          },
        );
        setApplication(response.application);
        setSyncedLoginId(loginId);
        const completed =
          response.application.status === "ibv_completed" &&
          !!response.application.flinks_login_id;
        if (!completed) {
          setSyncState("error");
          return;
        }
        setSyncState("saved");
        navigate(response.nextPath || contractPath, { replace: true });
      } catch {
        setSyncState("error");
      }
    };

    const queryLoginId =
      searchParams.get("flinksLoginId") ??
      searchParams.get("flinks_login_id") ??
      searchParams.get("loginId") ??
      searchParams.get("login_id");

    if (queryLoginId && looksLikeLoginId(queryLoginId)) {
      void submitIbv(queryLoginId, { source: "querystring" });
    }

    const onMessage = (event: MessageEvent) => {
      if (!isTrustedIbvOrigin(event.origin, ibvUrl)) return;
      if (!isIbvSuccessEvent(event.data)) return;
      const loginId = findFlinksLoginId(event.data);
      if (!loginId) return;
      void submitIbv(loginId, event.data);
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [accessToken, applicationId, contractPath, ibvUrl, navigate, phase, searchParams, token]);

  if (loading) {
    return (
      <div className="container-page py-10">
        <Card className="p-8">
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading finance application...
          </div>
        </Card>
      </div>
    );
  }

  if (error && !application) {
    return (
      <div className="container-page py-10">
        <Card className="p-8">
          <p className="text-sm text-destructive">{error}</p>
          <div className="mt-4">
            <Button asChild variant="outline">
              <Link to="/shop">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to shop
              </Link>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const showContractCallToAction = application ? isContractPhaseStatus(application.status) : false;
  const currentStep = showContractCallToAction ? 3 : phase === "ibv" ? 2 : 1;
  const steps = [
    { id: 1, label: "Profile" },
    { id: 2, label: "IBV" },
    { id: 3, label: "Contract" },
  ];

  return (
    <div className="container-page py-10">
      <Breadcrumbs
        items={[
          { label: "Shop Tires", to: "/shop" },
          { label: "Financing" },
        ]}
      />

      <Card className="mt-6 p-6 sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold sm:text-3xl">Simply Finance Application</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Fill the short profile, complete IBV, then review and sign your contract.
            </p>
            {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link to="/shop">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to shop
              </Link>
            </Button>
            {phase === "ibv" && (
              <Button asChild variant="secondary">
                <a href={ibvUrl} target="_blank" rel="noreferrer">
                  Open IBV in new tab
                  <ExternalLink className="ml-2 h-4 w-4" />
                </a>
              </Button>
            )}
          </div>
        </div>

        <div className="mt-6 grid gap-2 rounded-lg border border-border bg-secondary/20 p-3 sm:grid-cols-3">
          {steps.map((step) => {
            const done = step.id < currentStep;
            const active = step.id === currentStep;
            return (
              <div
                key={step.id}
                className={`rounded-md px-3 py-2 text-sm ${
                  done ? "bg-brand text-brand-foreground" : active ? "border border-brand/30 bg-brand/10 text-foreground" : "bg-background text-muted-foreground"
                }`}
              >
                <span className="font-semibold">{step.id}. {step.label}</span>
                <span className="ml-2 text-xs">{done ? "Finished" : active ? "In progress" : "Pending"}</span>
              </div>
            );
          })}
        </div>

        {showContractCallToAction && (
          <div className="mt-6 rounded-lg border border-brand/30 bg-brand/5 p-4">
            <p className="text-sm">
              IBV is completed for this application. Continue to contract review and signature.
            </p>
            <Button className="mt-3" asChild>
              <Link to={contractPath}>Continue to contract</Link>
            </Button>
          </div>
        )}

        {!showContractCallToAction && phase === "profile" && (
          <form className="mt-6 space-y-5" onSubmit={onSubmitProfile}>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="firstName">First Name</Label>
                <Input id="firstName" value={form.firstName} onChange={(e) => setForm((s) => ({ ...s, firstName: e.target.value }))} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lastName">Last Name</Label>
                <Input id="lastName" value={form.lastName} onChange={(e) => setForm((s) => ({ ...s, lastName: e.target.value }))} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  value={form.email}
                  onChange={(e) => {
                    setEmailExists(false);
                    setForm((s) => ({ ...s, email: e.target.value }));
                  }}
                  onBlur={checkContactOnBlur}
                  required
                />
                {emailExists && (
                  <p className="text-xs text-destructive">
                    This email already exists.{" "}
                    <Link to={existingLoginPath || "/login"} className="underline">
                      Login here
                    </Link>
                    .
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="phone">Phone</Label>
                <Input
                  id="phone"
                  value={form.phone}
                  onChange={(e) => {
                    setPhoneExists(false);
                    setForm((s) => ({ ...s, phone: e.target.value }));
                  }}
                  onBlur={checkContactOnBlur}
                  required
                />
                {phoneExists && (
                  <p className="text-xs text-destructive">
                    This phone number already exists.{" "}
                    <Link to={existingLoginPath || "/login"} className="underline">
                      Login here
                    </Link>
                    .
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-md border border-border p-4">
              <p className="mb-3 text-sm font-semibold">Shipping Address</p>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5 md:col-span-2">
                  <Label htmlFor="shippingAddressLine1">Address Line 1</Label>
                  <Input
                    id="shippingAddressLine1"
                    value={form.shippingAddressLine1}
                    onChange={(e) => setForm((s) => ({ ...s, shippingAddressLine1: e.target.value }))}
                    required
                  />
                </div>
                <div className="space-y-1.5 md:col-span-2">
                  <Label htmlFor="shippingAddressLine2">Address Line 2 (Optional)</Label>
                  <Input
                    id="shippingAddressLine2"
                    value={form.shippingAddressLine2}
                    onChange={(e) => setForm((s) => ({ ...s, shippingAddressLine2: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="shippingCity">City</Label>
                  <Input
                    id="shippingCity"
                    value={form.shippingCity}
                    onChange={(e) => setForm((s) => ({ ...s, shippingCity: e.target.value }))}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="shippingState">Province / State</Label>
                  <Input
                    id="shippingState"
                    value={form.shippingState}
                    onChange={(e) => setForm((s) => ({ ...s, shippingState: e.target.value }))}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="shippingPostalCode">Postal / ZIP Code</Label>
                  <Input
                    id="shippingPostalCode"
                    value={form.shippingPostalCode}
                    onChange={(e) => setForm((s) => ({ ...s, shippingPostalCode: e.target.value }))}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="shippingCountry">Country (CA / US)</Label>
                  <Input
                    id="shippingCountry"
                    value={form.shippingCountry}
                    onChange={(e) => setForm((s) => ({ ...s, shippingCountry: e.target.value }))}
                    onBlur={(e) => setForm((s) => ({ ...s, shippingCountry: normalizeCountryCode(e.target.value) }))}
                    placeholder="CA"
                    required
                  />
                </div>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="jobTitle">Job Title</Label>
                <Input id="jobTitle" value={form.jobTitle} onChange={(e) => setForm((s) => ({ ...s, jobTitle: e.target.value }))} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="jobPhone">Job Phone</Label>
                <Input id="jobPhone" value={form.jobPhone} onChange={(e) => setForm((s) => ({ ...s, jobPhone: e.target.value }))} required />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm((s) => ({ ...s, password: e.target.value }))}
                  minLength={6}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="confirmPassword">Confirm Password</Label>
                <Input
                  id="confirmPassword"
                  type="password"
                  value={form.confirmPassword}
                  onChange={(e) => setForm((s) => ({ ...s, confirmPassword: e.target.value }))}
                  minLength={6}
                  required
                />
                {form.confirmPassword.length > 0 && form.password !== form.confirmPassword && (
                  <p className="text-xs text-destructive">Passwords do not match.</p>
                )}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="reference1Name">Reference 1 Name</Label>
                <Input id="reference1Name" value={form.reference1Name} onChange={(e) => setForm((s) => ({ ...s, reference1Name: e.target.value }))} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="reference1Phone">Reference 1 Phone</Label>
                <Input id="reference1Phone" value={form.reference1Phone} onChange={(e) => setForm((s) => ({ ...s, reference1Phone: e.target.value }))} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="reference2Name">Reference 2 Name</Label>
                <Input id="reference2Name" value={form.reference2Name} onChange={(e) => setForm((s) => ({ ...s, reference2Name: e.target.value }))} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="reference2Phone">Reference 2 Phone</Label>
                <Input id="reference2Phone" value={form.reference2Phone} onChange={(e) => setForm((s) => ({ ...s, reference2Phone: e.target.value }))} required />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Payment Frequency</Label>
                <Select
                  value={form.preferredFrequency}
                  onValueChange={(value: "weekly" | "biweekly") => setForm((s) => ({ ...s, preferredFrequency: value }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekly">Weekly (16 payments)</SelectItem>
                    <SelectItem value="biweekly">Bi-weekly (8 payments)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="preferredStartDate">Preferred Start Date</Label>
                <Input
                  id="preferredStartDate"
                  type="date"
                  value={form.preferredStartDate}
                  onChange={(e) => setForm((s) => ({ ...s, preferredStartDate: e.target.value }))}
                  required
                />
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-md border border-border p-3">
              <Checkbox
                id="referenceConsent"
                checked={form.referenceConsent}
                onCheckedChange={(checked) => setForm((s) => ({ ...s, referenceConsent: checked === true }))}
              />
              <Label htmlFor="referenceConsent" className="text-sm font-normal leading-relaxed">
                I confirm I have consent to provide the listed references and authorize Simply Tires to contact them for this application.
              </Label>
            </div>

            <Button
              type="submit"
              disabled={savingProfile || ibvSaving || !isProfileComplete || emailExists || phoneExists}
              className="bg-red-600 text-white hover:bg-red-700 disabled:bg-zinc-300 disabled:text-zinc-500"
            >
              {(savingProfile || ibvSaving) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Continue to IBV
            </Button>
          </form>
        )}

        {!showContractCallToAction && phase === "ibv" && (
          <div className="mt-6">
            <div className="mb-3 text-sm text-muted-foreground">
              Complete the banking verification below. You will be redirected only after IBV success is confirmed.
            </div>
            {syncState === "saving" && <p className="mb-3 text-xs text-muted-foreground">Syncing IBV status...</p>}
            {syncState === "saved" && syncedLoginId && (
              <p className="mb-3 text-xs text-green-700">IBV synced: {syncedLoginId}</p>
            )}
            {syncState === "error" && (
              <p className="mb-3 text-xs text-destructive">Could not sync IBV yet. Try completing IBV again.</p>
            )}
            <div className="mb-3">
              <Button type="button" variant="outline" onClick={refreshIbvStatus} disabled={checkingIbv || syncState === "saving"}>
                {(checkingIbv || syncState === "saving") && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                I completed IBV, check status
              </Button>
            </div>
            <div className="overflow-hidden rounded-lg border border-border bg-background">
              <iframe
                title="Simply Finance Widget"
                src={ibvUrl}
                className="h-[82vh] min-h-[680px] w-full"
                loading="lazy"
              />
            </div>
          </div>
        )}

        <AlertDialog open={showIbvInfoDialog} onOpenChange={setShowIbvInfoDialog}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Before You Continue to Flinks</AlertDialogTitle>
              <AlertDialogDescription>
                You are about to connect your bank account securely with Flinks so we can verify your pay and review your application without a hard credit check.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setProfileReadyForIbv(false)}>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={confirmAndStartIbv}>Continue to Flinks IBV</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Card>
    </div>
  );
}
