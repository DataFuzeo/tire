import { useEffect, useId, useRef } from "react";
import { AlertCircle, Settings2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTireConnectScript } from "@/hooks/useTireConnectScript";
import { useAuth } from "@/context/AuthContext";
import { apiRequest } from "@/lib/api";
import { isTireLoanEnabled } from "@/lib/featureFlags";
import { cn } from "@/lib/utils";

export type TCSizePart = {
  size_part_1: string;
  size_part_2: string;
  size_part_3: string;
};

export interface TCWidgetInstance {
  searchTiresBySize?: (args: {
    size: { front: TCSizePart; rear?: TCSizePart };
    season_id?: string;
    location_id?: number | string;
  }) => void;
  searchTiresByRawSize?: (args: {
    size: string;
    season_id?: string;
    location_id?: number | string;
  }) => void;
  searchTiresByVIN?: (args: {
    vin: string;
    location_id?: number | string;
  }) => void;
  searchTiresByLicense?: (args: {
    state: string;
    license: string;
    location_id?: number | string;
  }) => void;
  searchTiresByPartNumbers?: (args: {
    part_numbers: string[];
    location_id?: number | string;
  }) => void;
  changeLocation?: (locationId: string | number) => void;
  addCustomerInfo?: (info: unknown) => void;
  getInfo?: () => unknown;
}

interface TCInitOptions {
  apikey: string;
  container: string;
  locale?: string;
  location_id?: string;
  locator?: boolean;
  location_lock?: boolean;
  services_widget_url?: string;
  allowed_products?: Array<"tire" | "wheel" | "package">;
  fitment?: "oe" | "extended" | "extreme";
  locator_props?: {
    location_list?: boolean;
    center_coords?: [number, number];
    mode?: "manual" | "auto";
  };
}

interface TCSearchOptions {
  apikey: string;
  container: string;
  locale?: string;
  location_id?: string;
  location_lock?: boolean;
  redirect_url?: string;
}

interface TCLegacySearchOptions {
  apikey: string;
  container: string;
  locale?: string;
  redirectUrl?: string;
  view?: "full" | "compact";
  layout?: "vertical" | "horizontal";
}

interface TCOffersOptions {
  apikey: string;
  container: string;
  locale?: string;
  redirectUrl?: string;
}

interface TCServicesOptions {
  apikey: string;
  container: string;
  locale?: string;
  redirectUrl?: string;
  locationSelector?: "auto" | "dropdown" | "locator" | "lock";
  locationList?: boolean;
  mode?: "manual" | "auto";
}

declare global {
  interface Window {
    TCWidget?: {
      init?: (options: TCInitOptions) => Promise<TCWidgetInstance> | TCWidgetInstance | void;
      initSearch?: (options: TCSearchOptions) => Promise<TCWidgetInstance> | TCWidgetInstance | void;
      initForm?: (options: TCLegacySearchOptions) => Promise<TCWidgetInstance> | TCWidgetInstance | void;
      initOffers?: (options: TCOffersOptions) => void;
      initServices?: (options: TCServicesOptions) => void;
    };
  }
}

type BaseProps = {
  apiKey?: string;
  locale?: string;
  locationId?: string;
  className?: string;
  /**
   * Replaces the checkout submit action with two in-widget actions:
   * `Pay` (normal submission) and `Finance` (capture + IBV redirect).
   */
  interceptCheckoutSubmit?: boolean;
  financeRedirectPath?: string;
  onReady?: (widget: TCWidgetInstance) => void;
};

type TireWheelProps = BaseProps & {
  kind?: "tire_wheel";
  locator?: boolean;
  locatorProps?: {
    locationList?: boolean;
    centerCoords?: [number, number];
    mode?: "manual" | "auto";
  };
  locationLock?: boolean;
  servicesWidgetUrl?: string;
  allowedProducts?: Array<"tire" | "wheel" | "package">;
  fitment?: "oe" | "extended" | "extreme";
};

type SearchProps = BaseProps & {
  kind: "search";
  redirectUrl?: string;
  locationLock?: boolean;
  view?: "full" | "compact";
  layout?: "vertical" | "horizontal";
};

type OffersProps = BaseProps & {
  kind: "offers";
  redirectUrl?: string;
};

type ServicesProps = BaseProps & {
  kind: "services";
  redirectUrl?: string;
  locationSelector?: "auto" | "dropdown" | "locator" | "lock";
  locationList?: boolean;
  mode?: "manual" | "auto";
};

export type TireConnectWidgetProps =
  | TireWheelProps
  | SearchProps
  | OffersProps
  | ServicesProps;

const FINANCE_MARKUP_MULTIPLIER = 1.55;
const FINANCE_PER_TIRE_FEE = 5 + 10;
const CHECKOUT_RECYCLING_FEE_PER_TIRE = 5;
const MAX_REASONABLE_TIRE_QTY = 12;
const MAX_TEXT_INFERRED_TIRE_QTY = 8;
const BIWEEKLY_INSTALLMENTS = 8;
const WEEKLY_INSTALLMENTS = 16;
const FINANCE_SLOT_ATTR = "data-st-finance-slot";
const FINANCE_ACTION_ATTR = "data-st-finance-action";
const FINANCE_ACTION_GROUP_ATTR = "data-st-finance-group";
const FINANCE_PAY_ACTION_ATTR = "data-st-pay-action";
const SHIPPING_VALIDATION_BOUND_ATTR = "data-st-shipping-validation-bound";
const SHIPPING_FIELDS_SECTION_ATTR = "data-st-shipping-fields";
const PAY_CAPTURE_IN_FLIGHT_ATTR = "data-st-pay-capture-inflight";
const PAY_CAPTURE_BYPASS_ATTR = "data-st-pay-capture-bypass";
const SHIPPING_ESTIMATE_IN_FLIGHT_ATTR = "data-st-shipping-estimate-inflight";
const SHIPPING_ESTIMATE_READY_ATTR = "data-st-shipping-estimate-ready";
const SHIPPING_ESTIMATE_SIGNATURE_ATTR = "data-st-shipping-estimate-signature";
const SHIPPING_ESTIMATE_FEE_ATTR = "data-st-shipping-estimate-fee";
const SHIPPING_ESTIMATE_TIMESTAMP_ATTR = "data-st-shipping-estimate-at";
const SHIPPING_ESTIMATE_GLOBAL_SIGNATURE_ATTR = "data-st-shipping-estimate-global-signature";
const SHIPPING_ESTIMATE_GLOBAL_FEE_ATTR = "data-st-shipping-estimate-global-fee";
const SHIPPING_ESTIMATE_GLOBAL_TOTAL_ATTR = "data-st-shipping-estimate-global-total";
const SHIPPING_ESTIMATE_GLOBAL_TIMESTAMP_ATTR = "data-st-shipping-estimate-global-at";
const SHIPPING_VALUE_LOADING_ATTR = "data-st-shipping-loading";
const SHIPPING_VALUE_PREVIOUS_ATTR = "data-st-shipping-previous";
const SUMMARY_SHIPPING_NOTE_ATTR = "data-st-summary-shipping-note";
const CHECKOUT_SHIPPING_CACHE_KEY = "simplytires.checkoutShipping.v1";
const TIRE_DETAILS_SIZE_ATTR = "data-st-tire-size";
const TIRE_DETAILS_DESC_ATTR = "data-st-tire-description";
const SHIPPING_FIELDS_STYLE_ID = "simplytires-shipping-fields-style";
const LOCAL_FINANCE_LEADS_KEY = "simplytires.financeLeads.v1";
const FINANCE_STYLE_ID = "simplytires-finance-offer-style";
const WIDGET_UI_STYLE_ID = "simplytires-widget-ui-style";
const SHOW_FINANCE_RECOMMENDATIONS = true;
let PAY_IN_FULL_LABEL = "Pay in Full Today";
let PAY_IN_INSTALLMENTS_LABEL = "Pay in Installments";
let CHECKOUT_SHIPPING_PENDING_TEXT = "* enter your address to see shipping price *";
const TIRE_SIZE_REGEX = /\b(?:LT|P|ST)?\s*(\d{3}\/\d{2}(?:ZR|R)\d{2})\b/i;
let SUMMARY_GENERIC_SHIPPING_NOTE =
  "* approximate shipping based on the store address. Final shipping is recalculated at checkout.";
let SUMMARY_APPROXIMATE_SHIPPING_PROMPT =
  "* approximate shipping based on the store address *";
const SHIPPING_LABEL_REGEX = /\b(shipping|delivery|livraison)\b/i;
const PAYMENT_DUE_LABEL_REGEX = /\b(payment\s*due|amount\s*due|montant\s*a\s*payer|paiement\s*du)\b/i;
const TOTAL_PRICE_LABEL_REGEX = /\b(total\s*price|prix\s*total)\b/i;
const TOTAL_LABEL_REGEX = /^\s*(total)\s*$/i;
let CHECKING_LABEL = "Checking...";
let SAVING_LABEL = "Saving...";
let LOADING_LABEL = "Loading...";
let SHIPPING_REQUIRED_ALERT = "Please wait for shipping fees to finish loading before placing the order.";
let SHIPPING_REQUIRED_SHORT_ALERT = "Please wait for shipping fees to finish loading.";
let SHIPPING_INFO_REQUIRED_ALERT_PREFIX = "Please complete your shipping information before payment:";
let FINANCE_EXISTS_ALERT = "A financing application already exists for this client. A second financing order is not allowed. Please login to continue the existing financing file.";
let LOGIN_CONTINUE_ALERT_SUFFIX = "Please login to continue your financing application.";
let FINANCE_START_FAILED_ALERT = "Could not start financing right now. Please try again.";
let EMAIL_EXISTS_ALERT = "This email already exists.";
let PHONE_EXISTS_ALERT = "This phone number already exists.";
let CONTACT_EXISTS_ALERT = "Contact information already exists.";
let WIDGET_NOT_CONFIGURED_TITLE = "TireConnect widget not configured";
let WIDGET_NOT_CONFIGURED_BODY = "Set VITE_TIRECONNECT_API_KEY in your .env file to enable the widget.";
let WIDGET_LOAD_ERROR_TITLE = "Couldn't load the TireConnect widget";
let WIDGET_LOAD_ERROR_BODY = "Please check your internet connection and refresh the page.";
let SHIPPING_ADDRESS_TITLE = "Shipping Address";
let SHIPPING_ADDRESS_NOTE = "Required before payment and shipment creation.";
let SHIPPING_LABEL_LINE1 = "Address line 1";
let SHIPPING_LABEL_LINE2 = "Address line 2";
let SHIPPING_LABEL_CITY = "City";
let SHIPPING_LABEL_STATE = "Province / State";
let SHIPPING_LABEL_POSTAL = "Postal / ZIP Code";
let SHIPPING_LABEL_COUNTRY = "Country (2-letter code)";
let SHIPPING_COUNTRY_PLACEHOLDER = "CA";
let ORDER_ACTION_LABEL = "Order";

function isFrenchLocale(locale: string | undefined): boolean {
  return String(locale || "").toLowerCase().startsWith("fr");
}

