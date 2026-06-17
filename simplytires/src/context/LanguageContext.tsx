import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type AppLanguage = "en" | "fr";

type LanguageContextValue = {
  language: AppLanguage;
  locale: string;
  setLanguage: (next: AppLanguage) => void;
  t: (english: string, french: string) => string;
};

const STORAGE_KEY = "simplytires.language.v1";

const LanguageContext = createContext<LanguageContextValue | null>(null);

function detectInitialLanguage(): AppLanguage {
  if (typeof window === "undefined") return "en";

  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === "fr" || stored === "en") return stored;

  const candidates = [window.navigator.language, ...(window.navigator.languages || [])];
  const hasFrench = candidates.some((value) => String(value || "").toLowerCase().startsWith("fr"));
  return hasFrench ? "fr" : "en";
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<AppLanguage>(detectInitialLanguage);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(STORAGE_KEY, language);
  }, [language]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.lang = language === "fr" ? "fr-CA" : "en-CA";
  }, [language]);

  const value = useMemo<LanguageContextValue>(() => {
    const locale = language === "fr" ? "fr-CA" : "en-CA";
    return {
      language,
      locale,
      setLanguage,
      t: (english: string, french: string) => (language === "fr" ? french : english),
    };
  }, [language]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error("useLanguage must be used within LanguageProvider");
  }
  return ctx;
}
