/** @jsxImportSource react */
// Renders the panel's controls with the real Liquid Glass components (./liquid-glass, copied
// verbatim). The server sends plain HTML that works on its own; this script swaps each control for
// its library component, in place, keeping what the server gave it (names, values, links, ids):
//
//   .card .side .stat                   GlassCard            (the server's content moves inside it)
//   <select> in a .field                GlassSelect          (submits under the same name)
//   main form button (button.primary)   GlassActionButton    (submits the form, then shows its pending state)
//   other form buttons                  GlassActionButton    clear glass
//   "Roll back" (data-confirm)          GlassSlideToConfirm  (a deliberate action)
//   a.btn links, the log-out button     GlassButton          (asChild on the link)
//   .group                              GlassButtonGroup     + GlassButtonGroupItem asChild
//   .tabs                               GlassTabs            (choosing one travels, then follows the link)
//   the sidebar nav                     GlassLens            (on the server's own tab markup, as documented)
//   "+ Add …" → a .sheet form           GlassPopover         (the button unfolds into the form, then folds back)
//   the theme switch                    GlassTabs            (light / system / dark, kept in localStorage)
//
// Navigation stays inside the page: links and form posts to the panel are fetched (connect-src 'self',
// nothing else), and only <main> and the title are swapped, so the sidebar never reloads. Anything
// unexpected (another layout, an error, a non-HTML answer) falls back to a normal page load.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { GlassActionButton } from "./liquid-glass/glass-action-button";
import { GlassButton } from "./liquid-glass/glass-button";
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from "./liquid-glass/glass-button-group";
import { GlassCard } from "./liquid-glass/glass-card";
import { GlassLens } from "./liquid-glass/glass-lens";
import { GlassPopover, GlassPopoverClose, GlassPopoverContent, GlassPopoverDescription, GlassPopoverTitle, GlassPopoverTrigger } from "./liquid-glass/glass-popover";
import { GlassSelect } from "./liquid-glass/glass-select";
import { GlassSlideToConfirm } from "./liquid-glass/glass-slide-to-confirm";
import { GlassTabs } from "./liquid-glass/glass-tabs";

// One ink colour for tinted glass: near-black on light pages, white on dark ones.
const INK = "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900";
const NEVER = new Promise<never>(() => {}); // a submitted form leaves the page: stay pending until it does