function setWidgetCopyForLocale(locale: string | undefined) {
  if (isFrenchLocale(locale)) {
    PAY_IN_FULL_LABEL = "Payer en entier aujourd'hui";
    PAY_IN_INSTALLMENTS_LABEL = "Payer en versements";
    CHECKOUT_SHIPPING_PENDING_TEXT = "* en attente de l'adresse de livraison de ce devis *";
    SUMMARY_GENERIC_SHIPPING_NOTE =
      "* frais de livraison approximatifs selon l'adresse du magasin. Le tarif final est recalcule a la caisse.";
    SUMMARY_APPROXIMATE_SHIPPING_PROMPT =
      "* frais de livraison approximatifs selon l'adresse du magasin *";
    CHECKING_LABEL = "Verification...";
    SAVING_LABEL = "Enregistrement...";
    LOADING_LABEL = "Chargement...";
    SHIPPING_REQUIRED_ALERT = "Veuillez attendre la fin du calcul des frais de livraison avant de commander.";
    SHIPPING_REQUIRED_SHORT_ALERT = "Veuillez attendre la fin du calcul des frais de livraison.";
    SHIPPING_INFO_REQUIRED_ALERT_PREFIX = "Veuillez completer vos informations de livraison avant le paiement :";
    FINANCE_EXISTS_ALERT = "Un dossier de financement existe deja pour ce client. Un deuxieme dossier n'est pas permis. Veuillez vous connecter pour continuer.";
    LOGIN_CONTINUE_ALERT_SUFFIX = "Veuillez vous connecter pour continuer votre demande de financement.";
    FINANCE_START_FAILED_ALERT = "Impossible de lancer le financement maintenant. Veuillez reessayer.";
    EMAIL_EXISTS_ALERT = "Cette adresse courriel existe deja.";
    PHONE_EXISTS_ALERT = "Ce numero de telephone existe deja.";
    CONTACT_EXISTS_ALERT = "Ces informations de contact existent deja.";
    WIDGET_NOT_CONFIGURED_TITLE = "Widget TireConnect non configure";
    WIDGET_NOT_CONFIGURED_BODY = "Definissez VITE_TIRECONNECT_API_KEY dans votre fichier .env pour activer le widget.";
    WIDGET_LOAD_ERROR_TITLE = "Impossible de charger le widget TireConnect";
    WIDGET_LOAD_ERROR_BODY = "Verifiez votre connexion internet puis rechargez la page.";
    SHIPPING_ADDRESS_TITLE = "Adresse de livraison";
    SHIPPING_ADDRESS_NOTE = "Obligatoire avant paiement et creation d'expedition.";
    SHIPPING_LABEL_LINE1 = "Adresse ligne 1";
    SHIPPING_LABEL_LINE2 = "Adresse ligne 2";
    SHIPPING_LABEL_CITY = "Ville";
    SHIPPING_LABEL_STATE = "Province / Etat";
    SHIPPING_LABEL_POSTAL = "Code postal";
    SHIPPING_LABEL_COUNTRY = "Pays (code 2 lettres)";
    SHIPPING_COUNTRY_PLACEHOLDER = "CA";
    ORDER_ACTION_LABEL = "Commander";
    return;
  }

  PAY_IN_FULL_LABEL = "Pay in Full Today";
  PAY_IN_INSTALLMENTS_LABEL = "Pay in Installments";
  CHECKOUT_SHIPPING_PENDING_TEXT = "* waiting for the shipping address on this quote *";
  SUMMARY_GENERIC_SHIPPING_NOTE =
    "* approximate shipping based on the store address. Final shipping is recalculated at checkout.";
  SUMMARY_APPROXIMATE_SHIPPING_PROMPT =
    "* approximate shipping based on the store address *";
  CHECKING_LABEL = "Checking...";
  SAVING_LABEL = "Saving...";
  LOADING_LABEL = "Loading...";
  SHIPPING_REQUIRED_ALERT = "Please wait for shipping fees to finish loading before placing the order.";
  SHIPPING_REQUIRED_SHORT_ALERT = "Please wait for shipping fees to finish loading.";
  SHIPPING_INFO_REQUIRED_ALERT_PREFIX = "Please complete your shipping information before payment:";
  FINANCE_EXISTS_ALERT = "A financing application already exists for this client. A second financing order is not allowed. Please login to continue the existing financing file.";
  LOGIN_CONTINUE_ALERT_SUFFIX = "Please login to continue your financing application.";
  FINANCE_START_FAILED_ALERT = "Could not start financing right now. Please try again.";
  EMAIL_EXISTS_ALERT = "This email already exists.";
  PHONE_EXISTS_ALERT = "This phone number already exists.";
  CONTACT_EXISTS_ALERT = "Contact information already exists.";
  WIDGET_NOT_CONFIGURED_TITLE = "TireConnect widget not configured";
  WIDGET_NOT_CONFIGURED_BODY = "Set VITE_TIRECONNECT_API_KEY in your .env file to enable the widget.";
  WIDGET_LOAD_ERROR_TITLE = "Couldn't load the TireConnect widget";
  WIDGET_LOAD_ERROR_BODY = "Please check your internet connection and refresh the page.";
  SHIPPING_ADDRESS_TITLE = "Shipping Address";
  SHIPPING_ADDRESS_NOTE = "Required before payment and shipment creation.";
  SHIPPING_LABEL_LINE1 = "Address line 1";
  SHIPPING_LABEL_LINE2 = "Address line 2";
  SHIPPING_LABEL_CITY = "City";
  SHIPPING_LABEL_STATE = "Province / State";
  SHIPPING_LABEL_POSTAL = "Postal / ZIP Code";
  SHIPPING_LABEL_COUNTRY = "Country (2-letter code)";
  SHIPPING_COUNTRY_PLACEHOLDER = "CA";
  ORDER_ACTION_LABEL = "Order";
}

type PaymentQuote = {
  financedTotal: number;
  biWeeklyAmount: number;
  weeklyAmount: number;
};

type CheckoutTotals = {
  cashTotal: number | null;
  inferredQty: number;
  perTire: number | null;
  tireTotal: number | null;
  subTotal: number | null;
  taxTotal: number | null;
  shippingFee: number | null;
  paymentDue: number | null;
  recyclingFee: number | null;
  inference: {
    qtyFromSelect: number;
    qtyFromFields: number;
    qtyFromAmount: number;
    qtyFromRecycling: number;
    qtyFromText: number;
  };
};

type CheckoutShippingDetails = {
  fullName: string;
  email: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
};

type CheckoutTireDetails = {
  size: string;
  description: string;
};

type FinanceLeadPayload = {
  capturedAt: string;
  path: string;
  financeRedirectPath: string;
  formFields: Record<string, string | string[]>;
  summary: Record<string, string>;
  product: Record<string, string>;
  pricing: {
    cashTotal: number | null;
    financedTotal: number | null;
    weekly: number | null;
    biWeekly: number | null;
  };
  checkout: {
    fullUrl: string;
    tireQuantity: number;
    orderReference?: string;
    inference: CheckoutTotals["inference"];
  };
};

type FinanceCaptureResponse = {
  ok: boolean;
  id?: string;
  publicToken?: string;
  createdAt?: string;
};

type OrderCaptureResponse = {
  ok: boolean;
  id?: string;
  createdAt?: string;
};

type FinanceContactCheckResponse = {
  emailExists: boolean;
  phoneExists: boolean;
  canProceed: boolean;
  hasExistingFinance?: boolean;
  existingFinanceStatus?: string;
  loginPath?: string;
  email?: string;
};

type ShippingEstimateResponse = {
  ok: boolean;
  currency?: string;
  shippingFee?: number;
  cashTotal?: number;
  financedTotal?: number;
  source?: string;
};

function parseCurrencyAmount(value: string | null | undefined): number | null {
  if (!value) return null;

  const parseToken = (raw: string): number | null => {
    let token = raw.replace(/\s/g, "").replace(/[^\d,.-]/g, "");
    if (!token) return null;

    const sign = token.startsWith("-") ? -1 : 1;
    token = token.replace(/^-/, "");

    const hasComma = token.includes(",");
    const hasDot = token.includes(".");
    if (hasComma && hasDot) {
      if (token.lastIndexOf(".") > token.lastIndexOf(",")) {
        token = token.replace(/,/g, "");
      } else {
        token = token.replace(/\./g, "").replace(/,/g, ".");
      }
    } else if (hasComma) {
      const parts = token.split(",");
      const last = parts[parts.length - 1] || "";
      token = last.length === 2 ? `${parts.slice(0, -1).join("")}.${last}` : parts.join("");
    } else if (hasDot) {
      const parts = token.split(".");
      if (parts.length > 2) {
        const last = parts[parts.length - 1] || "";
        token = last.length === 2 ? `${parts.slice(0, -1).join("")}.${last}` : parts.join("");
      }
    }

    const parsed = Number.parseFloat(token) * sign;
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    return parsed;
  };

  const text = value.replace(/\u00A0/g, " ");
  const candidates: number[] = [];
  const addCandidate = (raw: string | undefined) => {
    const parsed = parseToken(raw || "");
    if (!parsed) return;
    // Reject obvious non-money values like long phone/order identifiers.
    if (parsed > 50000) return;
    candidates.push(parsed);
  };

  const currencyPattern = /(?:\$|cad|usd)\s*(-?\d[\d.,\s]*)|(-?\d[\d.,\s]*)\s*(?:\$|cad|usd)/gi;
  for (const match of text.matchAll(currencyPattern)) {
    addCandidate(match[1] || match[2]);
  }
  if (candidates.length) return candidates[candidates.length - 1];

  const decimalPattern = /-?\d[\d,\s]*[.,]\d{2}\b/g;
  for (const match of text.matchAll(decimalPattern)) {
    addCandidate(match[0]);
  }
  if (candidates.length) return candidates[candidates.length - 1];

  const genericPattern = /-?\d[\d,\s.]*/g;
  for (const match of text.matchAll(genericPattern)) {
    addCandidate(match[0]);
  }
  if (!candidates.length) return null;
  return candidates[candidates.length - 1];
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function parsePositiveInteger(value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const match = text.match(/\d+/);
  if (!match) return null;
  const parsed = Number.parseInt(match[0], 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

function calculatePaymentQuote(cashTotal: number, tireQuantity = 1): PaymentQuote {
  const normalizedQty = sanitizeQtyCandidate(parsePositiveInteger(tireQuantity) ?? 1) || 1;
  const financedTotal = Number(
    (cashTotal * FINANCE_MARKUP_MULTIPLIER + normalizedQty * FINANCE_PER_TIRE_FEE).toFixed(2),
  );
  const biWeeklyAmount = financedTotal / BIWEEKLY_INSTALLMENTS;
  const weeklyAmount = financedTotal / WEEKLY_INSTALLMENTS;
  return { financedTotal, biWeeklyAmount, weeklyAmount };
}

function sanitizeQtyCandidate(value: number, max = MAX_REASONABLE_TIRE_QTY): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded <= 0 || rounded > max) return 0;
  return rounded;
}

function isElementVisible(el: HTMLElement): boolean {
  if (typeof window === "undefined") return true;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
  return el.getClientRects().length > 0;
}

function pickLikelyQty(candidates: number[]): number | null {
  if (!candidates.length) return null;
  const counts = new Map<number, number>();
  candidates.forEach((value) => {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  });

  let bestValue: number | null = null;
  let bestCount = -1;
  counts.forEach((count, value) => {
    if (count > bestCount) {
      bestValue = value;
      bestCount = count;
      return;
    }
    if (count === bestCount && bestValue !== null && value < bestValue) {
      bestValue = value;
    }
  });
  return bestValue;
}

function readQty(root: ParentNode): number {
  const visibleCandidates: number[] = [];
  const allCandidates: number[] = [];
  root
    .querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      [
        'select[data-tctid="qty"]',
        'input[data-tctid="qty"]',
        'select[data-tctid="quantity"]',
        'input[data-tctid="quantity"]',
        'select[name*="qty" i]',
        'input[name*="qty" i]',
        'select[name*="quantity" i]',
        'input[name*="quantity" i]',
        'input[id*="qty" i]',
        'input[id*="quantity" i]',
        'select[id*="qty" i]',
        'select[id*="quantity" i]',
      ].join(", "),
    )
    .forEach((control) => {
      if (control instanceof HTMLInputElement && control.type === "hidden") return;
      const parsed = sanitizeQtyCandidate(parsePositiveInteger(control.value) ?? 0);
      if (!parsed) return;
      allCandidates.push(parsed);
      if (isElementVisible(control)) {
        visibleCandidates.push(parsed);
      }
    });

  root
    .querySelectorAll<HTMLElement>('[data-tctid="qty"], [data-tctid="quantity"]')
    .forEach((el) => {
      const parsed = sanitizeQtyCandidate(parsePositiveInteger(el.textContent) ?? 0);
      if (!parsed) return;
      allCandidates.push(parsed);
      if (isElementVisible(el)) {
        visibleCandidates.push(parsed);
      }
    });

  const likelyVisible = pickLikelyQty(visibleCandidates);
  if (likelyVisible) return likelyVisible;

  const likelyAny = pickLikelyQty(allCandidates);
  if (likelyAny) return likelyAny;
  return 1;
}

function getSummaryCellAmount(row: Element | null): number | null {
  if (!row) return null;
  const valueCell = row.querySelector("td:last-child");
  return parseCurrencyAmount(valueCell?.textContent);
}

function normalizeLookupKey(value: string | null | undefined): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function readSummaryAmountByLabel(root: ParentNode, matcher: RegExp): number | null {
  const rows = root.querySelectorAll("tr");
  for (const row of rows) {
    const firstCell = row.querySelector("td:first-child");
    const label = normalizeText(firstCell?.textContent);
    if (!label || !matcher.test(label)) continue;
    const amount = getSummaryCellAmount(row);
    if (amount !== null) return amount;
  }
  return null;
}

function findSummaryValueCellByLabel(root: ParentNode, matcher: RegExp): HTMLElement | null {
  const rows = root.querySelectorAll("tr");
  for (const row of rows) {
    const firstCell = row.querySelector("td:first-child");
    const label = normalizeText(firstCell?.textContent);
    if (!label || !matcher.test(label)) continue;
    const valueCell = row.querySelector("td:last-child");
    if (valueCell instanceof HTMLElement) return valueCell;
  }
  return null;
}

function setSummaryAmountByLabel(root: ParentNode, matcher: RegExp, amount: number): boolean {
  const valueCell = findSummaryValueCellByLabel(root, matcher);
  if (!valueCell) return false;
  valueCell.textContent = formatCurrency(amount);
  return true;
}

function collectQtyFromText(root: ParentNode): number {
  const candidates: number[] = [];
  const chunks: string[] = [];

  root
    .querySelectorAll<HTMLElement>(
      [
        '[data-tctid="page_checkout"]',
        '[data-tctid="price_summary"]',
        '[data-tctid="tire_set"]',
        '[data-tctid="product_name"]',
        '[data-tctid="note"]',
      ].join(", "),
    )
    .forEach((el) => {
      const text = normalizeText(el.textContent);
      if (text) chunks.push(text);
    });

  if (!chunks.length) {
    const text = normalizeText((root as HTMLElement).textContent);
    if (text) chunks.push(text);
  }

  const patterns = [
    /\b(?:qty|quantity|quantite|qte)\s*[:-]?\s*([1-9]\d?)\b/gi,
    /\b([1-9]\d?)\s*(?:x|×)\s*(?:tires?|pneus?)?\b/gi,
    /\b([1-9]\d?)\s*(?:tires?|pneus?)\b/gi,
  ];

  for (const text of chunks) {
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(text)) !== null) {
        const parsed = sanitizeQtyCandidate(
          parsePositiveInteger(match[1]) ?? 0,
          MAX_TEXT_INFERRED_TIRE_QTY,
        );
        if (parsed) candidates.push(parsed);
      }
    }
  }

  return candidates.length ? Math.max(...candidates) : 0;
}

function readQtyFromFields(fields: Record<string, string | string[]>): number | null {
  const candidates: number[] = [];
  Object.entries(fields).forEach(([key, rawValue]) => {
    const normalizedKey = normalizeLookupKey(key);
    if (
      !normalizedKey.includes("qty") &&
      !normalizedKey.includes("quantity") &&
      !normalizedKey.includes("quantite") &&
      !normalizedKey.includes("qte")
    ) {
      return;
    }

    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    values.forEach((value) => {
      const parsed = sanitizeQtyCandidate(parsePositiveInteger(value) ?? 0);
      if (parsed) candidates.push(parsed);
    });
  });

  return pickLikelyQty(candidates);
}

