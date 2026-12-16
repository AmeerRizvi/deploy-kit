/** @jsxImportSource hono/jsx */
import type { Child } from "hono/jsx";
import { OPS_JS } from "../assets";

// Design: a shadcn/ui admin shell (neutral theme, "inset" sidebar), hand-written so there is no build
// step. The only script is the safe auto-refresh while deploys run (src/assets/ops.js). Calm and static: no animations, colour only where state needs it.
// Server-rendered: tabs are links, dialogs open with #anchors, light/dark follows the system.
const css = `
:root{
  --background:#fff;--foreground:#0a0a0a;--card:#fff;--muted:#f5f5f5;--muted-foreground:#737373;
  --accent:#f5f5f5;--border:#e5e5e5;--input:#e5e5e5;--ring:#a1a1a1;
  --primary:#171717;--primary-foreground:#fafafa;--destructive:#dc2626;
  --sidebar:#fafafa;--sidebar-accent:#f0f0f0;--sidebar-border:#e5e5e5;
  --ok:#16a34a;--run:#2563eb;--link:#2563eb;color-scheme:light;
}
@media (prefers-color-scheme:dark){:root{
  --background:#0a0a0a;--foreground:#fafafa;--card:#171717;--muted:#262626;--muted-foreground:#a1a1a1;
  --accent:#262626;--border:rgba(255,255,255,.1);--input:rgba(255,255,255,.15);--ring:#737373;
  --primary:#e5e5e5;--primary-foreground:#171717;--destructive:#f87171;
  --sidebar:#171717;--sidebar-accent:#262626;--sidebar-border:rgba(255,255,255,.1);
  --ok:#4ade80;--run:#60a5fa;--link:#60a5fa;color-scheme:dark;
}}
*,::before,::after{box-sizing:border-box;border:0 solid var(--border)}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;background:var(--sidebar);color:var(--foreground);
  font:14px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}
p a,.hint a,.empty a,td a.link{color:var(--link)}p a:hover,.hint a:hover,.empty a:hover{text-decoration:underline}
code,.mono,textarea{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.mono{font-size:13px}
code{font-size:12px;background:var(--muted);border-radius:4px;padding:1px 5px}
h1,h2,h3,p{margin:0}
svg{flex:none}

/* ---------- shell: sidebar + inset content ---------- */
.shell{display:flex;min-height:100vh}
.sidebar{position:sticky;top:0;width:256px;height:100vh;flex:none;display:flex;flex-direction:column;padding:8px;background:var(--sidebar)}
.sb-head{padding:8px}
.brand{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px}
.brand:hover{background:var(--sidebar-accent)}
.logo{display:grid;place-items:center;width:32px;height:32px;border-radius:8px;background:var(--primary);color:var(--primary-foreground)}
.logo svg{width:16px;height:16px}
.brand-text{display:flex;flex-direction:column;line-height:1.25}
.brand-text b{font-size:14px;font-weight:600}
.brand-text small{font-size:12px;color:var(--muted-foreground)}
.sb-group{padding:8px}
.sb-label{height:32px;display:flex;align-items:center;padding:0 8px;font-size:12px;font-weight:500;color:var(--muted-foreground)}
.sb-menu{display:flex;flex-direction:column;gap:4px}
.sb-item{display:flex;align-items:center;gap:8px;height:32px;padding:0 8px;border-radius:6px;font-size:14px;color:var(--foreground)}
.sb-item svg{width:16px;height:16px;color:var(--muted-foreground)}
.sb-item:hover{background:var(--sidebar-accent)}
.sb-item[aria-current=page]{background:var(--sidebar-accent);font-weight:500}
.sb-item[aria-current=page] svg{color:var(--foreground)}
.sb-foot{margin-top:auto;padding:8px}
.user{display:flex;align-items:center;gap:8px;padding:8px;border-radius:8px}
.avatar{display:grid;place-items:center;width:32px;height:32px;flex:none;border-radius:8px;background:var(--muted);font-size:13px;font-weight:600;text-transform:uppercase}
.user .who{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.25}
.user .who b{font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.user .who small{font-size:12px;color:var(--muted-foreground)}
.user form{display:flex;margin:0}
.inset{flex:1;min-width:0;margin:8px 8px 8px 0;border-radius:12px;background:var(--background);border-width:1px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.topbar{display:flex;align-items:center;gap:8px;height:56px;padding:0 24px;border-bottom-width:1px}
main{max-width:1200px;margin:0 auto;padding:24px 24px 64px}
@media (max-width:860px){
  .shell{flex-direction:column}
  .sidebar{position:static;width:auto;height:auto;flex-direction:row;align-items:center;gap:4px;padding:8px}
  .sb-head,.sb-group,.sb-foot{padding:0}.sb-label,.brand-text,.user .who{display:none}
  .sb-group{flex:1;overflow-x:auto}.sb-menu{flex-direction:row}.sb-foot{margin:0}.user{padding:0}
  .inset{margin:0 8px 8px}.topbar{padding:0 16px}main{padding:20px 16px 48px}
}

/* ---------- breadcrumb + page heading ---------- */
.crumbs{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:14px;color:var(--muted-foreground)}
.crumbs a:hover{color:var(--foreground)}
.crumbs .sep{width:14px;height:14px}
.crumbs [aria-current=page]{color:var(--foreground)}
.head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:24px}
h1{font-size:24px;line-height:1.2;font-weight:600;letter-spacing:-.025em}
h2{font-size:16px;line-height:1.3;font-weight:600}
.sub{margin-top:4px;color:var(--muted-foreground);font-size:14px}
.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.section-title{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:32px 0 16px}

/* ---------- cards ---------- */
.card{background:var(--card);border-width:1px;border-radius:12px;box-shadow:0 1px 2px rgba(0,0,0,.05);margin-bottom:16px}
.card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:20px 24px}
.card-head .sub{margin-top:4px}
.card-head+.card-body{padding-top:0}
.card-body{padding:20px 24px}
.card-foot{display:flex;justify-content:flex-end;gap:8px;padding:16px 24px;border-top-width:1px}

/* stat cards (dashboard row) */
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:16px;margin-bottom:24px}
.stat{background:var(--card);border-width:1px;border-radius:12px;box-shadow:0 1px 2px rgba(0,0,0,.05);padding:20px 24px}
.stat span{display:block;font-size:14px;font-weight:500;color:var(--muted-foreground)}
.stat b{display:block;margin-top:6px;font-size:28px;line-height:1.1;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.stat.bad b{color:var(--destructive)}

/* empty state */
.empty{padding:48px 16px;text-align:center;color:var(--muted-foreground);font-size:14px}
.empty b{display:block;margin-bottom:4px;color:var(--foreground);font-size:16px;font-weight:600}
.empty .btn{margin-top:16px}

/* ---------- table ---------- */
.table-scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;vertical-align:middle;border-bottom-width:1px}
th{height:40px;padding:0 12px;font-weight:500;color:var(--muted-foreground);white-space:nowrap}
td{padding:10px 12px}
th:first-child,td:first-child{padding-left:24px}th:last-child,td:last-child{padding-right:24px}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover td{background:color-mix(in srgb,var(--muted) 50%,transparent)}
td .muted{font-size:13px}
.right{text-align:right}
/* a row that opens its app: the name link covers the row; other links stay on top */
tr.row-link{position:relative;cursor:pointer}
tr.row-link a.stretch::after{content:"";position:absolute;inset:0}
tr.row-link a:not(.stretch){position:relative;z-index:1}
tr.row-link a.stretch:hover b{text-decoration:underline}
.chev{width:16px;height:16px;vertical-align:middle}

/* ---------- buttons ---------- */
.btn,button{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:36px;padding:0 16px;flex-shrink:0;
  font:inherit;font-size:14px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;user-select:none;
  border-radius:6px;border-width:1px;border-color:var(--border);background:var(--background);color:var(--foreground);box-shadow:0 1px 2px rgba(0,0,0,.05)}
.btn:hover,button:hover{background:var(--accent)}
.btn:focus-visible,button:focus-visible,.sb-item:focus-visible,.tabs a:focus-visible,a:focus-visible{outline:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--ring) 50%,transparent)}
button:disabled{opacity:.5;pointer-events:none}
.btn.primary,button.primary{background:var(--primary);color:var(--primary-foreground);border-color:transparent}
.btn.primary:hover,button.primary:hover{background:color-mix(in srgb,var(--primary) 90%,transparent)}
.btn.destructive,button.destructive{background:var(--destructive);color:#fff;border-color:transparent}
.btn.destructive:hover,button.destructive:hover{background:color-mix(in srgb,var(--destructive) 90%,transparent)}
.btn.ghost,button.ghost{border-color:transparent;background:transparent;box-shadow:none}
.btn.ghost:hover,button.ghost:hover{background:var(--accent)}
.btn.sm,button.sm{height:32px;padding:0 12px;gap:6px;font-size:13px}
.btn.icon,button.icon{width:32px;height:32px;padding:0}
.btn svg,button svg{width:16px;height:16px}
button.link,button.danger{height:auto;padding:0;border:0;background:none;box-shadow:none;color:var(--link);font-weight:500}
button.danger{color:var(--destructive)}
button.link:hover,button.danger:hover{background:none;text-decoration:underline}
form.inline{display:inline}
.btn-group{display:inline-flex}
.btn-group .btn{border-radius:0;margin-left:-1px}
.btn-group .btn:first-child{border-radius:6px 0 0 6px;margin-left:0}.btn-group .btn:last-child{border-radius:0 6px 6px 0}

/* ---------- forms ---------- */
label{display:block;margin-bottom:8px;font-size:14px;font-weight:500;line-height:1}
.field{margin-bottom:16px}
.fields{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:0 16px}
.hint{margin-top:8px;color:var(--muted-foreground);font-size:13px}
input,textarea,select{width:100%;height:36px;padding:4px 12px;font:inherit;font-size:14px;color:var(--foreground);
  background:transparent;border-width:1px;border-color:var(--input);border-radius:6px;box-shadow:0 1px 2px rgba(0,0,0,.05);outline:none}
input.mono,textarea{font-size:13px}
textarea{height:auto;min-height:96px;padding:8px 12px;line-height:1.5;resize:vertical}
input:focus,textarea:focus,select:focus{border-color:var(--ring);box-shadow:0 0 0 3px color-mix(in srgb,var(--ring) 50%,transparent)}
input[readonly]{background:var(--muted);color:var(--muted-foreground)}
input::placeholder,textarea::placeholder{color:var(--muted-foreground)}
select{appearance:none;-webkit-appearance:none;padding-right:32px;cursor:pointer;
  background-image:linear-gradient(45deg,transparent 50%,var(--muted-foreground) 50%),linear-gradient(135deg,var(--muted-foreground) 50%,transparent 50%);
  background-position:calc(100% - 17px) 55%,calc(100% - 12px) 55%;background-size:5px 5px;background-repeat:no-repeat}
select option{background:var(--card);color:var(--foreground)}

/* ---------- tabs (links) ---------- */
.tabs{display:inline-flex;align-items:center;height:36px;padding:3px;border-radius:8px;background:var(--muted);max-width:100%;overflow-x:auto}
.tabs a{display:inline-flex;align-items:center;height:100%;padding:0 12px;border-radius:6px;font-size:14px;font-weight:500;color:var(--muted-foreground);white-space:nowrap}
.tabs a:hover{color:var(--foreground)}
.tabs a[aria-selected=true]{background:var(--background);color:var(--foreground);box-shadow:0 1px 2px rgba(0,0,0,.08)}

/* ---------- dialog: opened by a link to #id, closed by any link to # ---------- */
.dialog{display:none;position:fixed;inset:0;z-index:50;place-items:center;padding:16px;overflow-y:auto}
.dialog:target{display:grid}
.dialog-overlay{position:fixed;inset:0;background:rgba(0,0,0,.5)}
.dialog-content{position:relative;width:min(512px,100%);background:var(--background);border-width:1px;border-radius:10px;padding:24px;box-shadow:0 10px 30px rgba(0,0,0,.15)}
.dialog-content.wide{width:min(720px,100%)}
.dialog-content h2{font-size:18px}
.dialog-close{position:absolute;top:14px;right:14px;opacity:.7}.dialog-close:hover{opacity:1}
.dialog-body{margin-top:20px}
.dialog-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:8px}
@media (max-width:640px){.dialog-foot{flex-direction:column-reverse}.dialog-foot>*{width:100%}}

/* ---------- badges + status ---------- */
.pill{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;margin-right:4px;border-radius:6px;border-width:1px;
  font-size:12px;font-weight:500;color:var(--foreground);background:var(--background);white-space:nowrap;vertical-align:middle}
a.pill:hover{background:var(--accent)}
.pill.secondary{background:var(--muted);border-color:transparent}
.st{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:6px;border-width:1px;font-size:12px;font-weight:500;white-space:nowrap;color:var(--muted-foreground)}
.st::before{content:"";width:6px;height:6px;border-radius:99px;background:currentColor}
.st.success{color:var(--ok);border-color:color-mix(in srgb,var(--ok) 30%,transparent);background:color-mix(in srgb,var(--ok) 8%,transparent)}
.st.failure,.st.dispatch_failed,.st.lost,.st.cancelled,.st.timed_out,.st.startup_failure{color:var(--destructive);border-color:color-mix(in srgb,var(--destructive) 30%,transparent);background:color-mix(in srgb,var(--destructive) 8%,transparent)}
.st.active{color:var(--run);border-color:color-mix(in srgb,var(--run) 30%,transparent);background:color-mix(in srgb,var(--run) 8%,transparent)}
.st.none{border-color:transparent;padding:0}
.st.stuck{color:var(--destructive);border-color:color-mix(in srgb,var(--destructive) 30%,transparent);background:color-mix(in srgb,var(--destructive) 8%,transparent)}

/* ---------- alerts ---------- */
.flash,.notice{display:flex;gap:10px;align-items:flex-start;padding:12px 16px;margin-bottom:16px;border-width:1px;border-radius:8px;font-size:14px;background:var(--card)}
.flash svg,.notice svg{width:16px;height:16px;margin-top:2px}
.flash.ok svg{color:var(--ok)}
.flash.err{color:var(--destructive);border-color:color-mix(in srgb,var(--destructive) 35%,transparent)}
.flash b{font-weight:600}.flash .actions{margin-top:12px}
.reasons{margin:8px 0 0;padding-left:18px;color:var(--foreground)}.reasons li{margin:2px 0}
.notice{color:var(--muted-foreground)}

.reveal{word-break:break-all;white-space:pre-wrap;background:var(--muted);border-radius:6px;padding:6px 8px}
.masked{color:var(--muted-foreground);letter-spacing:2px;margin-right:8px}
.muted{color:var(--muted-foreground)}.nowrap{white-space:nowrap}
.danger-text{color:var(--destructive)}
`;