/** Moves the server's own nodes into a React element (display: contents keeps the layout). */
function Adopt({ nodes }: { nodes: Node[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { ref.current?.append(...nodes); }, [nodes]);
  return <span ref={ref} style={{ display: "contents" }} />;
}

const attrs = (el: Element, names: string[]) =>
  Object.fromEntries(names.flatMap((n) => (el.hasAttribute(n) ? [[n, el.getAttribute(n)!]] : [])));
const size = (el: Element) => (el.classList.contains("sm") ? "sm" : "md") as "sm" | "md";
const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

/** "Save settings" → "Saving", "Deploy" → "Starting deploy"… for the action button's pending label. */
function pending(label: string): string {
  const verbs: [RegExp, string][] = [
    [/^deploy/i, "Starting deploy"], [/^save/i, "Saving"], [/^\+?\s*add/i, "Adding"], [/^import/i, "Importing"],
    [/^create/i, "Creating"], [/^roll ?back/i, "Rolling back"], [/^log ?out/i, "Signing out"],
  ];
  return verbs.find(([re]) => re.test(label))?.[1] ?? label;
}

/** Submit the button's form the way the browser would (validation first); stay pending while it leaves. */
function submitter(button: HTMLButtonElement) {
  const form = button.form;
  return () => {
    if (!form) return;
    if (!form.reportValidity()) throw new Error("invalid form");
    form.requestSubmit();
    return NEVER;
  };
}

// ---------- one function per kind of control: server element → library component ----------

function card(el: HTMLElement): ReactNode {
  const own = [...el.classList].join(" ");
  const rest = attrs(el, ["id", "aria-label", "role"]);
  const role = el.tagName === "ASIDE" ? { role: "complementary" } : {};
  return <GlassCard className={own} {...role} {...rest}><Adopt nodes={[...el.childNodes]} /></GlassCard>;
}

function select(el: HTMLSelectElement): ReactNode {
  const field = el.closest(".field");
  const label = field?.querySelector("label");
  const labelNodes = label ? [...label.childNodes] : [document.createTextNode(el.name)];
  label?.remove();
  const options = [...el.options].map((o) => ({ value: o.value, label: o.value === "" ? "None" : o.text }));
  const chosen = el.selectedOptions[0]?.value ?? null;
  return (
    <GlassSelect
      label={<Adopt nodes={labelNodes} />}
      name={el.name}
      options={options}
      defaultValue={chosen}
      disabled={el.disabled}
      className="!w-full"
    />
  );
}

function actionButton(el: HTMLButtonElement): ReactNode {
  const label = text(el);
  const primary = el.classList.contains("primary");
  return (
    <GlassActionButton
      material={primary ? "tinted" : "clear"}
      className={primary ? INK : ""}
      size={size(el)}
      disabled={el.disabled}
      pendingLabel={pending(label)}
      onAction={submitter(el)}
      {...attrs(el, ["title", "aria-label"])}
    >
      {label}
    </GlassActionButton>
  );
}

function slideToConfirm(el: HTMLButtonElement): ReactNode {
  const label = el.getAttribute("data-confirm") || text(el);
  return (
    <GlassSlideToConfirm onConfirm={submitter(el)} pendingLabel={pending(text(el))} disabled={el.disabled} size="sm" className="!w-64">
      {label}
    </GlassSlideToConfirm>
  );
}

function iconButton(el: HTMLButtonElement): ReactNode {
  // A plain submit button with an icon (log out): GlassButton, still a real submit button in its form.
  return (
    <GlassButton type="submit" size="sm" className="!size-8 !px-0" {...attrs(el, ["title", "aria-label"])}>
      <Adopt nodes={[...el.childNodes]} />
    </GlassButton>
  );
}

function linkButton(el: HTMLAnchorElement): ReactNode {
  const primary = el.classList.contains("primary");
  const icon = el.classList.contains("icon");
  return (
    <GlassButton asChild material={primary ? "tinted" : "clear"} size={icon ? "sm" : size(el)} className={`${primary ? INK : ""} ${icon ? "!size-8 !px-0" : ""}`}>
      <a href={el.getAttribute("href")!} {...attrs(el, ["target", "rel", "aria-label", "title"])}><Adopt nodes={[...el.childNodes]} /></a>
    </GlassButton>
  );
}

function group(el: HTMLElement): ReactNode {
  return (
    <GlassButtonGroup aria-label={el.getAttribute("aria-label") ?? undefined}>
      {[...el.children].map((child, i) =>
        child.classList.contains("sep") ? <GlassButtonGroupSeparator key={i} /> : (
          <GlassButtonGroupItem key={i} asChild>
            <a href={child.getAttribute("href")!} {...attrs(child, ["target", "rel"])}>{text(child)}</a>
          </GlassButtonGroupItem>
        ))}
    </GlassButtonGroup>
  );
}

/** Link tabs as GlassTabs: choosing one lets the lens travel there, then the browser follows the link. */
function LinkTabs({ links, label }: { links: { href: string; label: string; selected: boolean }[]; label: string }) {
  const [value, setValue] = useState(links.find((l) => l.selected)?.href ?? null);
  return (
    <GlassTabs
      aria-label={label}
      size="md"
      options={links.map((l) => ({ value: l.href, label: l.label }))}
      value={value}
      onValueChange={(href) => {
        setValue(href);
        void navigate(href);
      }}
    />
  );
}
function tabs(el: HTMLElement): ReactNode {
  const links = [...el.querySelectorAll<HTMLAnchorElement>("[role=tab]")].map((a) => ({ href: a.getAttribute("href")!, label: text(a), selected: a.getAttribute("aria-selected") === "true" }));
  return <LinkTabs links={links} label={el.getAttribute("aria-label") ?? "Tabs"} />;
}

/**
 * The sidebar keeps its own tab markup (links with icons, stacked); GlassLens is the library's piece
 * for that. It rests on the selected link's highlight and slides when another is chosen.
 */
function NavLens({ el }: { el: HTMLElement }) {
  const options = () => [...el.querySelectorAll<HTMLAnchorElement>(":scope > [role=tab]")];
  const [value, setValue] = useState(() => options().findIndex((o) => o.getAttribute("aria-selected") === "true"));
  useEffect(() => {
    // Select the section a page belongs to: as soon as a nav link is pressed, and again when the new
    // page says which section it is (a link inside the page can change section too).
    const select = (href: string) => {
      const all = options();
      const next = all.findIndex((o) => o.getAttribute("href") === href);
      if (next < 0) return;
      for (const o of all) o.setAttribute("aria-selected", String(o === all[next]));
      const highlight = el.querySelector("[data-glass-highlight]");
      if (highlight && highlight.parentElement !== all[next]) all[next]!.prepend(highlight);
      setValue(next);
    };
    const onClick = (e: MouseEvent) => {
      const tab = (e.target as Element).closest<HTMLAnchorElement>("[role=tab]");
      if (tab && tab.parentElement === el && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) select(tab.getAttribute("href")!);
    };
    const onSection = (e: Event) => select((e as CustomEvent<string>).detail);
    el.addEventListener("click", onClick);
    addEventListener("ops:section", onSection);
    return () => { el.removeEventListener("click", onClick); removeEventListener("ops:section", onSection); };
  }, [el]);
  return <GlassLens value={value < 0 ? null : value} />;
}

// ---------- add forms as popovers ----------

/**
 * A server "sheet" (a pop-over form opened by #id links): its title, description and form. Without
 * JavaScript the sheet opens with :target; here the form moves into a GlassPopover instead.
 */
type Sheet = { id: string; title: string; sub: string; wide: boolean; form: HTMLFormElement; cancel: Element | null; open: Set<(v: boolean) => void> };

function takeSheets(root: ParentNode): Map<string, Sheet> {
  const sheets = new Map<string, Sheet>();
  for (const el of root.querySelectorAll<HTMLElement>(".sheet[id]")) {
    const form = el.querySelector("form");
    if (!form) continue;
    const card = el.querySelector(".card");
    const cancel = form.querySelector('.card-foot a[href="#"]');
    let cancelAt: Element | null = null;
    if (cancel) {
      cancelAt = document.createElement("span");
      cancelAt.setAttribute("data-island", "");
      (cancelAt as HTMLElement).style.display = "contents";
      cancel.replaceWith(cancelAt);
    }
    form.setAttribute("data-popover-form", "");
    sheets.set(el.id, {
      id: el.id,
      title: text(el.querySelector("h2") ?? el),
      sub: text(el.querySelector(".card-head .sub") ?? document.createElement("i")),
      wide: !!card?.classList.contains("wide"),
      form,
      cancel: cancelAt,
      open: new Set(),
    });
    el.remove();
  }
  return sheets;
}

/** One "+ Add …" button and the form it unfolds into. The form's nodes move into whichever popover is open. */
function AddPopover({ sheet, trigger, primary, small, centred, at, startOpen }: { sheet: Sheet; trigger: string; primary: boolean; small: boolean; centred: boolean; at: Element; startOpen: boolean }) {
  const [open, setOpenState] = useState(startOpen);
  // Unfold towards the room, measured on the real button as it opens: from its right edge when it sits
  // on the right of the page, from its left edge on the left, around it when it is centred (an empty state).
  const alignNow = (): "start" | "center" | "end" => {
    if (centred) return "center";
    const box = at.querySelector("button")?.getBoundingClientRect();
    return box && (box.left + box.right) / 2 > innerWidth * 0.6 ? "end" : "start";
  };
  const [align, setAlign] = useState<"start" | "center" | "end">(centred ? "center" : "end");
  const setOpen = (v: boolean) => { if (v) setAlign(alignNow()); setOpenState(v); };
  useLayoutEffect(() => { if (startOpen) setAlign(alignNow()); }, []);
  useEffect(() => { sheet.open.add(setOpen); return () => void sheet.open.delete(setOpen); }, [sheet]);
  const look = `${primary ? INK : ""} ${small ? "!h-8 !px-4 !text-[13px]" : "!h-10 !text-sm !font-semibold"}`;
  return (
    <GlassPopover open={open} onOpenChange={setOpen}>
      <GlassPopoverTrigger className={look}>{trigger}</GlassPopoverTrigger>
      <GlassPopoverContent over="edge" side="bottom" align={align} className={sheet.wide ? "!w-[40rem]" : "!w-[30rem]"}>
        <GlassPopoverTitle>{sheet.title}</GlassPopoverTitle>
        {sheet.sub && <GlassPopoverDescription>{sheet.sub}</GlassPopoverDescription>}
        {open && <Adopt nodes={[sheet.form]} />}
        {open && sheet.cancel && createPortal(<GlassPopoverClose>Cancel</GlassPopoverClose>, sheet.cancel)}
      </GlassPopoverContent>
    </GlassPopover>
  );
}

// ---------- theme ----------

type Theme = "light" | "system" | "dark";
const THEME_KEY = "ops-theme";
const storedTheme = (): Theme => {
  try { const t = localStorage.getItem(THEME_KEY); return t === "light" || t === "dark" ? t : "system"; } catch { return "system"; }
};
/** data-theme on <html> drives the panel CSS, the components' dark: classes and the glass engine. */
function applyTheme(t: Theme) {
  if (t === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
}

const icon = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
const SUN = "M12 3v1M12 20v1M4.2 4.2l.7.7M19.1 19.1l.7.7M3 12h1M20 12h1M4.2 19.8l.7-.7M19.1 4.9l.7-.7M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z";
const MOON = "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z";
const SCREEN = "M4 5h16v11H4zM8 20h8M12 16v4";

function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>(storedTheme);
  return (
    <GlassTabs<Theme>
      aria-label="Theme"
      size="sm"
      className="w-full [&>*]:flex-1"
      options={[
        { value: "light", label: "", icon: icon(SUN), "aria-label": "Light" },
        { value: "system", label: "", icon: icon(SCREEN), "aria-label": "System" },
        { value: "dark", label: "", icon: icon(MOON), "aria-label": "Dark" },
      ]}
      value={theme}
      onValueChange={(t) => {
        setTheme(t);
        applyTheme(t);
        try { t === "system" ? localStorage.removeItem(THEME_KEY) : localStorage.setItem(THEME_KEY, t); } catch {}
      }}
    />
  );
}

// ---------- mounting ----------

type Island = { at: Element; node: ReactNode; prepend?: boolean };
const opened = new Set<string>(); // a #id in the URL opens that form's first popover once

/**
 * Replace `el` with an empty island where its component will render. Controls are marked
 * data-island (the panel's own form CSS stays off them); a card's island holds the server's content,
 * which keeps that CSS, so it is marked differently.
 */
function swap(el: Element, node: ReactNode, mark = "data-island"): Island {
  const island = document.createElement("span");
  island.setAttribute(mark, "");
  island.style.display = "contents";
  el.replaceWith(island);
  return { at: island, node };
}

/** The components inside `root` (the sidebar once, <main> on every page). */
function collect(root: Element): Island[] {
  const out: Island[] = [];
  const sheets = takeSheets(root);
  const roots: ParentNode[] = [root, ...[...sheets.values()].map((s) => s.form)];
  const q = <T extends Element>(sel: string) => roots.flatMap((r) => [...r.querySelectorAll<T>(sel)]);
  // "+ Add …" buttons unfold into their form; other links to a sheet (inline text) open that popover.
  for (const el of q<HTMLAnchorElement>('a.btn[href^="#"]')) {
    const sheet = sheets.get(el.getAttribute("href")!.slice(1));
    if (!sheet) continue;
    const island = document.createElement("span");
    island.setAttribute("data-island", "");
    island.style.display = "contents";
    el.replaceWith(island);
    const startOpen = location.hash === `#${sheet.id}` && !opened.has(sheet.id) && !!opened.add(sheet.id);
    out.push({ at: island, node: <AddPopover sheet={sheet} trigger={text(el)} primary={el.classList.contains("primary")} small={el.classList.contains("sm")} centred={!!el.closest(".empty")} at={island} startOpen={startOpen} /> });
  }
  for (const el of q<HTMLAnchorElement>('a[href^="#"]:not(.btn)')) {
    const sheet = sheets.get(el.getAttribute("href")!.slice(1));
    if (sheet) el.addEventListener("click", (e) => { e.preventDefault(); [...sheet.open][0]?.(true); });
  }
  for (const el of q<HTMLElement>("[data-theme-switch]")) out.push({ at: el, node: <ThemeSwitch /> });
  // Leaves first (they are read before their containers move), containers last.
  for (const el of q<HTMLSelectElement>(".field select")) out.push(swap(el, select(el)));
  for (const el of q<HTMLButtonElement>("button[data-confirm]")) out.push(swap(el, slideToConfirm(el)));
  for (const el of q<HTMLButtonElement>("button.icon")) out.push(swap(el, iconButton(el)));
  for (const el of q<HTMLButtonElement>("button:not(.link):not(.danger):not(.icon):not([data-confirm])")) out.push(swap(el, actionButton(el)));
  for (const el of q<HTMLAnchorElement>("a.btn")) out.push(swap(el, linkButton(el)));
  for (const el of q<HTMLElement>(".group")) out.push(swap(el, group(el)));
  for (const el of q<HTMLElement>(".tabs[role=tablist]")) out.push(swap(el, tabs(el)));
  for (const el of q<HTMLElement>(".nav[role=tablist]")) out.push({ at: el, node: <NavLens el={el} />, prepend: true });
  // Cards hold the rest; inner cards before outer ones so each adopts finished content.
  for (const el of q<HTMLElement>(".stat, .card").reverse()) out.push(swap(el, card(el), "data-card-island"));
  if (root.matches(".side")) out.push(swap(root, card(root as HTMLElement), "data-card-island"));
  return out;
}

function Islands({ islands }: { islands: Island[] }) {
  // GlassLens must be the first child of its container: a portal appends, so move its canvas up.
  useLayoutEffect(() => {
    for (const i of islands) if (i.prepend) {
      const canvas = [...i.at.children].reverse().find((n) => n instanceof HTMLCanvasElement);
      if (canvas) i.at.prepend(canvas);
    }
  }, [islands]);
  return <>{islands.map((i, k) => createPortal(i.node, i.at, String(k)))}</>;
}

/** A React root that renders a set of islands; mounted synchronously so nothing shows before it. */
function mountIslands(islands: Island[]) {
  const host = document.createElement("div");
  host.hidden = true;
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(<Islands islands={islands} />));
  return () => { root.unmount(); host.remove(); };
}