function readCheckoutTotals(checkoutPage: ParentNode, fallbackQty: number | null = null): CheckoutTotals {
  const qtyFromSelect = sanitizeQtyCandidate(readQty(checkoutPage));
  const qtyFromFields = sanitizeQtyCandidate(Math.max(fallbackQty ?? 0, 0));
  const perTire = parseCurrencyAmount(
    checkoutPage.querySelector<HTMLElement>('[data-tctid="product_price"]')?.textContent,
  );
  const tireTotal =
    getSummaryCellAmount(checkoutPage.querySelector('tr[data-tctid="tires_price"]')) ??
    readSummaryAmountByLabel(checkoutPage, /tire total/i);
  const subTotal = getSummaryCellAmount(
    checkoutPage.querySelector('tr[data-tctid="sub_total"]'),
  );
  const paymentDue =
    getSummaryCellAmount(checkoutPage.querySelector('tr[data-tctid="payment_due"]')) ??
    readSummaryAmountByLabel(checkoutPage, PAYMENT_DUE_LABEL_REGEX);
  const totalPrice =
    getSummaryCellAmount(checkoutPage.querySelector('tr[data-tctid="total_price"]')) ??
    readSummaryAmountByLabel(checkoutPage, TOTAL_PRICE_LABEL_REGEX) ??
    readSummaryAmountByLabel(checkoutPage, TOTAL_LABEL_REGEX);
  const shippingFee =
    getSummaryCellAmount(checkoutPage.querySelector('tr[data-tctid="shipping_fees"]')) ??
    readSummaryAmountByLabel(checkoutPage, SHIPPING_LABEL_REGEX);
  const taxTotal =
    getSummaryCellAmount(checkoutPage.querySelector('tr[data-tctid="taxes"]')) ??
    readSummaryAmountByLabel(checkoutPage, /tax/i);
  const recyclingFee = readSummaryAmountByLabel(checkoutPage, /recycling/i);

  const qtyFromAmount = sanitizeQtyCandidate(
    tireTotal && perTire && perTire > 0
      ? Math.round(tireTotal / perTire)
      : 0,
  );
  const qtyFromRecycling = sanitizeQtyCandidate(
    recyclingFee && recyclingFee > 0
      ? Math.round(recyclingFee / CHECKOUT_RECYCLING_FEE_PER_TIRE)
      : 0,
  );
  const qtyFromText = sanitizeQtyCandidate(
    collectQtyFromText(checkoutPage),
    MAX_TEXT_INFERRED_TIRE_QTY,
  );

  let inferredQty = 1;
  if (qtyFromAmount > 0 && qtyFromRecycling > 0) {
    inferredQty = Math.abs(qtyFromAmount - qtyFromRecycling) <= 1
      ? Math.max(qtyFromAmount, qtyFromRecycling)
      : qtyFromAmount;
  } else if (qtyFromAmount > 0) {
    inferredQty = qtyFromAmount;
  } else if (qtyFromRecycling > 0) {
    inferredQty = qtyFromRecycling;
  } else if (qtyFromFields > 0) {
    inferredQty = qtyFromFields;
  } else if (qtyFromSelect > 1) {
    inferredQty = qtyFromSelect;
  } else if (qtyFromText > 1) {
    inferredQty = qtyFromText;
  } else if (qtyFromSelect > 0) {
    inferredQty = qtyFromSelect;
  }

  const derivedTotal = perTire ? perTire * inferredQty : null;
  const referenceTotal = tireTotal ?? derivedTotal ?? subTotal ?? null;
  const isReasonableRelative = (candidate: number | null, reference: number | null) => {
    if (candidate === null) return false;
    if (reference === null || reference <= 0) return true;
    return candidate >= reference * 0.6 && candidate <= reference * 2.2;
  };

  let cashTotal: number | null = null;
  if (isReasonableRelative(paymentDue, referenceTotal)) {
    cashTotal = paymentDue;
  } else if (isReasonableRelative(totalPrice, referenceTotal)) {
    cashTotal = totalPrice;
  } else {
    cashTotal = referenceTotal ?? paymentDue ?? totalPrice ?? subTotal ?? derivedTotal;
  }

  return {
    cashTotal,
    inferredQty,
    perTire,
    tireTotal,
    subTotal,
    taxTotal,
    shippingFee,
    paymentDue,
    recyclingFee,
    inference: {
      qtyFromSelect,
      qtyFromFields,
      qtyFromAmount,
      qtyFromRecycling,
      qtyFromText,
    },
  };
}
function ensureFinanceStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById(FINANCE_STYLE_ID)) return;

  const style = document.createElement("style");
  style.id = FINANCE_STYLE_ID;
  style.textContent = `
.st-finance-offer {
  border: 1px solid #bfdbfe;
  border-radius: 12px;
  background: linear-gradient(135deg, #eff6ff, #dbeafe);
  color: #0f172a;
  box-shadow: 0 8px 22px rgba(37, 99, 235, 0.22);
}
.st-finance-offer__title {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  margin-bottom: 0.35rem;
  font-size: 0.84rem;
  font-weight: 800;
  letter-spacing: 0.1em;
  color: #1d4ed8;
  text-transform: uppercase;
}
.st-finance-offer__title::before {
  content: "";
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: #2563eb;
  animation: stFinanceBlink 1.05s ease-in-out infinite;
}
.st-finance-offer__text {
  font-size: 1.04rem;
  font-weight: 900;
  color: #0b3ea9;
  line-height: 1.3;
}
.st-finance-offer__amount {
  color: #1d4ed8;
  font-weight: 900;
}
@keyframes stFinanceBlink {
  0%, 100% { opacity: 0.4; transform: scale(0.92); }
  50% { opacity: 1; transform: scale(1); }
}`;
  document.head.appendChild(style);
}

function ensureWidgetUiStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById(WIDGET_UI_STYLE_ID)) return;

  const style = document.createElement("style");
  style.id = WIDGET_UI_STYLE_ID;
  style.textContent = `
.st-widget-root [data-tctid="page_summary"],
.st-widget-root [data-tctid="page_checkout"],
.st-widget-root [data-tctid="page_results"] {
  max-width: 100%;
  overflow-x: hidden;
}
.st-widget-root [data-tctid="price_summary"] {
  width: 100%;
  max-width: 100%;
}
.st-widget-root [data-tctid*="recommend" i],
.st-widget-root [id*="recommend" i],
.st-widget-root [class*="recommend" i] {
  display: none !important;
}
.st-widget-root [data-st-hidden-recommendation="true"] {
  display: none !important;
}
.st-widget-root [${FINANCE_ACTION_GROUP_ATTR}="true"] {
  width: 100%;
  max-width: 100%;
}
@media (max-width: 640px) {
  .st-widget-root [${FINANCE_ACTION_GROUP_ATTR}="true"] {
    display: grid !important;
    grid-template-columns: minmax(0, 1fr) !important;
    gap: 0.5rem !important;
  }
  .st-widget-root [${FINANCE_ACTION_GROUP_ATTR}="true"] > * {
    width: 100% !important;
  }
  .st-widget-root input,
  .st-widget-root select,
  .st-widget-root button,
  .st-widget-root textarea {
    max-width: 100%;
  }
}`;
  document.head.appendChild(style);
}

function hideRecommendedUi(container: HTMLElement) {
  const candidates = container.querySelectorAll<HTMLElement>(
    '[data-tctid*="recommend" i], [id*="recommend" i], [class*="recommend" i]',
  );
  candidates.forEach((element) => {
    element.setAttribute("data-st-hidden-recommendation", "true");
  });

  const stickyCandidates = container.querySelectorAll<HTMLElement>("div, section, aside");
  stickyCandidates.forEach((element) => {
    if (element.getAttribute("data-st-hidden-recommendation") === "true") return;
    const classOrId = `${element.className || ""} ${element.id || ""}`.toLowerCase();
    if (!classOrId.includes("sticky")) return;
    const content = normalizeText(element.textContent).toLowerCase();
    if (!/recommend|recommand/i.test(content)) return;
    element.setAttribute("data-st-hidden-recommendation", "true");
  });
}

function removeFinanceOffer(host: HTMLElement, slot: string) {
  host.querySelector(`[${FINANCE_SLOT_ATTR}="${slot}"]`)?.remove();
}

function upsertFinanceOffer(
  host: HTMLElement,
  slot: string,
  cashTotal: number,
  tireQuantity: number,
  compact: boolean,
) {
  if (!(cashTotal > 0)) {
    removeFinanceOffer(host, slot);
    return;
  }

  const quote = calculatePaymentQuote(cashTotal, tireQuantity);
  const signature = [
    cashTotal.toFixed(2),
    String(tireQuantity),
    compact ? "compact" : "full",
  ].join("|");
  ensureFinanceStyles();

  let block = host.querySelector<HTMLElement>(`[${FINANCE_SLOT_ATTR}="${slot}"]`);
  if (!block) {
    block = document.createElement("div");
    block.setAttribute(FINANCE_SLOT_ATTR, slot);
    block.className = "st-finance-offer";
    block.style.marginTop = compact ? "0.65em" : "0.8em";
    block.style.padding = compact ? "0.6em 0.7em" : "0.78em 0.9em";
    block.style.fontSize = compact ? "0.92rem" : "1.02rem";
    block.style.lineHeight = "1.35";
    host.appendChild(block);
  }

  if (block.dataset.stFinanceSignature === signature) return;

  block.dataset.stFinanceSignature = signature;
  block.innerHTML = [
    `<div class="st-finance-offer__title">Finance Option</div>`,
    `<div class="st-finance-offer__text">As low as <span class="st-finance-offer__amount">${formatCurrency(quote.weeklyAmount)}</span> weekly or <span class="st-finance-offer__amount">${formatCurrency(quote.biWeeklyAmount)}</span> bi-weekly</div>`,
  ].join("");
}

