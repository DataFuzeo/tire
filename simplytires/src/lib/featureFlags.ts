const truthyValues = new Set(["1", "true", "yes", "on"]);

declare global {
  interface Window {
    __SIMPLY_TIRES_CONFIG__?: {
      TIRELOAN?: string;
      tireloan?: string;
      VITE_TIRELOAN?: string;
      BACKEND_API_URL?: string;
      backendApiUrl?: string;
      VITE_BACKEND_API_URL?: string;
    };
  }
}

function readBooleanFlag(value: string | boolean | undefined): boolean {
  if (typeof value === "boolean") return value;
  if (!value) return false;
  return truthyValues.has(value.trim().toLowerCase());
}

export function isTireLoanEnabled(): boolean {
  return readBooleanFlag(
    (typeof window !== "undefined"
      ? window.__SIMPLY_TIRES_CONFIG__?.TIRELOAN ??
        window.__SIMPLY_TIRES_CONFIG__?.tireloan ??
        window.__SIMPLY_TIRES_CONFIG__?.VITE_TIRELOAN
      : undefined) ??
      import.meta.env.TIRELOAN ??
      import.meta.env.tireloan ??
      import.meta.env.VITE_TIRELOAN,
  );
}