const svg = (d: Child) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{d}</svg>;

const icons = {
  projects: svg(<><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>),
  servers: svg(<><rect x="2" y="2" width="20" height="8" rx="2" /><rect x="2" y="14" width="20" height="8" rx="2" /><path d="M6 6h.01M6 18h.01" /></>),
  devices: svg(<><rect x="4" y="4" width="16" height="12" rx="2" /><path d="M2 20h20" /></>),
  audit: svg(<><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" /><path d="M14 2v4a2 2 0 0 0 2 2h4M10 13H8M16 17H8M16 13h-2" /></>),
};
const logo = svg(<path d="m12 2 9 5v10l-9 5-9-5V7z M12 22V12 M21 7l-9 5-9-5" />);
const logoutIcon = svg(<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />);
const chevron = <svg class="sep" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>;
const closeIcon = svg(<path d="M18 6 6 18M6 6l12 12" />);
const checkIcon = svg(<><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></>);
const alertIcon = svg(<><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></>);
const infoIcon = svg(<><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></>);
const downloadIcon = svg(<><path d="M12 3v12m-5-5 5 5 5-5M5 16v5h14v-5" /></>);

export function DownloadMacButton() {
  return <a class="btn" href="/download/mac">{downloadIcon}Download Ops for Mac</a>;
}

export function LoginPage() {
  return <html lang="en">
    <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Sign in · Ops</title><style dangerouslySetInnerHTML={{ __html: css }} /></head>
    <body><main style="max-width:480px;padding-top:12vh">
      <div class="card"><div class="card-body">
        <h1>Ops</h1><p class="sub">Your projects, servers, and deployments.</p>
        <div class="actions" style="margin-top:24px"><a class="btn primary" href="/auth/github">Sign in with GitHub</a></div>
        <hr style="border-top-width:1px;margin:24px 0" />
        <h2>Ops for Mac</h2><p class="sub">Manage your infrastructure from your Mac.</p>
        <div class="actions" style="margin-top:16px"><DownloadMacButton /></div>
        <p class="hint">Apple Silicon · macOS 14 or later. <a href="/download">Version and release notes</a></p>
      </div></div>
    </main></body>
  </html>;
}

export type Nav = keyof typeof icons;

/** refresh: a URL to reload every 5 s (used while deploys run), without one-off ?ok=/?err= messages. */
/** refreshEvery: seconds between reloads (5 while something runs, slower when it is only stuck). */
export function Layout(props: { title: string; user: string; children: Child; refresh?: string | false; refreshEvery?: number; nav?: Nav; crumbs?: [string, string][] }) {
  const every = props.refreshEvery ?? 5;
  const nav = props.nav ?? "projects";
  const item = (key: Nav, href: string, label: string) => (
    <a class="sb-item" href={href} aria-current={nav === key ? "page" : undefined}>{icons[key]}<span>{label}</span></a>
  );
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        {/* With JavaScript the page reloads only when no dialog is open and nothing is being typed. */}
        {props.refresh && <noscript><meta http-equiv="refresh" content={`${every};url=${props.refresh}`} /></noscript>}
        {props.refresh && <meta name="ops-refresh" content={`${every};url=${props.refresh}`} />}
        <title>{props.title} · Ops</title>
        <style dangerouslySetInnerHTML={{ __html: css }} />
        {/* On every page: the last refresh lands on a page with nothing running, and it restores the scroll. */}
        <script src={OPS_JS} defer></script>
      </head>
      <body>
        <div class="shell">
          <aside class="sidebar">
            <div class="sb-head">
              <a href="/" class="brand"><span class="logo">{logo}</span><span class="brand-text"><b>Ops</b><small>Deploy control</small></span></a>
            </div>
            <div class="sb-group">
              <div class="sb-label">Platform</div>
              <nav class="sb-menu" aria-label="Sections">
                {item("projects", "/", "Projects")}
                {item("servers", "/servers", "Servers")}
                {item("devices", "/devices", "Macs")}
                {item("audit", "/audit", "Audit log")}
              </nav>
            </div>
            <div class="sb-foot">
              <a class="sb-item" href="/download/mac">{downloadIcon}<span>Download Ops for Mac</span></a>
              <div class="user">
                <span class="avatar" aria-hidden="true">{props.user.slice(0, 1)}</span>
                <span class="who"><b>{props.user}</b><small>GitHub</small></span>
                <form method="post" action="/logout"><button class="ghost icon" title="Log out" aria-label="Log out">{logoutIcon}</button></form>
              </div>
            </div>
          </aside>
          <div class="inset">
            <header class="topbar">
              <nav class="crumbs" aria-label="Breadcrumb">
                {(props.crumbs ?? []).map(([label, href]) => <><a href={href}>{label}</a>{chevron}</>)}
                <span aria-current="page">{props.title}</span>
              </nav>
            </header>
            <main>{props.children}</main>
          </div>
        </div>
      </body>
    </html>
  );
}