function renderFinanceOffers(container: HTMLElement) {
  if (!SHOW_FINANCE_RECOMMENDATIONS) {
    container.querySelectorAll<HTMLElement>(`[${FINANCE_SLOT_ATTR}]`).forEach((node) => node.remove());
    return;
  }

  const resultCards = container.querySelectorAll<HTMLElement>('[data-tctid="result"]');
  resultCards.forEach((card) => {
    const perTire = parseCurrencyAmount(
      card.querySelector<HTMLElement>('[data-tctid="product_price"]')?.textContent,
    );
    const qty = readQty(card);
    const host =
      card.querySelector<HTMLElement>(".s1vkwrzf") ??
      card.querySelector<HTMLElement>('[data-tctid="select"]')?.parentElement ??
      card;

    if (!perTire || !host) {
      if (host) removeFinanceOffer(host, "result");
      return;
    }
    upsertFinanceOffer(host, "result", perTire * qty, qty, true);
  });

  const summaryPage = container.querySelector<HTMLElement>('[data-tctid="page_summary"]');
  if (summaryPage) {
    const qty = readQty(summaryPage);
    const perTire = parseCurrencyAmount(
      summaryPage.querySelector<HTMLElement>('[data-tctid="product_price"]')?.textContent,
    );
    const tireTotal = getSummaryCellAmount(
      summaryPage.querySelector('tr[data-tctid="tires_price"]'),
    );
    const subTotal = getSummaryCellAmount(
      summaryPage.querySelector('tr[data-tctid="sub_total"]'),
    );
    const cashTotal = tireTotal ?? (perTire ? perTire * qty : null) ?? subTotal;
    const host =
      summaryPage.querySelector<HTMLElement>('[data-tctid="price_summary"]') ??
      summaryPage.querySelector<HTMLElement>('[data-tctid="tire_set"]') ??
      summaryPage;

    if (cashTotal) {
      upsertFinanceOffer(host, "summary", cashTotal, qty, false);
    } else {
      removeFinanceOffer(host, "summary");
    }
  }

  const checkoutPage = container.querySelector<HTMLElement>('[data-tctid="page_checkout"]');
  if (checkoutPage) {
    const totals = readCheckoutTotals(checkoutPage);
    const host =
      checkoutPage.querySelector<HTMLElement>('[data-tctid="price_summary"]') ??
      checkoutPage;
    const shippingReady = checkoutPage.getAttribute(SHIPPING_ESTIMATE_READY_ATTR) === "true";

    if (shippingReady && totals.cashTotal) {
      upsertFinanceOffer(host, "checkout", totals.cashTotal, totals.inferredQty, false);
    } else {
      removeFinanceOffer(host, "checkout");
    }
  }
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeIdentifier(value: string | null | undefined): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function normalizeCountryValue(value: string): string {
  const raw = normalizeText(value);
  if (!raw) return "";

  const key = normalizeIdentifier(raw);
  if (key === "ca" || key === "can" || key === "canada") return "CA";
  if (key === "us" || key === "usa" || key === "unitedstates" || key === "unitedstatesofamerica") return "US";

  const upper = raw.toUpperCase();
  if (/^[A-Z]{2,3}$/.test(upper)) return upper;
  return raw;
}

function isLikelyOrderReference(value: string): boolean {
  const raw = normalizeText(value);
  if (!raw) return false;
  const normalized = normalizeIdentifier(raw);
  if (normalized.length < 3) return false;
  return /\d/.test(normalized);
}

function appendFieldValue(
  target: Record<string, string | string[]>,
  key: string,
  value: string,
) {
  const existing = target[key];
  if (existing === undefined) {
    target[key] = value;
    return;
  }

  if (Array.isArray(existing)) {
    target[key] = [...existing, value];
    return;
  }

  target[key] = [existing, value];
}

function appendFieldValueIfMissing(
  target: Record<string, string | string[]>,
  key: string,
  value: string,
) {
  if (!key || !value) return;
  const existing = target[key];
  if (existing === undefined) {
    target[key] = value;
    return;
  }

  if (Array.isArray(existing)) {
    if (existing.includes(value)) return;
    target[key] = [...existing, value];
    return;
  }

  if (existing === value) return;
  target[key] = [existing, value];
}

function readControlLabel(form: HTMLFormElement, control: Element): string {
  if ("labels" in control && control.labels && control.labels.length) {
    const labelText = normalizeText(control.labels[0]?.textContent);
    if (labelText) return labelText;
  }

  const controlId = "id" in control ? normalizeText((control as HTMLInputElement).id) : "";
  if (controlId) {
    const linkedLabel =
      Array.from(form.querySelectorAll<HTMLLabelElement>("label")).find(
        (label) => normalizeText(label.htmlFor) === controlId,
      ) ?? null;
    const linkedText = normalizeText(linkedLabel?.textContent);
    if (linkedText) return linkedText;
  }

  const fieldContainer =
    control.closest("label") ??
    control.closest('[data-tctid*="field" i]') ??
    control.closest('[data-tctid*="contact" i]') ??
    control.closest('[class*="field" i]') ??
    control.closest('[class*="input" i]') ??
    control.parentElement;
  if (!fieldContainer) return "";

  const containerLabel = normalizeText(
    fieldContainer.querySelector("label, [data-tctid*='label' i], .label")?.textContent,
  );
  if (containerLabel) return containerLabel;

  const siblingLabel = normalizeText(fieldContainer.previousElementSibling?.textContent);
  return siblingLabel;
}

function canonicalFieldName(rawKey: string): string {
  const normalized = normalizeIdentifier(rawKey);
  if (!normalized) return "";

  if (normalized.includes("phonenumber") || normalized === "phone" || normalized === "telephone" || normalized === "tel" || normalized.includes("mobile")) {
    return "phone";
  }
  if (normalized.includes("email") || normalized === "courriel") {
    return "email";
  }
  if (normalized === "firstname" || normalized === "prenom" || (normalized.includes("first") && normalized.includes("name"))) {
    return "first name";
  }
  if (normalized === "lastname" || normalized === "nom" || (normalized.includes("last") && normalized.includes("name"))) {
    return "last name";
  }
  if (normalized.includes("qty") || normalized.includes("quantity") || normalized.includes("quantite") || normalized === "qte") {
    return "quantity";
  }
  if (normalized.includes("postal") || normalized.includes("zipcode") || normalized.includes("zip") || normalized.includes("postcode")) {
    return "postal code";
  }
  if (normalized.includes("country") || normalized === "pays") {
    return "country";
  }
  if (normalized.includes("province") || normalized === "state" || normalized.includes("region")) {
    return "state";
  }
  if (normalized === "city" || normalized.includes("city") || normalized.includes("town") || normalized.includes("ville")) {
    return "city";
  }
  if (
    normalized.includes("addressline2") ||
    normalized.includes("shippingaddress2") ||
    normalized.includes("line2") ||
    normalized.includes("suite") ||
    normalized.includes("apartment") ||
    normalized.includes("unit")
  ) {
    return "address line 2";
  }
  if (
    normalized.includes("addressline1") ||
    normalized.includes("shippingaddress1") ||
    normalized.includes("line1") ||
    normalized.includes("street") ||
    normalized.includes("address") ||
    normalized.includes("adresse")
  ) {
    return "address line 1";
  }
  return "";
}

function captureFormFields(form: HTMLFormElement): Record<string, string | string[]> {
  const fields: Record<string, string | string[]> = {};
  const controls = Array.from(form.elements).filter(
    (el): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement,
  );

  controls.forEach((control, index) => {
    const labelText = readControlLabel(form, control);
    const key =
      normalizeText(control.name) ||
      normalizeText(control.id) ||
      normalizeText(control.getAttribute("data-tctid")) ||
      labelText ||
      normalizeText(control.getAttribute("aria-label")) ||
      normalizeText(control.getAttribute("placeholder")) ||
      `field_${index + 1}`;
    const canonicalKey = canonicalFieldName(`${key} ${labelText}`);

    if (control instanceof HTMLInputElement) {
      if ((control.type === "checkbox" || control.type === "radio") && !control.checked) {
        return;
      }
      const value = normalizeText(control.value);
      if (!value) return;
      appendFieldValue(fields, key, value);
      if (canonicalKey && canonicalKey !== key) {
        appendFieldValueIfMissing(fields, canonicalKey, value);
      }
      return;
    }

    if (control instanceof HTMLSelectElement && control.multiple) {
      const selected = Array.from(control.selectedOptions)
        .map((option) => normalizeText(option.value || option.textContent))
        .filter(Boolean);
      if (!selected.length) return;
      selected.forEach((value) => {
        appendFieldValue(fields, key, value);
        if (canonicalKey && canonicalKey !== key) {
          appendFieldValueIfMissing(fields, canonicalKey, value);
        }
      });
      return;
    }

    const value = normalizeText(control.value);
    if (!value) return;
    appendFieldValue(fields, key, value);
    if (canonicalKey && canonicalKey !== key) {
      appendFieldValueIfMissing(fields, canonicalKey, value);
    }
  });

  return fields;
}

function readMappedField(
  fields: Record<string, string | string[]>,
  candidates: string[],
): string {
  const normalized = new Map<string, string>();
  Object.entries(fields).forEach(([key, value]) => {
    const normalizedKey = normalizeIdentifier(key);
    const text = Array.isArray(value) ? String(value[0] || "") : String(value || "");
    normalized.set(normalizedKey, normalizeText(text));
  });

  for (const candidate of candidates) {
    const lookup = normalizeIdentifier(candidate);
    const direct = normalized.get(lookup);
    if (direct) return direct;
  }
  return "";
}

function isEmailLike(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeText(value));
}

function isPhoneLike(value: string): boolean {
  const digits = normalizeText(value).replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

function readFirstFieldValueMatching(
  fields: Record<string, string | string[]>,
  matcher: (value: string) => boolean,
): string {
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

function extractLeadContact(fields: Record<string, string | string[]>) {
  const mappedEmail = readMappedField(fields, ["email", "emailaddress", "courriel"]);
  const email = isEmailLike(mappedEmail)
    ? mappedEmail
    : readFirstFieldValueMatching(fields, (value) => isEmailLike(value));

  const mappedPhone = readMappedField(fields, ["phone", "phonenumber", "telephone", "tel", "mobile"]);
  const phone = isPhoneLike(mappedPhone)
    ? mappedPhone
    : readFirstFieldValueMatching(fields, (value) => isPhoneLike(value));
  return {
    email,
    phone,
  };
}

function extractCheckoutShippingDetails(
  formFields: Record<string, string | string[]>,
  checkoutPage: HTMLElement,
): CheckoutShippingDetails {
  const checkoutContactFields = captureCheckoutContactFields(checkoutPage);
  Object.entries(checkoutContactFields).forEach(([key, value]) => {
    appendFieldValueIfMissing(formFields, key, value);
  });

  const contact = extractLeadContact(formFields);
  const firstName = readMappedField(formFields, ["first name", "firstname", "prenom"]);
  const lastName = readMappedField(formFields, ["last name", "lastname", "nom"]);
  const fullName = readMappedField(formFields, ["shippingname", "fullname", "name"]) || `${firstName} ${lastName}`.trim();

  const line1 = readMappedField(formFields, [
    "shippingaddressline1",
    "shippingaddress1",
    "addressline1",
    "streetaddress",
    "address",
    "addressline",
    "shippingaddress",
  ]);
  const line2 = readMappedField(formFields, [
    "shippingaddressline2",
    "shippingaddress2",
    "addressline2",
    "apartment",
    "suite",
    "unit",
  ]);
  const city = readMappedField(formFields, ["shippingcity", "city", "town", "ville"]);
  const state = readMappedField(formFields, ["shippingstate", "shippingprovince", "state", "province", "region"]);
  const postalCode = readMappedField(formFields, ["shippingpostalcode", "postalcode", "zipcode", "zip", "postcode"]);
  const country = readMappedField(formFields, ["shippingcountry", "country", "countrycode", "pays"]);

  return {
    fullName: normalizeText(fullName),
    email: normalizeText(contact.email),
    phone: normalizeText(contact.phone),
    line1: normalizeText(line1),
    line2: normalizeText(line2),
    city: normalizeText(city),
    state: normalizeText(state),
    postalCode: normalizeText(postalCode),
    country: normalizeCountryValue(country),
  };
}

export function mergeCheckoutShippingDetails(
  primary: CheckoutShippingDetails | null | undefined,
  fallback: CheckoutShippingDetails | null | undefined,
): CheckoutShippingDetails {
  return {
    fullName: normalizeText(primary?.fullName) || normalizeText(fallback?.fullName),
    email: normalizeText(primary?.email) || normalizeText(fallback?.email),
    phone: normalizeText(primary?.phone) || normalizeText(fallback?.phone),
    line1: normalizeText(primary?.line1) || normalizeText(fallback?.line1),
    line2: normalizeText(primary?.line2) || normalizeText(fallback?.line2),
    city: normalizeText(primary?.city) || normalizeText(fallback?.city),
    state: normalizeText(primary?.state) || normalizeText(fallback?.state),
    postalCode: normalizeText(primary?.postalCode) || normalizeText(fallback?.postalCode),
    country: normalizeCountryValue(primary?.country || fallback?.country || ""),
  };
}

export function persistCheckoutShippingDetails(shipping: CheckoutShippingDetails) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(CHECKOUT_SHIPPING_CACHE_KEY, JSON.stringify(shipping));
  } catch {
    // Ignore browser storage failures.
  }
}

export function readPersistedCheckoutShippingDetails(): CheckoutShippingDetails | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.sessionStorage.getItem(CHECKOUT_SHIPPING_CACHE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<CheckoutShippingDetails> | null;
    if (!parsed || typeof parsed !== "object") return null;

    const shipping = mergeCheckoutShippingDetails(
      {
        fullName: String(parsed.fullName || ""),
        email: String(parsed.email || ""),
        phone: String(parsed.phone || ""),
        line1: String(parsed.line1 || ""),
        line2: String(parsed.line2 || ""),
        city: String(parsed.city || ""),
        state: String(parsed.state || ""),
        postalCode: String(parsed.postalCode || ""),
        country: String(parsed.country || ""),
      },
      null,
    );

    if (
      !shipping.fullName &&
      !shipping.email &&
      !shipping.phone &&
      !shipping.line1 &&
      !shipping.line2 &&
      !shipping.city &&
      !shipping.state &&
      !shipping.postalCode &&
      !shipping.country
    ) {
      return null;
    }

    return shipping;
  } catch {
    return null;
  }
}

function appendShippingFields(
  fields: Record<string, string | string[]>,
  shipping: CheckoutShippingDetails,
) {
  appendFieldValueIfMissing(fields, "shipping_name", shipping.fullName);
  appendFieldValueIfMissing(fields, "shipping_phone", shipping.phone);
  appendFieldValueIfMissing(fields, "shipping_email", shipping.email);
  appendFieldValueIfMissing(fields, "shipping_address_line1", shipping.line1);
  appendFieldValueIfMissing(fields, "shipping_address_line2", shipping.line2);
  appendFieldValueIfMissing(fields, "shipping_city", shipping.city);
  appendFieldValueIfMissing(fields, "shipping_state", shipping.state);
  appendFieldValueIfMissing(fields, "shipping_postal_code", shipping.postalCode);
  appendFieldValueIfMissing(fields, "shipping_country", shipping.country);

  appendFieldValueIfMissing(fields, "address", shipping.line1);
  appendFieldValueIfMissing(fields, "city", shipping.city);
  appendFieldValueIfMissing(fields, "state", shipping.state);
  appendFieldValueIfMissing(fields, "postal code", shipping.postalCode);
  appendFieldValueIfMissing(fields, "country", shipping.country);
}

function missingRequiredShippingFields(shipping: CheckoutShippingDetails): string[] {
  const missing: string[] = [];
  if (!shipping.fullName) missing.push("full name");
  if (!shipping.email) missing.push("email");
  if (!shipping.phone) missing.push("phone");
  if (!shipping.line1) missing.push("address line 1");
  if (!shipping.city) missing.push("city");
  if (!shipping.state) missing.push("province/state");
  if (!shipping.postalCode) missing.push("postal code");
  if (!shipping.country) missing.push("country");
  return missing;
}

function missingRequiredShippingInputNames(shipping: CheckoutShippingDetails): string[] {
  const missing: string[] = [];
  if (!shipping.line1) missing.push("shipping_address_line1");
  if (!shipping.city) missing.push("shipping_city");
  if (!shipping.state) missing.push("shipping_state");
  if (!shipping.postalCode) missing.push("shipping_postal_code");
  if (!shipping.country) missing.push("shipping_country");
  return missing;
}

function findControlByPatterns(
  form: HTMLFormElement,
  patterns: string[],
): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null {
  const normalizedPatterns = patterns.map((pattern) => normalizeIdentifier(pattern)).filter(Boolean);
  if (!normalizedPatterns.length) return null;

  const controls = Array.from(form.elements).filter(
    (el): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement =>
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement,
  );

  for (const control of controls) {
    if (control.disabled || control.type === "hidden") continue;
    const labelText = readControlLabel(form, control);
    const haystack = normalizeIdentifier(
      [
        control.name,
        control.id,
        control.getAttribute("aria-label"),
        control.getAttribute("placeholder"),
        labelText,
      ]
        .map((value) => normalizeText(value))
        .join(" "),
    );
    if (!haystack) continue;
    if (normalizedPatterns.some((pattern) => haystack.includes(pattern))) {
      return control;
    }
  }

  return null;
}

function ensureShippingFieldStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById(SHIPPING_FIELDS_STYLE_ID)) return;

  const style = document.createElement("style");
  style.id = SHIPPING_FIELDS_STYLE_ID;
  style.textContent = `
.st-shipping-fields {
  margin: 0 0 1rem;
  border: 1px solid #d8dde7;
  border-radius: 12px;
  background: #f8fafc;
  padding: 0.9rem;
}
.st-shipping-fields__title {
  margin: 0 0 0.35rem;
  font-size: 0.96rem;
  font-weight: 700;
  color: #1f2937;
}
.st-shipping-fields__note {
  margin: 0 0 0.75rem;
  font-size: 0.8rem;
  color: #4b5563;
}
.st-shipping-fields__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.65rem;
}
.st-shipping-field {
  display: flex;
  flex-direction: column;
  gap: 0.28rem;
}
.st-shipping-field--full {
  grid-column: span 2;
}
.st-shipping-field__label {
  font-size: 0.78rem;
  font-weight: 600;
  color: #374151;
}
.st-shipping-field__input {
  border: 1px solid #c8ced9;
  border-radius: 8px;
  padding: 0.56rem 0.65rem;
  font-size: 0.9rem;
  color: #111827;
  background: #fff;
}
.st-shipping-field__input:focus {
  outline: none;
  border-color: #2563eb;
  box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.12);
}
@media (max-width: 640px) {
  .st-shipping-fields__grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .st-shipping-field--full {
    grid-column: auto;
  }
}`;
  document.head.appendChild(style);
}

type ShippingInputConfig = {
  idPrefix: string;
  name: string;
  label: string;
  value: string;
  required?: boolean;
  placeholder?: string;
  autoComplete?: string;
  fullWidth?: boolean;
};

function createShippingTextField(config: ShippingInputConfig): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.className = config.fullWidth ? "st-shipping-field st-shipping-field--full" : "st-shipping-field";

  const label = document.createElement("label");
  label.className = "st-shipping-field__label";
  const inputId = `${config.idPrefix}-${normalizeIdentifier(config.name)}`;
  label.setAttribute("for", inputId);
  label.textContent = config.required ? `${config.label} *` : config.label;

  const input = document.createElement("input");
  input.className = "st-shipping-field__input";
  input.type = "text";
  input.name = config.name;
  input.id = inputId;
  input.value = config.value;
  input.required = Boolean(config.required);
  if (config.placeholder) input.placeholder = config.placeholder;
  if (config.autoComplete) input.autocomplete = config.autoComplete;

  wrapper.appendChild(label);
  wrapper.appendChild(input);
  return wrapper;
}

function ensureCheckoutShippingFields(
  form: HTMLFormElement,
  checkoutPage: HTMLElement,
  submitter: HTMLButtonElement | HTMLInputElement,
) {
  const existingSection = form.querySelector<HTMLElement>(`[${SHIPPING_FIELDS_SECTION_ATTR}="true"]`);
  const mountSection = (section: HTMLElement) => {
    const actionGroup = submitter.closest(`[${FINANCE_ACTION_GROUP_ATTR}="true"]`);
    if (actionGroup?.parentElement) {
      actionGroup.parentElement.insertBefore(section, actionGroup);
      return;
    }

    if (submitter.parentElement) {
      submitter.parentElement.insertBefore(section, submitter);
      return;
    }

    form.appendChild(section);
  };

  if (existingSection) {
    if (!checkoutPage.contains(existingSection)) {
      mountSection(existingSection);
    }
    return;
  }

  ensureShippingFieldStyles();
  const existingFields = captureFormFields(form);
  const existingShipping = extractCheckoutShippingDetails(existingFields, checkoutPage);
  const idPrefix = `st-shipping-${Math.random().toString(36).slice(2, 8)}`;

  const section = document.createElement("section");
  section.setAttribute(SHIPPING_FIELDS_SECTION_ATTR, "true");
  section.className = "st-shipping-fields";

  const title = document.createElement("h3");
  title.className = "st-shipping-fields__title";
  title.textContent = SHIPPING_ADDRESS_TITLE;
  section.appendChild(title);

  const note = document.createElement("p");
  note.className = "st-shipping-fields__note";
  note.textContent = SHIPPING_ADDRESS_NOTE;
  section.appendChild(note);

  const grid = document.createElement("div");
  grid.className = "st-shipping-fields__grid";
  section.appendChild(grid);

  const address1Field = createShippingTextField({
    idPrefix,
    name: "shipping_address_line1",
    label: SHIPPING_LABEL_LINE1,
    value: existingShipping.line1,
    required: true,
    autoComplete: "address-line1",
    fullWidth: true,
  });
  grid.appendChild(address1Field);

  const line2Field = createShippingTextField({
    idPrefix,
    name: "shipping_address_line2",
    label: SHIPPING_LABEL_LINE2,
    value: existingShipping.line2,
    autoComplete: "address-line2",
    fullWidth: true,
  });
  grid.appendChild(line2Field);

  const cityField = createShippingTextField({
    idPrefix,
    name: "shipping_city",
    label: SHIPPING_LABEL_CITY,
    value: existingShipping.city,
    required: true,
    autoComplete: "address-level2",
  });
  grid.appendChild(cityField);

  const stateField = createShippingTextField({
    idPrefix,
    name: "shipping_state",
    label: SHIPPING_LABEL_STATE,
    value: existingShipping.state,
    required: true,
    autoComplete: "address-level1",
  });
  grid.appendChild(stateField);

  const postalField = createShippingTextField({
    idPrefix,
    name: "shipping_postal_code",
    label: SHIPPING_LABEL_POSTAL,
    value: existingShipping.postalCode,
    required: true,
    autoComplete: "postal-code",
  });
  grid.appendChild(postalField);

  const countryField = createShippingTextField({
    idPrefix,
    name: "shipping_country",
    label: SHIPPING_LABEL_COUNTRY,
    value: existingShipping.country || "CA",
    required: true,
    placeholder: SHIPPING_COUNTRY_PLACEHOLDER,
    autoComplete: "country",
  });
  const countryInput = countryField.querySelector<HTMLInputElement>("input");
  if (countryInput) {
    countryInput.addEventListener("blur", () => {
      countryInput.value = normalizeCountryValue(countryInput.value);
    });
  }
  grid.appendChild(countryField);

  mountSection(section);
}

function validateShippingBeforeCheckout(form: HTMLFormElement, checkoutPage: HTMLElement): boolean {
  const formFields = captureFormFields(form);
  const shipping = extractCheckoutShippingDetails(formFields, checkoutPage);
  const missing = missingRequiredShippingFields(shipping);
  if (!missing.length) return true;
  const missingInputNames = missingRequiredShippingInputNames(shipping);

  const section = form.querySelector<HTMLElement>(`[${SHIPPING_FIELDS_SECTION_ATTR}="true"]`);
  if (section) {
    section.scrollIntoView({ behavior: "smooth", block: "center" });
    for (const fieldName of missingInputNames) {
      const input = section.querySelector<HTMLInputElement>(`input[name="${fieldName}"]`);
      if (input && !normalizeText(input.value)) {
        input.focus();
        break;
      }
    }
  }

  if (missing.includes("full name")) {
    const fullNameControl = findControlByPatterns(form, ["full name", "first name", "last name", "shipping name", "fullname"]);
    fullNameControl?.focus();
  } else if (missing.includes("email")) {
    const emailControl = findControlByPatterns(form, ["email address", "email", "courriel"]);
    emailControl?.focus();
  } else if (missing.includes("phone")) {
    const phoneControl = findControlByPatterns(form, ["phone number", "phone", "telephone", "mobile", "tel"]);
    phoneControl?.focus();
  }

  window.alert(`${SHIPPING_INFO_REQUIRED_ALERT_PREFIX} ${missing.join(", ")}.`);
  return false;
}

function extractEmailFromText(value: string): string {
  const match = value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return normalizeText(match?.[0]);
}

function extractPhoneFromText(value: string): string {
  const matches = value.match(/(?:\+?\d[\d\s().-]{8,}\d)/g) ?? [];
  for (const candidate of matches) {
    const text = normalizeText(candidate);
    const digits = text.replace(/\D/g, "");
    if (digits.length >= 10 && digits.length <= 15) {
      return text;
    }
  }
  return "";
}

function captureCheckoutContactFields(checkoutPage: HTMLElement): Record<string, string> {
  const captured: Record<string, string> = {};
  const summaryText = normalizeText(checkoutPage.textContent);
  if (!summaryText) return captured;

  const mailTo = checkoutPage.querySelector<HTMLAnchorElement>('a[href^="mailto:"]');
  const telTo = checkoutPage.querySelector<HTMLAnchorElement>('a[href^="tel:"]');
  const mailToValue = normalizeText(mailTo?.getAttribute("href")?.replace(/^mailto:/i, ""));
  const telToValue = normalizeText(telTo?.getAttribute("href")?.replace(/^tel:/i, ""));
  if (isEmailLike(mailToValue)) {
    captured.email = mailToValue;
  }
  if (isPhoneLike(telToValue)) {
    captured.phone = telToValue;
  }

  const lines = checkoutPage.innerText
    .split(/\r?\n+/)
    .map((line) => normalizeText(line))
    .filter(Boolean);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const canonical = canonicalFieldName(line);
    if (!canonical) continue;

    if (canonical === "email" && !captured.email) {
      const inlineEmail = extractEmailFromText(line);
      const nextEmail = extractEmailFromText(lines[index + 1] || "");
      const value = inlineEmail || nextEmail;
      if (isEmailLike(value)) captured.email = value;
      continue;
    }

    if (canonical === "phone" && !captured.phone) {
      const inlinePhone = extractPhoneFromText(line);
      const nextPhone = extractPhoneFromText(lines[index + 1] || "");
      const value = inlinePhone || nextPhone;
      if (isPhoneLike(value)) captured.phone = value;
      continue;
    }
  }

  if (!captured.email) {
    const emailFromSummary = extractEmailFromText(summaryText);
    if (isEmailLike(emailFromSummary)) captured.email = emailFromSummary;
  }
  if (!captured.phone) {
    const phoneFromSummary = extractPhoneFromText(summaryText);
    if (isPhoneLike(phoneFromSummary)) captured.phone = phoneFromSummary;
  }

  return captured;
}

function captureSummary(checkoutPage: HTMLElement): Record<string, string> {
  const summary: Record<string, string> = {};
  const rows = checkoutPage.querySelectorAll('[data-tctid="price_summary"] tr');

  rows.forEach((row, index) => {
    const cells = row.querySelectorAll("td");
    if (!cells.length) return;

    const label = normalizeText(cells[0]?.textContent) || `line_${index + 1}`;
    const value = normalizeText(cells[cells.length - 1]?.textContent);
    if (!value) return;
    summary[label] = value;
  });

  return summary;
}

function captureProductDetails(checkoutPage: HTMLElement): Record<string, string> {
  const targets: Array<[string, string]> = [
    ["product", '[data-tctid="product_name"]'],
    ["brand", '[data-tctid="product_brand"]'],
    ["category", '[data-tctid="category"]'],
    ["size", '[data-tctid="size"]'],
    ["notes", '[data-tctid="note"]'],
  ];

  const details: Record<string, string> = {};
  targets.forEach(([key, selector]) => {
    const value = normalizeText(checkoutPage.querySelector<HTMLElement>(selector)?.textContent);
    if (value) details[key] = value;
  });

  const widgetDetails: Record<string, string> = {};
  checkoutPage.querySelectorAll<HTMLElement>("[data-tctid]").forEach((el) => {
    const key = normalizeText(el.getAttribute("data-tctid"));
    const value = normalizeText(el.textContent);
    if (!key || !value || widgetDetails[key]) return;
    widgetDetails[key] = value;
  });
  if (Object.keys(widgetDetails).length) {
    details.widgetDetails = JSON.stringify(widgetDetails);
  }

  return details;
}

function extractCheckoutOrderReference(
  checkoutPage: HTMLElement,
  fields: Record<string, string | string[]>,
): string {
  const fromFields = readMappedField(fields, [
    "widget_order_id",
    "order_id",
    "orderid",
    "order_number",
    "ordernumber",
    "cart_id",
    "cartid",
    "tireconnect_order_id",
    "reference",
    "client_reference_id",
  ]);
  if (isLikelyOrderReference(fromFields)) return normalizeText(fromFields);

  const summaryText = normalizeText(checkoutPage.innerText || checkoutPage.textContent);
  if (!summaryText) return "";
  const patterns = [
    /\border\s*#\s*([a-z0-9-]{3,})\b/i,
    /\bcommande\s*#\s*([a-z0-9-]{3,})\b/i,
  ];
  for (const pattern of patterns) {
    const match = summaryText.match(pattern);
    const candidate = normalizeText(match?.[1]);
    if (isLikelyOrderReference(candidate)) {
      return candidate;
    }
  }
  return "";
}

function captureFinanceLead(
  form: HTMLFormElement,
  checkoutPage: HTMLElement,
  financeRedirectPath: string,
): FinanceLeadPayload {
  const formFields = captureFormFields(form);
  const shipping = extractCheckoutShippingDetails(formFields, checkoutPage);
  appendShippingFields(formFields, shipping);
  const orderReference = extractCheckoutOrderReference(checkoutPage, formFields);
  if (orderReference) {
    appendFieldValueIfMissing(formFields, "widget_order_id", orderReference);
    appendFieldValueIfMissing(formFields, "order_id", orderReference);
    appendFieldValueIfMissing(formFields, "tireconnect_order_id", orderReference);
  }
  const qtyFromFields = readQtyFromFields(formFields);
  const totals = readCheckoutTotals(checkoutPage, qtyFromFields);
  const quote = totals.cashTotal ? calculatePaymentQuote(totals.cashTotal, totals.inferredQty) : null;
  const fullUrl =
    typeof window !== "undefined"
      ? window.location.href
      : "";
  const product = captureProductDetails(checkoutPage);
  product.checkoutLink = fullUrl;
  product.tireQuantity = String(totals.inferredQty);
  if (orderReference) product.orderReference = orderReference;
  const summary = captureSummary(checkoutPage);
  summary.checkoutLink = fullUrl;
  summary.tireQuantity = String(totals.inferredQty);
  if (orderReference) summary.orderReference = orderReference;
  if (totals.recyclingFee !== null) {
    summary.tireRecyclingFee = String(totals.recyclingFee);
  }
  summary.qtyInference = JSON.stringify(totals.inference);

  return {
    capturedAt: new Date().toISOString(),
    path:
      typeof window !== "undefined"
        ? `${window.location.pathname}${window.location.search}`
        : "/",
    financeRedirectPath,
    formFields,
    summary,
    product,
    pricing: {
      cashTotal: totals.cashTotal,
      financedTotal: quote?.financedTotal ?? null,
      weekly: quote?.weeklyAmount ?? null,
      biWeekly: quote?.biWeeklyAmount ?? null,
    },
    checkout: {
      fullUrl,
      tireQuantity: totals.inferredQty,
      orderReference: orderReference || undefined,
      inference: totals.inference,
    },
  };
}

