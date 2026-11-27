/** @jsxImportSource react */
// Puts Liquid Glass (./liquid-glass, the library's own engine) on the panel's server-rendered
// elements. The pages work without this script: it only adds a WebGL glass layer to elements that
// already look like glass in CSS. It reads the page and draws on canvases; it never sends anything
// anywhere (the panel's CSP has no connect-src), and it never touches forms or their values.
import { useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { GlassLayer, type GlassLayerProps, type GlassOptics } from "./liquid-glass/glass-layer";

// GlassCard's own optics (liquid-glass/glass-card.tsx): a radial rim bend, a 1.3 px white line and
// a soft frost. Copied here because we put the layer on our own card elements rather than render
// GlassCard itself.
const CARD_OPTICS: GlassOptics = {
  bendMode: "radial", borderColor: "#ffffff", borderAlpha: 0.6, borderWidth: 1.3,
  frostMix: 1, frostEdge: 1, saturation: 1, refraction: 1, bendDepth: 1.35, bendCurve: 9.75,
  dispersion: 0, magnify: 0, light: 0, cursorLight: false, shadow: 0,
  dark: { borderAlpha: 0.25 },
};

type Kind = "pane" | "button" | "primary" | "lens";

const LOOKS: Record<Kind, GlassLayerProps> = {
  // Cards, the sidebar, tiles, sheets: still glass that frosts and bends the page behind it.
  pane: { material: "clear", tint: 0.55, blur: 5, swell: false, pull: false, optics: CARD_OPTICS },
  // Buttons swell under the pointer and stretch when pulled, as GlassButton does.
  button: { material: "clear", tint: 0.6 },
  // Primary buttons are tinted glass in their own CSS background colour.
  primary: { material: "tinted" },
  // The selected tab / nav item: a small lens that stays put.
  lens: { material: "clear", tint: 0.75, swell: false, pull: false },
};

/** Which panel elements get glass, and how. Order matters: the first match wins. */
const RULES: [string, Kind][] = [
  ["button.primary, .btn.primary", "primary"],
  ["button:not(.link):not(.danger), .btn", "button"],
  [".nav a.on, .tabs a.on", "lens"],
  [".side, .card, .stat, .tabs", "pane"],
];

type Host = { el: HTMLElement; kind: Kind };

function findHosts(): Host[] {
  const seen = new Set<Element>();
  const hosts: Host[] = [];
  for (const [selector, kind] of RULES) {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (seen.has(el)) continue;
      seen.add(el);
      el.setAttribute("data-glass-host", "");
      hosts.push({ el, kind });
    }
  }
  return hosts;
}

function Glass({ hosts }: { hosts: Host[] }) {
  // The library wants its canvas as the host's first child; a portal appends, so move it up.
  useLayoutEffect(() => {
    for (const { el } of hosts) {
      const canvas = [...el.children].reverse().find((n) => n instanceof HTMLCanvasElement && n.getAttribute("aria-hidden") === "true");
      if (canvas && el.firstElementChild !== canvas) el.prepend(canvas);
    }
  }, [hosts]);
  return <>{hosts.map((h, i) => createPortal(<GlassLayer {...LOOKS[h.kind]} />, h.el, String(i)))}</>;
}

function start() {
  const hosts = findHosts();
  if (hosts.length === 0) return;
  const mount = document.createElement("div");
  mount.hidden = true;
  document.body.append(mount);
  createRoot(mount).render(<Glass hosts={hosts} />);
  document.documentElement.dataset.glass = "on";
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
else start();