// ---------- navigation: fetch the next page, swap <main> ----------

let unmountPage: (() => void) | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let current: AbortController | null = null;

function mountPage() {
  const main = document.querySelector("main");
  if (!main) return;
  opened.clear(); // a #form in this page's address may open its form again
  // Data tables can be long: the glass would paint every row into its picture of the page on each
  // frame. Leave them out of it (the library's data-glass-skip); the glass still bends the cards and page.
  for (const t of main.querySelectorAll(".table-scroll")) t.setAttribute("data-glass-skip", "");
  unmountPage = mountIslands(collect(main));
}

/** Pages ask to reload every few seconds while deploys run (a meta refresh): keep doing that, softly. */
function scheduleRefresh(doc: Document) {
  clearTimeout(refreshTimer);
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="ops-refresh"]');
  const m = meta?.content.match(/^(\d+);\s*url=(.+)$/i);
  if (m) refreshTimer = setTimeout(() => void navigate(m[2]!, { replace: true, keepScroll: true }), Number(m[1]) * 1000);
}

/** Same-origin, ordinary navigation that the panel itself renders (not logout or sign-in). */
function ours(url: URL) {
  return url.origin === location.origin && !/^\/(logout|auth|login|api|webhooks|assets)\b/.test(url.pathname);
}