function persistFinanceLeadLocally(payload: FinanceLeadPayload) {
  if (typeof window === "undefined") return;

  try {
    const raw = window.localStorage.getItem(LOCAL_FINANCE_LEADS_KEY);
    const current = raw ? (JSON.parse(raw) as FinanceLeadPayload[]) : [];
    const next = Array.isArray(current) ? current : [];
    next.push(payload);
    window.localStorage.setItem(LOCAL_FINANCE_LEADS_KEY, JSON.stringify(next));
  } catch {
    // Ignore fallback storage errors.
  }
}

async function persistFinanceLead(
  payload: FinanceLeadPayload,
  token: string | null,
  intent: "finance" = "finance",
): Promise<{ applicationId: string | null; publicToken: string | null }> {

  try {
    const response = await apiRequest<FinanceCaptureResponse>(`/api/v1/finance/captures/?intent=${intent}`, {
      method: "POST",
      token,
      body: payload,
    });

    return {
      applicationId: response.id ?? null,
      publicToken: response.publicToken ?? null,
    };
  } catch {
    persistFinanceLeadLocally(payload);
    return {
      applicationId: null,
      publicToken: null,
    };
  }
}

async function persistOrderCapture(
  payload: FinanceLeadPayload,
  token: string | null,
): Promise<{ captureId: string | null }> {
  try {
    const response = await apiRequest<OrderCaptureResponse>("/api/v1/orders/captures/", {
      method: "POST",
      token,
      body: payload,
    });
    return { captureId: response.id ?? null };
  } catch {
    persistFinanceLeadLocally(payload);
    return { captureId: null };
  }
}

async function persistCheckoutCaptureBeforePayment(
  form: HTMLFormElement,
  checkoutPage: HTMLElement,
  financeRedirectPath: string,
  token: string | null,
) {
  const payload = captureFinanceLead(form, checkoutPage, financeRedirectPath);
  const savePromise = persistOrderCapture(payload, token);
  const timeoutPromise = new Promise<void>((resolve) => {
    window.setTimeout(() => resolve(), 1800);
  });
  await Promise.race([savePromise.then(() => undefined), timeoutPromise]);
}

function readButtonText(button: HTMLButtonElement | HTMLInputElement): string {
  return button instanceof HTMLInputElement ? button.value : (button.textContent ?? "");
}

function setButtonText(button: HTMLButtonElement | HTMLInputElement, value: string) {
  if (button instanceof HTMLInputElement) {
    button.value = value;
    return;
  }
  button.textContent = value;
}

function ensureSingleButtonLabel(button: HTMLButtonElement | HTMLInputElement) {
  if (!button.dataset.stOriginalLabel) {
    button.dataset.stOriginalLabel = readButtonText(button);
  }
}

function setSingleButtonDisabled(
  button: HTMLButtonElement | HTMLInputElement,
  disabled: boolean,
  label: string | null = null,
) {
  ensureSingleButtonLabel(button);
  button.disabled = disabled;
  if (label !== null) {
    setButtonText(button, label);
    return;
  }
  setButtonText(button, button.dataset.stOriginalLabel || ORDER_ACTION_LABEL);
}

function ensureCheckoutButtonLabels(
  payButton: HTMLButtonElement | HTMLInputElement,
  financeButton: HTMLButtonElement,
) {
  if (!payButton.dataset.stOriginalLabel) {
    payButton.dataset.stOriginalLabel = readButtonText(payButton);
  }
  if (!financeButton.dataset.stOriginalLabel) {
    financeButton.dataset.stOriginalLabel = readButtonText(financeButton);
  }
}

function setCheckoutButtonsDisabled(
  payButton: HTMLButtonElement | HTMLInputElement,
  financeButton: HTMLButtonElement,
  disabled: boolean,
  label: string | null = null,
) {
  ensureCheckoutButtonLabels(payButton, financeButton);
  payButton.disabled = disabled;
  financeButton.disabled = disabled;

  if (label !== null) {
    setButtonText(payButton, label);
    setButtonText(financeButton, label);
    return;
  }

  setButtonText(payButton, payButton.dataset.stOriginalLabel || PAY_IN_FULL_LABEL);
  setButtonText(financeButton, financeButton.dataset.stOriginalLabel || PAY_IN_INSTALLMENTS_LABEL);
}

function canRequestShippingEstimate(shipping: CheckoutShippingDetails): boolean {
  return Boolean(
    shipping.city &&
      shipping.state &&
      shipping.postalCode &&
      shipping.country,
  );
}

function setShippingRowLoading(root: HTMLElement, loading: boolean) {
  const shippingCell = findSummaryValueCellByLabel(root, SHIPPING_LABEL_REGEX);
  if (!(shippingCell instanceof HTMLElement)) return;

  if (loading) {
    if (!shippingCell.getAttribute(SHIPPING_VALUE_PREVIOUS_ATTR)) {
      const currentText = normalizeText(shippingCell.textContent);
      if (parseCurrencyAmount(currentText) !== null) {
        shippingCell.setAttribute(SHIPPING_VALUE_PREVIOUS_ATTR, currentText);
      }
    }
    shippingCell.setAttribute(SHIPPING_VALUE_LOADING_ATTR, "true");
    shippingCell.textContent = CHECKING_LABEL;
    return;
  }

  shippingCell.removeAttribute(SHIPPING_VALUE_LOADING_ATTR);
}

function restoreShippingRowValue(root: HTMLElement) {
  const shippingCell = findSummaryValueCellByLabel(root, SHIPPING_LABEL_REGEX);
  if (!(shippingCell instanceof HTMLElement)) return;
  const previous = normalizeText(shippingCell.getAttribute(SHIPPING_VALUE_PREVIOUS_ATTR));
  if (previous) {
    shippingCell.textContent = previous;
  }
  shippingCell.removeAttribute(SHIPPING_VALUE_LOADING_ATTR);
}

function setShippingRowPendingPrompt(root: HTMLElement, promptText = CHECKOUT_SHIPPING_PENDING_TEXT) {
  const shippingCell = findSummaryValueCellByLabel(root, SHIPPING_LABEL_REGEX);
  if (!(shippingCell instanceof HTMLElement)) return;

  if (!shippingCell.getAttribute(SHIPPING_VALUE_PREVIOUS_ATTR)) {
    const currentText = normalizeText(shippingCell.textContent);
    if (parseCurrencyAmount(currentText) !== null) {
      shippingCell.setAttribute(SHIPPING_VALUE_PREVIOUS_ATTR, currentText);
    }
  }

  shippingCell.removeAttribute(SHIPPING_VALUE_LOADING_ATTR);
  shippingCell.textContent = promptText;
}

function applyShippingEstimateToPage(
  page: HTMLElement,
  signature: string,
  shippingFee: number,
  cashTotal: number,
) {
  setSummaryAmountByLabel(page, SHIPPING_LABEL_REGEX, shippingFee);
  const shippingCell = findSummaryValueCellByLabel(page, SHIPPING_LABEL_REGEX);
  if (shippingCell instanceof HTMLElement) {
    shippingCell.setAttribute(SHIPPING_VALUE_PREVIOUS_ATTR, formatCurrency(shippingFee));
  }
  setSummaryAmountByLabel(page, PAYMENT_DUE_LABEL_REGEX, cashTotal);
  setSummaryAmountByLabel(page, TOTAL_PRICE_LABEL_REGEX, cashTotal);
  setSummaryAmountByLabel(page, TOTAL_LABEL_REGEX, cashTotal);
  page.setAttribute(SHIPPING_ESTIMATE_READY_ATTR, "true");
  page.setAttribute(SHIPPING_ESTIMATE_SIGNATURE_ATTR, signature);
  page.setAttribute(SHIPPING_ESTIMATE_FEE_ATTR, String(shippingFee));
  page.setAttribute(SHIPPING_ESTIMATE_TIMESTAMP_ATTR, String(Date.now()));
  page.removeAttribute(SHIPPING_ESTIMATE_IN_FLIGHT_ATTR);
  setShippingRowLoading(page, false);
}

function setGlobalShippingEstimateCache(
  container: HTMLElement,
  signature: string,
  shippingFee: number,
  cashTotal: number,
) {
  container.setAttribute(SHIPPING_ESTIMATE_GLOBAL_SIGNATURE_ATTR, signature);
  container.setAttribute(SHIPPING_ESTIMATE_GLOBAL_FEE_ATTR, String(shippingFee));
  container.setAttribute(SHIPPING_ESTIMATE_GLOBAL_TOTAL_ATTR, String(cashTotal));
  container.setAttribute(SHIPPING_ESTIMATE_GLOBAL_TIMESTAMP_ATTR, String(Date.now()));
}

function getGlobalShippingEstimateCache(
  container: HTMLElement,
  signature: string,
): { shippingFee: number; cashTotal: number } | null {
  const cachedSignature = normalizeText(container.getAttribute(SHIPPING_ESTIMATE_GLOBAL_SIGNATURE_ATTR));
  if (!cachedSignature || cachedSignature !== signature) return null;
  const shippingFee = Number.parseFloat(container.getAttribute(SHIPPING_ESTIMATE_GLOBAL_FEE_ATTR) || "");
  const cashTotal = Number.parseFloat(container.getAttribute(SHIPPING_ESTIMATE_GLOBAL_TOTAL_ATTR) || "");
  if (!Number.isFinite(shippingFee) || !Number.isFinite(cashTotal)) return null;
  return {
    shippingFee: Number(shippingFee.toFixed(2)),
    cashTotal: Number(cashTotal.toFixed(2)),
  };
}

function findSummaryPrimaryActionButton(summaryPage: HTMLElement): HTMLButtonElement | HTMLInputElement | null {
  const candidates = Array.from(
    summaryPage.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
      'button, input[type="submit"], input[type="button"]',
    ),
  ).filter((candidate) => isElementVisible(candidate as HTMLElement));

  const positivePattern = /\b(order|commande|continue|continuer|next|suivant|checkout|pay|payer)\b/i;
  const negativePattern = /\b(change|back|retour|previous|revise|edit|modifier|save\s*quote|sauvegarder)\b/i;
  for (const candidate of candidates) {
    const text = normalizeText([
      readButtonText(candidate),
      candidate.getAttribute("aria-label"),
      candidate.getAttribute("title"),
      candidate.getAttribute("data-tctid"),
      candidate.getAttribute("name"),
      candidate.getAttribute("id"),
    ].join(" "));
    if (!text) continue;
    if (negativePattern.test(text)) continue;
    if (positivePattern.test(text)) return candidate;
  }

  const fallback = candidates.find((candidate) => {
    const text = normalizeText(readButtonText(candidate));
    return !negativePattern.test(text);
  });
  return fallback ?? null;
}

function ensureSummaryShippingDisclaimer(summaryPage: HTMLElement, visible: boolean) {
  const summaryCard =
    summaryPage.querySelector<HTMLElement>('[data-tctid="price_summary"]')?.parentElement ??
    summaryPage;

  let note = summaryPage.querySelector<HTMLElement>(`[${SUMMARY_SHIPPING_NOTE_ATTR}="true"]`);
  if (!note) {
    note = document.createElement("p");
    note.setAttribute(SUMMARY_SHIPPING_NOTE_ATTR, "true");
    note.style.margin = "0.45rem 0 0";
    note.style.fontSize = "0.74rem";
    note.style.lineHeight = "1.35";
    note.style.color = "#6b7280";
    note.textContent = SUMMARY_GENERIC_SHIPPING_NOTE;
    summaryCard.appendChild(note);
  }

  note.style.display = visible ? "block" : "none";
}

function persistDetectedTireDetails(container: HTMLElement, tire: CheckoutTireDetails) {
  const size = normalizeText(tire.size);
  const description = normalizeText(tire.description);
  if (size) {
    container.setAttribute(TIRE_DETAILS_SIZE_ATTR, size);
  }
  if (description) {
    container.setAttribute(TIRE_DETAILS_DESC_ATTR, description);
  }
}

function applyCachedTireDetails(container: HTMLElement, tire: CheckoutTireDetails): CheckoutTireDetails {
  const size = normalizeText(tire.size) || normalizeText(container.getAttribute(TIRE_DETAILS_SIZE_ATTR));
  const description =
    normalizeText(tire.description) || normalizeText(container.getAttribute(TIRE_DETAILS_DESC_ATTR));
  return {
    size: size.slice(0, 64),
    description: description.slice(0, 255),
  };
}

function shippingEstimateSignature(
  shipping: CheckoutShippingDetails,
  totals: CheckoutTotals,
  tire: CheckoutTireDetails,
): string {
  return [
    normalizeText(shipping.line1),
    normalizeText(shipping.city),
    normalizeText(shipping.state),
    normalizeText(shipping.postalCode),
    normalizeText(shipping.country),
    normalizeText(tire.size),
    normalizeText(tire.description).slice(0, 160),
    totals.inferredQty,
    totals.subTotal ?? "",
    totals.taxTotal ?? "",
  ].join("|");
}