/** One tab of a link-based tab list (environments). */
export function Tab(props: { href: string; selected: boolean; children: Child }) {
  return <a href={props.href} role="tab" aria-selected={props.selected ? "true" : "false"} aria-current={props.selected ? "page" : undefined}>{props.children}</a>;
}

/** Related secondary actions as one joined row of outline buttons. */
export function Group(props: { label: string; items: [Child, string, boolean?][] }) {
  return (
    <div class="btn-group" role="group" aria-label={props.label}>
      {props.items.map(([label, href, external]) => (
        <a class="btn" href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{label}</a>
      ))}
    </div>
  );
}

/** Page title block: title, description, and actions on the right. Breadcrumbs live in the top bar. */
export function PageHead(props: { title: Child; sub?: Child; children?: Child }) {
  return (
    <div class="head">
      <div>
        <h1>{props.title}</h1>
        {props.sub && <p class="sub">{props.sub}</p>}
      </div>
      {props.children && <div class="actions">{props.children}</div>}
    </div>
  );
}

/** A card with a title row (and optional actions on the right). */
export function Card(props: { title?: Child; sub?: Child; actions?: Child; children?: Child; flush?: boolean; id?: string; foot?: Child }) {
  return (
    <section class="card" id={props.id}>
      {props.title && (
        <div class="card-head">
          <div><h2>{props.title}</h2>{props.sub && <p class="sub">{props.sub}</p>}</div>
          {props.actions && <div class="actions">{props.actions}</div>}
        </div>
      )}
      {props.flush ? props.children : <div class="card-body">{props.children}</div>}
      {props.foot && <div class="card-foot">{props.foot}</div>}
    </section>
  );
}

