import { readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Hono } from "hono";
import { compile } from "tailwindcss";

/**
 * The panel's only script and stylesheet: Liquid Glass components rendered over the server-rendered
 * pages (client/glass.tsx), and the Tailwind utilities those components are styled with. Both are
 * built in-process from local sources on first request (and again when client/ changes); nothing is
 * fetched at runtime.
 */
export const GLASS_JS = "/assets/glass.js";
export const GLASS_CSS = "/assets/glass.css";

/** Cascade layers, in order. The panel's own CSS sits under the components' utilities. */
export const LAYERS = "@layer theme, base, components, panel, utilities;";

const CLIENT = join(import.meta.dir, "../client");
type Asset = { body: string; etag: string; type: string };
let built: Promise<{ js: Asset; css: Asset }> | null = null;
let builtAt = 0;

const sources = () => readdirSync(CLIENT, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f)).map((f) => join(CLIENT, f));
const asset = (body: string, type: string): Asset => ({ body, type, etag: `"${Bun.hash(body).toString(36)}"` });

async function buildJs(): Promise<string> {
  const out = await Bun.build({
    entrypoints: [join(CLIENT, "glass.tsx")],
    target: "browser",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!out.success) throw new AggregateError(out.logs, "client bundle failed to build");
  return out.outputs[0]!.text();
}

/** Tailwind v4 theme + utilities (no preflight: the panel keeps its own base), for the classes the client uses. */
async function buildCss(): Promise<string> {
  // `dark:` follows the panel's theme switch (data-theme on <html>), and the system setting when it is "system".
  const darkVariant = `@custom-variant dark {
  &:where([data-theme=dark], [data-theme=dark] *) { @slot; }
  @media (prefers-color-scheme: dark) { &:where(:root:not([data-theme=light]), :root:not([data-theme=light]) *) { @slot; } }
}`;
  const compiler = await compile(`${LAYERS}\n@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);\n${darkVariant}`, {
    base: CLIENT,
    loadStylesheet: async (id: string, base: string) => {
      const path = Bun.resolveSync(id, base);
      return { path, base: dirname(path), content: await Bun.file(path).text() };
    },
  });
  // Every token in the client sources is a candidate; Tailwind ignores the ones that are not classes.
  const candidates = new Set<string>();
  for (const file of sources()) for (const t of (await Bun.file(file).text()).split(/[\s'"`{}]+/)) if (t) candidates.add(t);
  return compiler.build([...candidates]);
}

function build() {
  const changed = Math.max(...sources().map((f) => statSync(f).mtimeMs));
  if (changed > builtAt) built = null;
  builtAt = changed;
  built ??= Promise.all([buildJs(), buildCss()])
    .then(([js, css]) => ({ js: asset(js, "text/javascript; charset=utf-8"), css: asset(css, "text/css; charset=utf-8") }))
    .catch((e) => {
      built = null; // try again next time rather than serving a broken bundle forever
      throw e;
    });
  return built;
}

export function clientRoutes(app: Hono) {
  const serve = (pick: (b: { js: Asset; css: Asset }) => Asset) => async (c: any) => {
    const a = pick(await build());
    c.header("ETag", a.etag);
    c.header("Cache-Control", "no-cache");
    if (c.req.header("if-none-match") === a.etag) return c.body(null, 304);
    return c.body(a.body, 200, { "Content-Type": a.type });
  };
  app.get(GLASS_JS, serve((b) => b.js));
  app.get(GLASS_CSS, serve((b) => b.css));
}