function extractCheckoutTireDetails(
  checkoutPage: HTMLElement,
  fields: Record<string, string | string[]>,
): CheckoutTireDetails {
  const product = captureProductDetails(checkoutPage);
  const rawFieldValues = Object.values(fields)
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .map((value) => normalizeText(value))
    .filter(Boolean)
    .join(" ");
  const pageText = normalizeText(checkoutPage.innerText || checkoutPage.textContent);
  const sizeCandidates = [
    normalizeText(product.size),
    normalizeText(readMappedField(fields, ["size", "tire_size", "tire size"])),
    normalizeText(product.notes),
    normalizeText(product.product),
    normalizeText(product.widgetDetails),
    rawFieldValues,
    pageText,
  ];

  let size = "";
  for (const candidate of sizeCandidates) {
    if (!candidate) continue;
    const match = candidate.match(TIRE_SIZE_REGEX);
    if (!match) continue;
    size = normalizeText(match[0]).replace(/\s+/g, "");
    break;
  }

  const descriptionParts = [
    normalizeText(product.brand),
    normalizeText(product.product),
    normalizeText(product.category),
    normalizeText(product.notes),
    normalizeText(readMappedField(fields, ["tire", "product", "description"])),
    normalizeText(readMappedField(fields, ["brand", "category", "model", "part", "sku"])),
  ].filter(Boolean);
  const description = descriptionParts.join(" | ").slice(0, 255);

  return {
    size: size.slice(0, 64),
    description,
  };
}

async function estimateCheckoutShipping(
  shipping: CheckoutShippingDetails,
  totals: CheckoutTotals,
  tire: CheckoutTireDetails,
  token: string | null,
): Promise<ShippingEstimateResponse | null> {
  const subTotal = totals.subTotal ?? totals.tireTotal ?? 0;
  const taxTotal = totals.taxTotal ?? 0;
  if (subTotal <= 0) return null;

  try {
    return await apiRequest<ShippingEstimateResponse>("/api/v1/shipping/estimate/", {
      method: "POST",
      token,
      body: {
        tireQuantity: totals.inferredQty,
        tireSize: tire.size,
        tireDescription: tire.description,
        subTotal,
        taxTotal,
        shippingCountry: shipping.country,
        shippingState: shipping.state,
        shippingPostalCode: shipping.postalCode,
        shippingCity: shipping.city,
      },
    });
  } catch {
    return null;
  }
}

async function ensureCheckoutShippingEstimate(
  container: HTMLElement,
  form: HTMLFormElement,
  checkoutPage: HTMLElement,
  payButton: HTMLButtonElement | HTMLInputElement,
  financeButton: HTMLButtonElement,
  token: string | null,
) {
  const fields = captureFormFields(form);
  const shipping = mergeCheckoutShippingDetails(
    extractCheckoutShippingDetails(fields, checkoutPage),
    readPersistedCheckoutShippingDetails(),
  );
  const detectedTire = extractCheckoutTireDetails(checkoutPage, fields);
  const tire = applyCachedTireDetails(container, detectedTire);
  persistDetectedTireDetails(container, tire);
  const qtyFromFields = readQtyFromFields(fields);
  const totals = readCheckoutTotals(checkoutPage, qtyFromFields);

  if (!canRequestShippingEstimate(shipping)) {
    checkoutPage.removeAttribute(SHIPPING_ESTIMATE_READY_ATTR);
    checkoutPage.removeAttribute(SHIPPING_ESTIMATE_IN_FLIGHT_ATTR);
    setShippingRowPendingPrompt(checkoutPage);
    setCheckoutButtonsDisabled(payButton, financeButton, true, "Complete Shipping Info");
    return;
  }

  persistCheckoutShippingDetails(shipping);

  const signature = shippingEstimateSignature(shipping, totals, tire);
  const cached = getGlobalShippingEstimateCache(container, signature);
  if (cached) {
    applyShippingEstimateToPage(checkoutPage, signature, cached.shippingFee, cached.cashTotal);
    setCheckoutButtonsDisabled(payButton, financeButton, false);
    return;
  }

  const existingSignature = checkoutPage.getAttribute(SHIPPING_ESTIMATE_SIGNATURE_ATTR) || "";
  const estimateReady = checkoutPage.getAttribute(SHIPPING_ESTIMATE_READY_ATTR) === "true";
  const estimateInFlight = checkoutPage.getAttribute(SHIPPING_ESTIMATE_IN_FLIGHT_ATTR) === "true";
  if (estimateReady && existingSignature === signature && !estimateInFlight) {
    setCheckoutButtonsDisabled(payButton, financeButton, false);
    return;
  }
  if (estimateInFlight && existingSignature === signature) {
    setCheckoutButtonsDisabled(payButton, financeButton, true, "Checking Shipping...");
    return;
  }

  checkoutPage.setAttribute(SHIPPING_ESTIMATE_IN_FLIGHT_ATTR, "true");
  checkoutPage.setAttribute(SHIPPING_ESTIMATE_SIGNATURE_ATTR, signature);
  setShippingRowLoading(checkoutPage, true);
  setCheckoutButtonsDisabled(payButton, financeButton, true, "Checking Shipping...");

  const estimate = await estimateCheckoutShipping(shipping, totals, tire, token);
  if (estimate && estimate.ok && typeof estimate.shippingFee === "number") {
    const shippingFee = Number(estimate.shippingFee.toFixed(2));
    const subtotal = totals.subTotal ?? totals.tireTotal ?? 0;
    const taxes = totals.taxTotal ?? 0;
    const cashTotal =
      typeof estimate.cashTotal === "number"
        ? Number(estimate.cashTotal.toFixed(2))
        : Number((subtotal + taxes + shippingFee).toFixed(2));

    applyShippingEstimateToPage(checkoutPage, signature, shippingFee, cashTotal);
    setGlobalShippingEstimateCache(container, signature, shippingFee, cashTotal);
    setCheckoutButtonsDisabled(payButton, financeButton, false);
    return;
  }

  checkoutPage.removeAttribute(SHIPPING_ESTIMATE_READY_ATTR);
  checkoutPage.removeAttribute(SHIPPING_ESTIMATE_IN_FLIGHT_ATTR);
  restoreShippingRowValue(checkoutPage);
  setCheckoutButtonsDisabled(payButton, financeButton, true, "Shipping Rate Unavailable");
}

async function ensureSummaryShippingEstimate(
  container: HTMLElement,
  summaryPage: HTMLElement,
  token: string | null,
) {
  const primaryAction = findSummaryPrimaryActionButton(summaryPage);
  if (!primaryAction) return;

  const form = primaryAction.form ?? primaryAction.closest("form");
  const fields = form instanceof HTMLFormElement ? captureFormFields(form) : {};
  const capturedShipping = extractCheckoutShippingDetails(fields, summaryPage);
  const shipping = mergeCheckoutShippingDetails(
    capturedShipping,
    readPersistedCheckoutShippingDetails(),
  );
  const hasRealShipping = canRequestShippingEstimate(shipping);
  const approximateShipping = !hasRealShipping;

  ensureSummaryShippingDisclaimer(summaryPage, approximateShipping);

  const detectedTire = extractCheckoutTireDetails(summaryPage, fields);
  const tire = applyCachedTireDetails(container, detectedTire);
  persistDetectedTireDetails(container, tire);
  const qtyFromFields = readQtyFromFields(fields);
  const totals = readCheckoutTotals(summaryPage, qtyFromFields);

  if (hasRealShipping) {
    persistCheckoutShippingDetails(shipping);
  }

  const signature = `${shippingEstimateSignature(shipping, totals, tire)}|${approximateShipping ? "approx" : "real"}`;
  const cached = getGlobalShippingEstimateCache(container, signature);
  if (cached) {
    applyShippingEstimateToPage(summaryPage, signature, cached.shippingFee, cached.cashTotal);
    setSingleButtonDisabled(primaryAction, false);
    return;
  }

  const existingSignature = summaryPage.getAttribute(SHIPPING_ESTIMATE_SIGNATURE_ATTR) || "";
  const estimateReady = summaryPage.getAttribute(SHIPPING_ESTIMATE_READY_ATTR) === "true";
  const estimateInFlight = summaryPage.getAttribute(SHIPPING_ESTIMATE_IN_FLIGHT_ATTR) === "true";
  if (estimateReady && existingSignature === signature && !estimateInFlight) {
    setSingleButtonDisabled(primaryAction, false);
    return;
  }
  if (estimateInFlight && existingSignature === signature) {
    if (!approximateShipping) {
      setShippingRowLoading(summaryPage, true);
      setSingleButtonDisabled(primaryAction, true, "Checking Shipping...");
    }
    return;
  }

  summaryPage.setAttribute(SHIPPING_ESTIMATE_IN_FLIGHT_ATTR, "true");
  summaryPage.setAttribute(SHIPPING_ESTIMATE_SIGNATURE_ATTR, signature);
  if (approximateShipping) {
    setShippingRowPendingPrompt(summaryPage, SUMMARY_APPROXIMATE_SHIPPING_PROMPT);
  } else {
    setShippingRowLoading(summaryPage, true);
    setSingleButtonDisabled(primaryAction, true, "Checking Shipping...");
  }

  const estimate = await estimateCheckoutShipping(shipping, totals, tire, token);
  if (estimate && estimate.ok && typeof estimate.shippingFee === "number") {
    const shippingFee = Number(estimate.shippingFee.toFixed(2));
    const subtotal = totals.subTotal ?? totals.tireTotal ?? 0;
    const taxes = totals.taxTotal ?? 0;
    const cashTotal =
      typeof estimate.cashTotal === "number"
        ? Number(estimate.cashTotal.toFixed(2))
        : Number((subtotal + taxes + shippingFee).toFixed(2));

    applyShippingEstimateToPage(summaryPage, signature, shippingFee, cashTotal);
    setGlobalShippingEstimateCache(container, signature, shippingFee, cashTotal);
    setSingleButtonDisabled(primaryAction, false);
    return;
  }

  summaryPage.removeAttribute(SHIPPING_ESTIMATE_READY_ATTR);
  summaryPage.removeAttribute(SHIPPING_ESTIMATE_IN_FLIGHT_ATTR);
  if (approximateShipping) {
    setShippingRowPendingPrompt(summaryPage, SUMMARY_APPROXIMATE_SHIPPING_PROMPT);
  } else {
    restoreShippingRowValue(summaryPage);
  }
  setSingleButtonDisabled(primaryAction, false);
}

async function checkContactForFinance(
  email: string,
  phone: string,
  token: string | null,
): Promise<FinanceContactCheckResponse> {
  return apiRequest<FinanceContactCheckResponse>("/api/v1/finance/contact-check/", {
    method: "POST",
    token,
    body: { email, phone },
  });
}

async function safeCheckContactForFinance(
  email: string,
  phone: string,
  token: string | null,
): Promise<FinanceContactCheckResponse> {
  const normalizedEmail = normalizeText(email);
  const normalizedPhone = normalizeText(phone);
  if (!normalizedEmail && !normalizedPhone) {
    return {
      emailExists: false,
      phoneExists: false,
      canProceed: true,
      hasExistingFinance: false,
    };
  }

  try {
    return await checkContactForFinance(normalizedEmail, normalizedPhone, token);
  } catch (error) {
    console.warn("Finance contact pre-check failed. Proceeding with capture.", error);
    return {
      emailExists: false,
      phoneExists: false,
      canProceed: true,
      hasExistingFinance: false,
    };
  }
}

function setSubmitterLabelToPay(submitter: HTMLButtonElement | HTMLInputElement) {
  submitter.setAttribute(FINANCE_PAY_ACTION_ATTR, "true");
  if (submitter instanceof HTMLInputElement) {
    submitter.value = PAY_IN_FULL_LABEL;
  } else {
    submitter.textContent = PAY_IN_FULL_LABEL;
  }
}

function createFinanceButton(submitter: HTMLButtonElement | HTMLInputElement): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = PAY_IN_INSTALLMENTS_LABEL;
  button.setAttribute(FINANCE_ACTION_ATTR, "true");

  button.className = submitter.className;
  button.style.cssText = submitter.style.cssText;

  // Fallback style for widgets that do not expose class names.
  if (!button.className && !button.style.cssText) {
    button.style.padding = "0.7rem 1.1rem";
    button.style.borderRadius = "4px";
    button.style.border = "1px solid #d1d5db";
    button.style.background = "#fff";
    button.style.color = "#111827";
    button.style.fontWeight = "600";
  }

  return button;
}

function applySplitButtonLayout(
  buttonGroup: HTMLElement,
  payButton: HTMLButtonElement | HTMLInputElement,
  financeButton: HTMLButtonElement,
  groupWidth: string,
) {
  buttonGroup.setAttribute(FINANCE_ACTION_GROUP_ATTR, "true");
  buttonGroup.style.display = "grid";
  buttonGroup.style.gridTemplateColumns = "minmax(0, 1fr) minmax(0, 1fr)";
  buttonGroup.style.gap = "0.5rem";
  buttonGroup.style.width = groupWidth;
  buttonGroup.style.maxWidth = groupWidth === "100%" ? "100%" : groupWidth;
  buttonGroup.style.boxSizing = "border-box";

  const normalizeButtonSize = (button: HTMLButtonElement | HTMLInputElement) => {
    button.style.width = "100%";
    button.style.maxWidth = "100%";
    button.style.minWidth = "0";
    button.style.margin = "0";
    button.style.boxSizing = "border-box";

    if (button instanceof HTMLButtonElement) {
      button.style.display = "inline-flex";
      button.style.alignItems = "center";
      button.style.justifyContent = "center";
      button.style.whiteSpace = "nowrap";
    } else {
      button.style.display = "block";
      button.style.whiteSpace = "nowrap";
    }
  };

  normalizeButtonSize(payButton);
  normalizeButtonSize(financeButton);

  const payHeight = payButton.getBoundingClientRect().height;
  if (payHeight > 0) {
    payButton.style.minHeight = `${payHeight}px`;
    financeButton.style.minHeight = `${payHeight}px`;
  }
}

