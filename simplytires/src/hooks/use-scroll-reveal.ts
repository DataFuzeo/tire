import { useEffect, useRef } from "react";

/**
 * Attach the returned ref to a DOM element.
 * When that element scrolls into view, the `revealed` CSS class is added,
 * which activates `.reveal` and `.stagger` animations defined in index.css.
 */
export function useScrollReveal<T extends HTMLElement = HTMLDivElement>(
  opts?: IntersectionObserverInit,
) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    // If the element is already visible on mount, reveal immediately.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("revealed");
        } else {
          entry.target.classList.remove("revealed");
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -40px 0px", ...opts },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return ref;
}