async function navigate(href: string, opts: { method?: string; body?: FormData; replace?: boolean; keepScroll?: boolean } = {}) {
  const url = new URL(href, location.href);
  current?.abort();
  const ctrl = (current = new AbortController());
  clearTimeout(refreshTimer);
  let res: Response;
  try {
    res = await fetch(url, { method: opts.method ?? "GET", body: opts.body, credentials: "same-origin", signal: ctrl.signal, headers: { Accept: "text/html" } });
  } catch (e) {
    if ((e as Error).name === "AbortError") return;
    return fallback(url, opts);
  }
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) return fallback(url, opts);
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  if (ctrl.signal.aborted) return;
  const next = doc.querySelector("main");
  // Another layout (sign-in, an error page) or a failure: let the browser show it for real.
  if (!next || !doc.querySelector(".shell") || res.status >= 500) return fallback(url, opts);

  // The address: where the answer came from (after a redirect), except a POST that answered in place
  // (revealing a value): that page is not one to come back to, so the address stays.
  const final = new URL(res.url || url.href);
  final.hash = url.hash;
  const moved = !opts.method || opts.method === "GET" || res.redirected;
  if (moved && final.href !== location.href) history[opts.replace ? "replaceState" : "pushState"]({ ops: true }, "", final);

  const swapIn = () => {
    unmountPage?.();
    const main = document.querySelector("main")!;
    main.replaceChildren(...[...next.childNodes].map((n) => document.importNode(n, true)));
    document.title = doc.title;
    mountPage();
    if (!opts.keepScroll) scrollTo({ top: 0 });
  };
  const vt = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition;
  if (vt && !matchMedia("(prefers-reduced-motion: reduce)").matches && !opts.keepScroll) vt.call(document, swapIn);
  else swapIn();

  const section = doc.querySelector('.nav [aria-selected="true"]')?.getAttribute("href");
  if (section) dispatchEvent(new CustomEvent("ops:section", { detail: section }));
  scheduleRefresh(doc);
  dispatchEvent(new Event("ops:navigated"));
  // A #form in the address has opened that form (the Edit links); any other #id is scrolled to.
  if (final.hash && !opened.has(final.hash.slice(1))) document.getElementById(final.hash.slice(1))?.scrollIntoView();
}

