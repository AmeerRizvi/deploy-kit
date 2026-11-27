/** @jsxImportSource hono/jsx */
import type { Child } from "hono/jsx";

const css = `
:root{--bg:#fafafa;--fg:#18181b;--muted:#71717a;--line:#e4e4e7;--card:#fff;--accent:#2563eb;--bad:#dc2626;--ok:#16a34a}
@media (prefers-color-scheme:dark){:root{--bg:#0b0b0d;--fg:#e4e4e7;--muted:#a1a1aa;--line:#27272a;--card:#141417;--accent:#60a5fa;--bad:#f87171;--ok:#4ade80}}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 ui-sans-serif,system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--fg)}
header{display:flex;align-items:center;gap:20px;padding:12px 24px;border-bottom:1px solid var(--line);background:var(--card)}
header b{font-size:15px}header nav{display:flex;gap:14px;flex:1}header a{color:var(--muted);text-decoration:none}header a:hover{color:var(--fg)}
main{max-width:1040px;margin:0 auto;padding:24px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0 0 12px}
.sub{color:var(--muted);margin:0 0 20px}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin-bottom:16px}
.project-heading{display:flex;justify-content:space-between;gap:16px;align-items:center;flex-wrap:wrap}.project-heading .sub{margin-bottom:12px}.table-scroll{overflow-x:auto}.table-scroll table{min-width:820px}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:500;font-size:12px}tr:last-child td{border-bottom:0}
code,.mono,textarea{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}
input,textarea,select{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:6px 8px;width:100%}
textarea{min-height:80px;resize:vertical}label{display:block;color:var(--muted);font-size:12px;margin:8px 0 4px}
button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:6px;padding:6px 12px;cursor:pointer}
button:disabled{opacity:.45;cursor:not-allowed}button.primary{background:var(--accent);border-color:var(--accent);color:#fff}button.link{border:0;background:none;padding:0;color:var(--accent)}
button.danger{border:0;background:none;padding:0;color:var(--bad)}.row{display:flex;gap:12px;align-items:end}.row>*{flex:1}.row>.fit{flex:0}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media (max-width:760px){.grid2{grid-template-columns:1fr}}
.tabs{display:flex;gap:4px;margin-bottom:16px;flex-wrap:wrap}.tabs a{padding:6px 12px;border-radius:6px;text-decoration:none;color:var(--muted);border:1px solid transparent}
.tabs a.on{color:var(--fg);border-color:var(--line);background:var(--card)}.pill{display:inline-block;padding:1px 8px;border-radius:99px;border:1px solid var(--line);font-size:12px;color:var(--muted);margin-right:4px}
.flash{padding:10px 12px;border-radius:8px;margin-bottom:16px;border:1px solid}.flash.ok{border-color:var(--ok);color:var(--ok)}.flash.err{border-color:var(--bad);color:var(--bad)}
.reveal{word-break:break-all;white-space:pre-wrap;background:var(--bg);border:1px dashed var(--line);border-radius:6px;padding:6px 8px;margin-top:4px}
.muted{color:var(--muted)}.st{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;border:1px solid}.st.success{color:var(--ok);border-color:var(--ok)}.st.failure,.st.dispatch_failed,.st.lost,.st.cancelled,.st.timed_out{color:var(--bad);border-color:var(--bad)}.st.active{color:var(--accent);border-color:var(--accent)}.st.none{color:var(--muted);border-color:var(--line)}a{color:var(--accent)}form.inline{display:inline}
`;

/** refresh: a URL to reload every 5 s (used while deploys run), without one-off ?ok=/?err= messages. */
export function Layout(props: { title: string; user: string; children: Child; refresh?: string | false }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {props.refresh && <meta http-equiv="refresh" content={`5;url=${props.refresh}`} />}
        <title>{props.title} · Deploy panel</title>
        <style>{css}</style>
      </head>
      <body>
        <header>
          <b>Deploy panel</b>
          <nav>
            <a href="/">Projects</a>
            <a href="/servers">Servers</a>
            <a href="/audit">Audit</a>
          </nav>
          <span class="muted">{props.user}</span>
          <form method="post" action="/logout" class="inline"><button class="link">Log out</button></form>
        </header>
        <main>{props.children}</main>
      </body>
    </html>
  );
}

export function Flash(props: { ok?: string; err?: string }) {
  return (
    <>
      {props.ok && <div class="flash ok">{props.ok}</div>}
      {props.err && <div class="flash err">{props.err}</div>}
    </>
  );
}

export const when = (d: Date) => new Date(d).toISOString().replace("T", " ").slice(0, 16) + " UTC";
export const back = (path: string, kind: "ok" | "err", msg: string) => `${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`;


/** Turn UserErrors from a POST into a redirect back with the message. */
export const guard = (fallback: (c: any) => string, fn: (c: any) => Promise<Response>, safe: (e: unknown) => boolean) => async (c: any) => {
  try {
    return await fn(c);
  } catch (e) {
    if (safe(e)) return c.redirect(back(fallback(c), "err", (e as Error).message));
    throw e;
  }
};
