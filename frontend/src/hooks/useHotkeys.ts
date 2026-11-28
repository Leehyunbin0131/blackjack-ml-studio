import { useEffect, useRef } from "react";

const TEXT_ENTRY = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
// Space/Enter natively activate these; a table shortcut must not hijack that.
const ACTIVATABLE = `button, a[href], summary, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], ${TEXT_ENTRY}`;

/** Keys are matched on e.code (KeyH, KeyS, KeyD, Space) so the Korean IME (ㅗ/ㄴ/ㅇ) never breaks them. */
export function useHotkeys(map: Record<string, () => void>, enabled = true) {
  const ref = useRef(map);
  ref.current = map;
  useEffect(() => {
    if (!enabled) return;
    const h = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = (e.target instanceof Element ? e.target : null) ?? document.activeElement;
      if (t?.closest(TEXT_ENTRY)) return;
      if ((e.code === "Space" || e.code === "Enter" || e.code === "NumpadEnter") && t?.closest(ACTIVATABLE)) return;
      const fn = ref.current[e.code];
      if (fn) { e.preventDefault(); fn(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [enabled]);
}