function fallback(url: URL, opts: { method?: string; body?: FormData }) {
  if (!opts.method || opts.method === "GET") return location.assign(url);
  // A form post that could not go through here: submit it the ordinary way.
  const form = document.createElement("form");
  form.method = "post";
  form.action = url.href;
  for (const [k, v] of opts.body ?? []) if (typeof v === "string") form.append(Object.assign(document.createElement("input"), { type: "hidden", name: k, value: v }));
  document.body.append(form);
  form.submit();
}

function intercept() {
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || a.target || a.hasAttribute("download")) return;
    const url = new URL(a.href);
    if (!ours(url)) return;
    // A link to a spot on this same page stays the browser's.
    if (url.pathname === location.pathname && url.search === location.search && url.hash) return;
    e.preventDefault();
    void navigate(url.href);
  });
  document.addEventListener("submit", (e) => {
    const form = e.target as HTMLFormElement;
    const method = (form.getAttribute("method") ?? "get").toLowerCase();
    const url = new URL(form.action, location.href);
    if (e.defaultPrevented || method !== "post" || !ours(url)) return;
    e.preventDefault();
    const submitter = (e as SubmitEvent).submitter;
    void navigate(url.href, { method: "POST", body: new FormData(form, submitter ?? undefined) });
  });
  // Back and forward: load that page in place (a step that only moves between #anchors stays the browser's).
  let page = location.pathname + location.search;
  addEventListener("popstate", () => {
    if (location.pathname + location.search !== page) void navigate(location.href, { replace: true });
  });
  addEventListener("ops:navigated", () => { page = location.pathname + location.search; });
  history.replaceState({ ops: true }, "", location.href);
}

function start() {
  applyTheme(storedTheme()); // before the first paint (this script blocks rendering)
  // Synchronously: the page waits to paint for this script (blocking="render"), so the components
  // are in place before the first frame and the server's controls never show and then jump.
  const side = document.querySelector<HTMLElement>(".side");
  if (side) mountIslands(collect(side)); // the sidebar is mounted once and stays
  mountPage();
  scheduleRefresh(document);
  intercept();
  document.documentElement.setAttribute("data-glass-ui", "");
  performance.mark("glass-ui");
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
else start();