/**
 * A dialog holding one form. Open it with a link to `#${id}`; it closes with ✕, the overlay, or Cancel.
 * `action` posts the form; `submit` labels the primary button.
 */
export function Sheet(props: { id: string; title: Child; sub?: Child; action: string; submit: string; wide?: boolean; destructive?: boolean; children?: Child }) {
  return (
    <div class="dialog" id={props.id} role="dialog" aria-modal="true" aria-labelledby={`${props.id}-title`}>
      <a class="dialog-overlay" href="#" aria-label="Close" tabindex={-1}></a>
      <section class={`dialog-content${props.wide ? " wide" : ""}`}>
        <h2 id={`${props.id}-title`}>{props.title}</h2>
        {props.sub && <p class="sub">{props.sub}</p>}
        <a class="btn ghost icon dialog-close" href="#" aria-label="Close">{closeIcon}</a>
        <form method="post" action={props.action}>
          {props.children && <div class="dialog-body">{props.children}</div>}
          <div class="dialog-foot"><a class="btn" href="#">Cancel</a><button class={props.destructive ? "destructive" : "primary"}>{props.submit}</button></div>
        </form>
      </section>
    </div>
  );
}

/** Empty state with one clear next step. */
export function Empty(props: { title: Child; children?: Child; cta?: [string, string] }) {
  return <div class="empty"><b>{props.title}</b>{props.children}{props.cta && <div><a class="btn primary" href={props.cta[1]}>{props.cta[0]}</a></div>}</div>;
}

/** A row of stat cards. tone "bad" colours the number. */
export function Stats(props: { items: { label: Child; value: Child; tone?: "ok" | "bad" | "run" }[] }) {
  return (
    <div class="stats">
      {props.items.map((s) => <div class={`stat ${s.tone ?? ""}`}><span>{s.label}</span><b>{s.value}</b></div>)}
    </div>
  );
}

export function Flash(props: { ok?: string; err?: string }) {
  return (
    <>
      {props.ok && <div class="flash ok" role="status">{checkIcon}<span>{props.ok}</span></div>}
      {props.err && <div class="flash err" role="alert">{alertIcon}<span>{props.err}</span></div>}
    </>
  );
}

export function Notice(props: { children: Child }) {
  return <div class="notice">{infoIcon}<span>{props.children}</span></div>;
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
