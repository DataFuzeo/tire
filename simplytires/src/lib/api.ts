export class ApiError extends Error {
  status: number;
  details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

interface ApiRequestOptions {
  method?: string;
  token?: string | null;
  body?: unknown;
  headers?: HeadersInit;
}

function normalizeBaseUrl(value: string | undefined): string {
  if (!value) return "";
  return value.replace(/\/+$/, "");
}

function runtimeBackendBaseUrl(): string {
  if (typeof window === "undefined") return "";
  const config = window.__SIMPLY_TIRES_CONFIG__;
  const runtimeValue =
    config?.BACKEND_API_URL ??
    config?.backendApiUrl ??
    config?.VITE_BACKEND_API_URL;
  return normalizeBaseUrl(runtimeValue);
}

function envBackendBaseUrl(): string {
  return normalizeBaseUrl(import.meta.env.VITE_BACKEND_API_URL);
}

function resolveUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;

  const base = runtimeBackendBaseUrl() || envBackendBaseUrl();
  if (!base) return path;

  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;

  const detail = record.detail;
  if (typeof detail === "string" && detail.trim()) return detail;

  const firstEntry = Object.values(record)[0];
  if (Array.isArray(firstEntry) && typeof firstEntry[0] === "string") {
    return firstEntry[0];
  }

  return fallback;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers = new Headers(options.headers ?? {});

  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }

  if (options.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (options.token) {
    headers.set("Authorization", `Token ${options.token}`);
  }

  const response = await fetch(resolveUrl(path), {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const contentType = response.headers.get("content-type") ?? "";
  const hasJson = contentType.toLowerCase().includes("application/json");
  const payload = hasJson ? await response.json() : await response.text();

  if (!response.ok) {
    const message = extractErrorMessage(payload, `Request failed with status ${response.status}`);
    throw new ApiError(message, response.status, payload);
  }

  return payload as T;
}
