import { useEffect, useState } from "react";

// ── Shared module-level state ─────────────────────────────────────────
// We only want ONE <script> tag per document and ONE in-flight load,
// even if multiple widget components mount simultaneously (or the user
// navigates between pages that each embed a TireConnect widget).
const WIDGET_SCRIPT_SRC = "https://app.tireconnect.ca/js/widget.js";
const SCRIPT_ID = "tireconnect-widget-script";

let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    if (typeof window === "undefined") {
      reject(new Error("TireConnect script can only be loaded in a browser"));
      return;
    }
    if (window.TCWidget) {
      resolve();
      return;
    }

    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () =>
        reject(new Error("Failed to load TireConnect widget script")),
      );
      return;
    }

    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.src = WIDGET_SCRIPT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load TireConnect widget script"));
    document.head.appendChild(script);
  });

  // Reset the cached promise on failure so a subsequent mount can retry.
  scriptPromise.catch(() => {
    scriptPromise = null;
  });

  return scriptPromise;
}

// ── Public hook ───────────────────────────────────────────────────────
export function useTireConnectScript() {
  const [ready, setReady] = useState<boolean>(
    typeof window !== "undefined" && !!window.TCWidget,
  );
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (ready) return;
    let cancelled = false;

    loadScript()
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err);
      });

    return () => {
      cancelled = true;
    };
  }, [ready]);

  return { ready, error } as const;
}