function ensureCheckoutActionButtons(
  checkoutPage: HTMLElement,
  onFinance: (
    form: HTMLFormElement,
    checkoutRoot: HTMLElement,
    financeButton: HTMLButtonElement,
  ) => void,
  onPaySubmit?: (
    form: HTMLFormElement,
    checkoutRoot: HTMLElement,
  ) => Promise<void> | void,
): {
  form: HTMLFormElement;
  payButton: HTMLButtonElement | HTMLInputElement;
  financeButton: HTMLButtonElement;
} | null {
  const submitter = checkoutPage.querySelector(
    'button[type="submit"], input[type="submit"]',
  ) as HTMLButtonElement | HTMLInputElement | null;
  if (!submitter) return null;

  const form = submitter.form ?? submitter.closest("form");
  if (!(form instanceof HTMLFormElement)) return null;

  ensureCheckoutShippingFields(form, checkoutPage, submitter);

  if (form.getAttribute(SHIPPING_VALIDATION_BOUND_ATTR) !== "true") {
    form.setAttribute(SHIPPING_VALIDATION_BOUND_ATTR, "true");
    form.addEventListener(
      "submit",
      (event) => {
        if (form.getAttribute(PAY_CAPTURE_BYPASS_ATTR) === "true") {
          form.removeAttribute(PAY_CAPTURE_BYPASS_ATTR);
          return;
        }

        if (!validateShippingBeforeCheckout(form, checkoutPage)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (checkoutPage.getAttribute(SHIPPING_ESTIMATE_READY_ATTR) !== "true") {
          event.preventDefault();
          event.stopPropagation();
          window.alert(SHIPPING_REQUIRED_ALERT);
          return;
        }

        if (!onPaySubmit) return;

        if (form.getAttribute(PAY_CAPTURE_IN_FLIGHT_ATTR) === "true") {
          event.preventDefault();
          event.stopPropagation();
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        form.setAttribute(PAY_CAPTURE_IN_FLIGHT_ATTR, "true");

        const submitEvent = event as SubmitEvent;
        const submitterFromEvent = submitEvent.submitter;
        const resumeSubmitter =
          submitterFromEvent instanceof HTMLButtonElement || submitterFromEvent instanceof HTMLInputElement
            ? submitterFromEvent
            : submitter;

        void Promise.resolve(onPaySubmit(form, checkoutPage))
          .catch(() => {
            // Keep checkout flow uninterrupted if capture fails.
          })
          .finally(() => {
            form.removeAttribute(PAY_CAPTURE_IN_FLIGHT_ATTR);
            form.setAttribute(PAY_CAPTURE_BYPASS_ATTR, "true");
            if (resumeSubmitter instanceof HTMLButtonElement || resumeSubmitter instanceof HTMLInputElement) {
              form.requestSubmit(resumeSubmitter);
              return;
            }
            form.requestSubmit();
          });
      },
      true,
    );
  }

  setSubmitterLabelToPay(submitter);

  let financeButton = checkoutPage.querySelector<HTMLButtonElement>(
    `button[${FINANCE_ACTION_ATTR}="true"]`,
  );
  if (!financeButton) {
    financeButton = createFinanceButton(submitter);
  }

  let buttonGroup = checkoutPage.querySelector<HTMLElement>(
    `[${FINANCE_ACTION_GROUP_ATTR}="true"]`,
  );

  if (!buttonGroup) {
    const parent = submitter.parentElement;
    if (!parent) return null;
    const submitterWidth = submitter.getBoundingClientRect().width;
    const parentWidth = parent.getBoundingClientRect().width;
    const groupWidth =
      parentWidth > 0 && submitterWidth < parentWidth - 1
        ? `${Math.max(1, Math.round(submitterWidth))}px`
        : "100%";
    buttonGroup = document.createElement("div");
    buttonGroup.dataset.stOriginalButtonWidth = groupWidth;
    parent.insertBefore(buttonGroup, submitter);
    buttonGroup.appendChild(submitter);
  }

  if (financeButton.parentElement !== buttonGroup) {
    buttonGroup.appendChild(financeButton);
  }

  const groupWidth = buttonGroup.dataset.stOriginalButtonWidth ?? "100%";
  applySplitButtonLayout(buttonGroup, submitter, financeButton, groupWidth);

  financeButton.onclick = (event) => {
    event.preventDefault();
    if (checkoutPage.getAttribute(SHIPPING_ESTIMATE_READY_ATTR) !== "true") {
      window.alert(SHIPPING_REQUIRED_SHORT_ALERT);
      return;
    }
    onFinance(form, checkoutPage, financeButton);
  };

  return {
    form,
    payButton: submitter,
    financeButton,
  };
}

export default function TireConnectWidget(props: TireConnectWidgetProps) {
  const uid = useId().replace(/:/g, "");
  const containerId = `tireconnect-${uid}`;
  const initialised = useRef(false);
  const financeInFlight = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();
  const { token } = useAuth();

  const { ready, error } = useTireConnectScript();

  const resolvedApiKey =
    props.apiKey ?? import.meta.env.VITE_TIRECONNECT_API_KEY ?? "";
  const tireLoanEnabled = isTireLoanEnabled();
  const interceptCheckoutSubmit = tireLoanEnabled && (props.interceptCheckoutSubmit ?? false);
  const financeRedirectPath = props.financeRedirectPath ?? "/finance/apply";

  useEffect(() => {
    setWidgetCopyForLocale(props.locale);
    ensureWidgetUiStyles();
  }, [props.locale]);

  useEffect(() => {
    if (!ready || !resolvedApiKey || initialised.current) return;
    const tc = window.TCWidget;
    if (!tc) return;
    initialised.current = true;

    const common = { apikey: resolvedApiKey, container: containerId };
    const onReady = props.onReady;
    let result: Promise<TCWidgetInstance> | TCWidgetInstance | void | undefined;

    switch (props.kind ?? "tire_wheel") {
      case "tire_wheel": {
        const p = props as TireWheelProps;
        const options: TCInitOptions = {
          ...common,
          locale: p.locale,
          location_id: p.locationId,
          locator: p.locator,
          location_lock: p.locationLock,
          services_widget_url: p.servicesWidgetUrl,
          allowed_products: p.allowedProducts,
          fitment: p.fitment,
        };
        if (p.locatorProps) {
          options.locator_props = {
            location_list: p.locatorProps.locationList,
            center_coords: p.locatorProps.centerCoords,
            mode: p.locatorProps.mode,
          };
        }
        result = tc.init?.(options);
        break;
      }
      case "search": {
        const p = props as SearchProps;
        if (tc.initSearch) {
          result = tc.initSearch({
            ...common,
            locale: p.locale,
            location_id: p.locationId,
            location_lock: p.locationLock,
            redirect_url: p.redirectUrl,
          });
        } else if (tc.initForm) {
          result = tc.initForm({
            ...common,
            locale: p.locale,
            redirectUrl: p.redirectUrl,
            view: p.view,
            layout: p.layout,
          });
        }
        break;
      }
      case "offers": {
        const p = props as OffersProps;
        tc.initOffers?.({
          ...common,
          locale: p.locale,
          redirectUrl: p.redirectUrl,
        });
        break;
      }
      case "services": {
        const p = props as ServicesProps;
        tc.initServices?.({
          ...common,
          locale: p.locale,
          redirectUrl: p.redirectUrl,
          locationSelector: p.locationSelector,
          locationList: p.locationList,
          mode: p.mode,
        });
        break;
      }
    }

    if (onReady && result && typeof (result as Promise<unknown>).then === "function") {
      (result as Promise<TCWidgetInstance>)
        .then((widget) => {
          if (widget) onReady(widget);
        })
        .catch(() => {
          // Widget-level errors render inside the widget itself.
        });
    } else if (onReady && result && typeof result === "object") {
      onReady(result as TCWidgetInstance);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, resolvedApiKey, containerId]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let rafId: number | null = null;
    const scheduleCleanup = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        hideRecommendedUi(container);
      });
    };

    const observer = new MutationObserver(scheduleCleanup);
    observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    scheduleCleanup();
    return () => {
      observer.disconnect();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [ready, props.kind]);

  useEffect(() => {
    if (!interceptCheckoutSubmit) return;
    const container = containerRef.current;
    if (!container) return;

    let rafId: number | null = null;
    const shippingEstimateTimers = new Map<HTMLElement, number>();

    const scheduleShippingEstimate = (page: HTMLElement, run: () => void, delayMs = 250) => {
      const existingTimer = shippingEstimateTimers.get(page);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }

      const timer = window.setTimeout(() => {
        shippingEstimateTimers.delete(page);
        run();
      }, delayMs);
      shippingEstimateTimers.set(page, timer);
    };

    const handleFinance = async (
      form: HTMLFormElement,
      checkoutRoot: HTMLElement,
      financeButton: HTMLButtonElement,
    ) => {
      if (financeInFlight.current) return;
      if (!validateShippingBeforeCheckout(form, checkoutRoot)) return;
      if (!form.reportValidity()) return;
      financeInFlight.current = true;

      const previousLabel = financeButton.textContent;
      financeButton.disabled = true;
      financeButton.textContent = CHECKING_LABEL;

      try {
        const payload = captureFinanceLead(form, checkoutRoot, financeRedirectPath);
        const contact = extractLeadContact(payload.formFields);
        const checkResult = await safeCheckContactForFinance(contact.email, contact.phone, token);

        if (!checkResult.canProceed) {
          if (checkResult.hasExistingFinance) {
            window.alert(FINANCE_EXISTS_ALERT);
            if (checkResult.loginPath) {
              navigate(checkResult.loginPath);
            }
            return;
          }

          const loginTarget = checkResult.loginPath || "/login";
          const reason = checkResult.emailExists
            ? EMAIL_EXISTS_ALERT
            : checkResult.phoneExists
              ? PHONE_EXISTS_ALERT
              : CONTACT_EXISTS_ALERT;
          window.alert(`${reason} ${LOGIN_CONTINUE_ALERT_SUFFIX}`);
          navigate(loginTarget);
          return;
        }

        financeButton.textContent = SAVING_LABEL;
        const captureResult = await persistFinanceLead(payload, token, "finance");
        let target = financeRedirectPath;
        if (captureResult.applicationId) {
          const url = new URL(financeRedirectPath, window.location.origin);
          url.searchParams.set("applicationId", captureResult.applicationId);
          if (captureResult.publicToken) {
            url.searchParams.set("t", captureResult.publicToken);
          }
          target = `${url.pathname}${url.search}`;
        }
        navigate(target);
      } catch (error) {
        const message =
          error instanceof Error && error.message
            ? error.message
            : FINANCE_START_FAILED_ALERT;
        window.alert(message);
      } finally {
        financeButton.disabled = false;
        financeButton.textContent = previousLabel ?? PAY_IN_INSTALLMENTS_LABEL;
        financeInFlight.current = false;
      }
    };

    const scheduleEnhance = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        hideRecommendedUi(container);
        const summaryPages = container.querySelectorAll<HTMLElement>('[data-tctid="page_summary"]');
        summaryPages.forEach((summaryPage) => {
          scheduleShippingEstimate(summaryPage, () => {
            void ensureSummaryShippingEstimate(container, summaryPage, token);
          });
        });

        const checkoutPages = container.querySelectorAll<HTMLElement>('[data-tctid="page_checkout"]');
        checkoutPages.forEach((checkoutPage) => {
          const controls = ensureCheckoutActionButtons(
            checkoutPage,
            handleFinance,
            async (formElement, checkoutRoot) => {
              await persistCheckoutCaptureBeforePayment(
                formElement,
                checkoutRoot,
                financeRedirectPath,
                token,
              );
            },
          );
          if (controls) {
            scheduleShippingEstimate(checkoutPage, () => {
              void ensureCheckoutShippingEstimate(
                container,
                controls.form,
                checkoutPage,
                controls.payButton,
                controls.financeButton,
                token,
              );
            });
          }
        });
      });
    };

    const observer = new MutationObserver(scheduleEnhance);
    observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    container.addEventListener("change", scheduleEnhance, true);
    container.addEventListener("input", scheduleEnhance, true);

    scheduleEnhance();

    return () => {
      observer.disconnect();
      container.removeEventListener("change", scheduleEnhance, true);
      container.removeEventListener("input", scheduleEnhance, true);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      shippingEstimateTimers.forEach((timer) => window.clearTimeout(timer));
      shippingEstimateTimers.clear();
    };
  }, [interceptCheckoutSubmit, financeRedirectPath, navigate, token]);

  useEffect(() => {
  if (!tireLoanEnabled) return;
    const container = containerRef.current;
    if (!container) return;

    let rafId: number | null = null;
    const scheduleRender = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        hideRecommendedUi(container);
        renderFinanceOffers(container);
      });
    };

    const observer = new MutationObserver(scheduleRender);
    observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    const handleQtyChange = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLSelectElement)) return;
      if (target.getAttribute("data-tctid") !== "qty") return;
      scheduleRender();
    };

    container.addEventListener("change", handleQtyChange, true);
    scheduleRender();

    return () => {
      observer.disconnect();
      container.removeEventListener("change", handleQtyChange, true);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [props.kind, tireLoanEnabled]);

  if (!resolvedApiKey) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border bg-muted/40 py-16 text-center text-muted-foreground",
          props.className,
        )}
      >
        <Settings2 className="h-8 w-8 opacity-40" />
        <p className="text-sm font-medium">{WIDGET_NOT_CONFIGURED_TITLE}</p>
        <p className="max-w-xs text-xs">
          {WIDGET_NOT_CONFIGURED_BODY}
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-destructive/40 bg-destructive/5 py-16 text-center text-destructive",
          props.className,
        )}
      >
        <AlertCircle className="h-8 w-8" />
        <p className="text-sm font-medium">{WIDGET_LOAD_ERROR_TITLE}</p>
        <p className="max-w-xs text-xs text-destructive/80">
          {WIDGET_LOAD_ERROR_BODY}
        </p>
      </div>
    );
  }

  return <div id={containerId} ref={containerRef} data-st-widget-root="true" className={cn("st-widget-root", props.className)} />;
}
