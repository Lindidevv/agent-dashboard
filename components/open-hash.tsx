"use client";

import { useEffect } from "react";

// Today folds its secondary sections (2026-12-07). A link like /calendar#plan or #assistant points into
// a closed <details>: open the fold around the target, then bring it into view.
export function OpenHash() {
  useEffect(() => {
    function open() {
      const id = decodeURIComponent(window.location.hash.slice(1));
      const el = id ? document.getElementById(id) : null;
      if (!el) return;
      let fold = el.closest("details");
      while (fold) {
        fold.open = true;
        fold = fold.parentElement?.closest("details") ?? null;
      }
      requestAnimationFrame(() => el.scrollIntoView({ block: "start" }));
    }
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
