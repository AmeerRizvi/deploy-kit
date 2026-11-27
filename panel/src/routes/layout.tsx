/** @jsxImportSource hono/jsx */
import type { Child } from "hono/jsx";
import { GLASS_CSS, GLASS_JS, LAYERS } from "../client-bundle";

// Design: Liquid Glass on a quiet, neutral page. One ink colour, one accent (links and focus only),
// status colours only where they carry meaning. Glass hosts follow the library's own components
// (GlassCard, GlassButton, GlassButtonGroup, GlassTabs/GlassLens): the CSS here is their look
// before the WebGL glass draws, and the permanent look without WebGL2 or JavaScript.
// Server-rendered: disclosures use <details>, tabs are links, sheets open with #anchors.
const css = `
${LAYERS}
/* Page-to-page navigation as a view transition: the sidebar keeps its place; only the content changes. */
@view-transition{navigation:auto}
.side{view-transition-name:sidebar}
main{view-transition-name:content}
/* The new page's glass draws a frame or two after it appears: hold the old sidebar (already showing the
   new selection, its lens having travelled there) over it until then, and cut over when the glass is in. */
::view-transition-group(sidebar){animation:none}
::view-transition-old(sidebar){animation:vt-hold .24s step-end both}
::view-transition-new(sidebar){animation:vt-show .24s step-end both}
@keyframes vt-hold{to{opacity:0}}
@keyframes vt-show{from{opacity:0}to{opacity:1}}
::view-transition-old(content),::view-transition-new(content){animation-duration:.2s}
/* In-page navigation (data-glass-ui): only the content takes part, the rest of the page stays live, so the
   sidebar's lens keeps sliding while the next page comes in. */
html[data-glass-ui]{view-transition-name:none}
html[data-glass-ui] .side{view-transition-name:none}
@media (prefers-reduced-motion:reduce){@view-transition{navigation:none}}
@layer panel{
:root{
  --bg:#f4f4f5;--fg:#09090b;--muted:#71717a;--faint:#a1a1aa;--line:rgba(9,9,11,.08);--line-strong:rgba(9,9,11,.14);
  --subtle:rgba(9,9,11,.04);--surface:#fff;
  --ink:#18181b;--ink-fg:#fafafa;--link:#2563eb;--ring:0 0 0 3px rgba(37,99,235,.25);
  --ok:#16a34a;--bad:#dc2626;--run:#2563eb;
  --grid:rgba(9,9,11,.045);
  --glass-fill:rgba(255,255,255,.7);--glass-edge:rgba(255,255,255,.6);
  --card-shadow:0 16.5px 36px rgba(0,0,0,.08),0 26.4px 55.9px rgba(0,0,0,.08);
  --highlight:#fff;
  --btn-border:rgba(0,0,0,.1);--btn-bg:rgba(255,255,255,.6);--btn-fg:#171717;--track:rgba(0,0,0,.05);color-scheme:light;
}
:root[data-theme=dark]{
  --bg:#09090b;--fg:#fafafa;--muted:#a1a1aa;--faint:#71717a;--line:rgba(255,255,255,.08);--line-strong:rgba(255,255,255,.14);
  --subtle:rgba(255,255,255,.05);--surface:#18181b;
  --ink:#fafafa;--ink-fg:#09090b;--link:#60a5fa;--ring:0 0 0 3px rgba(96,165,250,.3);
  --ok:#4ade80;--bad:#f87171;--run:#60a5fa;
  --grid:rgba(255,255,255,.05);
  --glass-fill:rgba(0,0,0,.7);--glass-edge:rgba(255,255,255,.25);
  --highlight:#3f3f46;
--btn-border:rgba(255,255,255,.15);--btn-bg:rgba(255,255,255,.1);--btn-fg:#fff;--track:rgba(255,255,255,.08);color-scheme:dark;}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){
  --bg:#09090b;--fg:#fafafa;--muted:#a1a1aa;--faint:#71717a;--line:rgba(255,255,255,.08);--line-strong:rgba(255,255,255,.14);
  --subtle:rgba(255,255,255,.05);--surface:#18181b;
  --ink:#fafafa;--ink-fg:#09090b;--link:#60a5fa;--ring:0 0 0 3px rgba(96,165,250,.3);
  --ok:#4ade80;--bad:#f87171;--run:#60a5fa;
  --grid:rgba(255,255,255,.05);
  --glass-fill:rgba(0,0,0,.7);--glass-edge:rgba(255,255,255,.25);
  --highlight:#3f3f46;
--btn-border:rgba(255,255,255,.15);--btn-bg:rgba(255,255,255,.1);--btn-fg:#fff;--track:rgba(255,255,255,.08);color-scheme:dark;}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;background:var(--bg)}
body{margin:0;min-height:100vh;position:relative;z-index:0;font:14px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg);-webkit-font-smoothing:antialiased;background:transparent}
/* the page the glass bends: a plain field with a fine grid (real elements, so the glass can paint them) */
.backdrop{position:fixed;inset:0;z-index:-2;pointer-events:none;background:var(--bg)}
.backdrop-grid{position:fixed;inset:0;z-index:-1;pointer-events:none;
  background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);background-size:32px 32px}
a{color:var(--link);text-decoration:none}a:hover{text-decoration:underline}
[data-island] a{color:inherit}[data-island] a:hover{text-decoration:none}
code,.mono,textarea{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
code{background:var(--subtle);border:1px solid var(--line);border-radius:6px;padding:0 5px}
::selection{background:rgba(37,99,235,.2)}

/* GlassCard (cards, sidebar, tiles, sheets): 28px corners, 70% tint, 5px frost, white rim line */
.card,.side,.stat{position:relative;isolation:isolate;border-radius:28px;border:1px solid var(--glass-edge);background:var(--glass-fill);
  -webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px);box-shadow:var(--card-shadow)}
/* text follows the tone the glass ends up (the library sets data-glass-tone), as its components do */
[data-glass-host][data-glass-tone=light]:not(.primary){color:#171717}
[data-glass-host][data-glass-tone=dark]:not(.primary){color:#fff}

/* shell */
.shell{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:100vh}
.side{position:sticky;top:16px;margin:16px 0 16px 16px;height:calc(100vh - 32px);display:flex;flex-direction:column;gap:2px;padding:18px 12px;z-index:2}
.brand{display:flex;align-items:center;gap:10px;padding:2px 10px 20px;font-weight:600;font-size:15px;letter-spacing:-.01em;color:inherit}
.brand:hover{text-decoration:none}
.brand i{display:grid;place-items:center;width:28px;height:28px;border-radius:9px;font-style:normal;font-size:13px;background:var(--ink);color:var(--ink-fg)}
.brand small{display:block;font-size:11.5px;font-weight:500;color:var(--muted);letter-spacing:0}
.nav-label{padding:8px 12px 6px;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}
.theme-switch{margin-top:auto;padding:0 6px 10px}.theme-switch:empty{display:none}.theme-switch:empty+.me{margin-top:auto}
.side .me{display:flex;align-items:center;gap:10px;padding:8px 6px 0 8px}
.me .who{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.3}
.me .who b{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.me .who small{font-size:11.5px;color:var(--muted)}
.me form{display:flex;margin:0}
.avatar{display:grid;place-items:center;width:30px;height:30px;border-radius:99px;flex:none;font-size:12px;font-weight:600;text-transform:uppercase;background:var(--ink);color:var(--ink-fg)}
main{width:100%;max-width:1160px;margin:0 auto;padding:44px 40px 72px}
@media (max-width:860px){
  .shell{grid-template-columns:minmax(0,1fr)}
  .side{position:sticky;top:8px;margin:8px;height:auto;flex-direction:row;align-items:center;padding:8px 10px;border-radius:24px}
  .brand{padding:0 6px 0 2px}.brand>span,.nav-label{display:none}
  .nav{flex-direction:row!important;overflow-x:auto;min-width:0;flex:1}
  .side .me{margin:0;padding:0}.me .who,.side .me form{display:none}
  .head{align-items:flex-start}
  main{padding:22px 14px 56px}
  .stats{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:10px!important}.stat{padding:14px 16px!important;border-radius:22px!important}.stat b{font-size:24px!important}
  h1{font-size:26px!important}
}

/* page header */
.crumbs{display:flex;gap:6px;align-items:center;color:var(--muted);font-size:13px;margin-bottom:8px}
.crumbs a{color:var(--muted)}.crumbs a:hover{color:var(--fg);text-decoration:none}
.head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:28px}
h1{font-size:30px;line-height:1.15;letter-spacing:-.025em;margin:0;font-weight:650}
h2{font-size:15px;margin:0;font-weight:600;letter-spacing:-.01em}
h3{font-size:13px;margin:0 0 8px;font-weight:600}
.sub{color:var(--muted);margin:6px 0 0}
.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.section-title{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:40px 0 14px}

/* overview tiles: small GlassCards; colour only when a number needs attention */
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-bottom:28px}
.stat{padding:18px 20px}
.stat span{font-size:12.5px;color:var(--muted);font-weight:500}
.stat b{display:block;font-size:30px;line-height:1.1;font-weight:650;letter-spacing:-.03em;margin-top:8px;font-variant-numeric:tabular-nums}
.stat.bad b{color:var(--bad)}

/* cards */
.card{margin-bottom:20px}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:18px 22px;border-bottom:1px solid var(--line)}
.card-head .sub{margin:2px 0 0;font-size:13px}
.card-body{padding:22px}
.card-foot{padding:14px 22px;border-top:1px solid var(--line);display:flex;justify-content:flex-end;gap:8px}
.empty{padding:44px 16px;text-align:center;color:var(--muted)}
.empty b{display:block;color:var(--fg);font-size:15px;font-weight:600;margin-bottom:4px}
.empty .btn{margin-top:16px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:20px}@media (max-width:860px){.grid2{grid-template-columns:1fr}}

/* tables: the card has no overflow clip (it would cut the glass), so the scroller rounds itself */
.table-scroll{overflow-x:auto;border-radius:0 0 27px 27px}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:12px 22px;border-bottom:1px solid var(--line);vertical-align:middle}
th{color:var(--muted);font-weight:500;font-size:12px;white-space:nowrap}
tbody tr:hover td{background:var(--subtle)}
tr:last-child td{border-bottom:0}
td .muted{font-size:12.5px}
td.right,th.right{text-align:right}

/* forms */
label:is(:not([data-island] *),[data-popover-form] *){display:block;font-size:14px;font-weight:500;margin:0 0 8px}
.hint{color:var(--muted);font-size:12.5px;margin:6px 0 0}
.field{margin-bottom:18px}
:is(input,textarea,select):not([aria-hidden=true]):is(:not([data-island] *),[data-popover-form] *){font:inherit;font-size:15px;color:var(--fg);background:var(--surface);border:1px solid var(--line-strong);border-radius:999px;padding:0 20px;height:48px;width:100%;outline:none;transition:border-color .15s,box-shadow .15s}
/* chevron drawn with gradients: the panel's CSP blocks data: images in CSS */
select{appearance:none;-webkit-appearance:none;padding-right:34px;
  background-image:linear-gradient(45deg,transparent 50%,var(--muted) 50%),linear-gradient(135deg,var(--muted) 50%,transparent 50%);
  background-position:calc(100% - 18px) 55%,calc(100% - 13px) 55%;background-size:5px 5px;background-repeat:no-repeat}
textarea:not([aria-hidden=true]):is(:not([data-island] *),[data-popover-form] *){height:auto;min-height:96px;padding:12px 18px;border-radius:22px;resize:vertical;line-height:1.45;font-size:13px}
input:focus,textarea:focus,select:focus{border-color:var(--link);box-shadow:var(--ring)}
input[readonly]{color:var(--muted);background-color:var(--subtle)}
input::placeholder,textarea::placeholder{color:var(--faint)}
.row{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap}.row>*{flex:1;min-width:160px}.row>.fit{flex:0;min-width:0}
.fields{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:0 14px}
/* a sheet's form inside its GlassPopover: the popover gives the padding and the title */
[data-popover-form] .card-body{padding:4px 0 0}
[data-popover-form] .card-foot{padding:4px 0 0;border:0}
[data-popover-form] .hint{margin-top:0}

/* GlassButton: a pill; clear glass by default, tinted (solid ink) for the one primary action.
   No CSS transforms or transitions on the host: the glass engine swells, presses and pulls it. */
:is(button:not([data-island] *),.btn){position:relative;isolation:isolate;display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 20px;flex-shrink:0;
  font:inherit;font-size:14px;font-weight:600;line-height:1;white-space:nowrap;user-select:none;cursor:pointer;text-decoration:none;border-radius:999px;
  border:1px solid var(--btn-border);background:var(--btn-bg);color:var(--btn-fg);box-shadow:0 1px 2px rgba(0,0,0,.05);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
:is(button,.btn):hover{text-decoration:none}
button:focus-visible,.btn:focus-visible,summary:focus-visible,.nav>[role=tab]:focus-visible{outline:none;box-shadow:0 0 0 2px var(--bg),0 0 0 4px #3291ff}
button:disabled{opacity:.4;cursor:not-allowed}
button.primary,.btn.primary{border-color:transparent;background:var(--ink);color:var(--ink-fg);box-shadow:none}
button.sm,.btn.sm{height:32px;padding:0 16px;font-size:13px;gap:6px}
button.icon,.btn.icon{width:32px;height:32px;padding:0}
:is(button:not([data-island] *),.btn) svg{width:16px;height:16px;flex:none}
button.icon svg,.btn.icon svg{width:15px;height:15px}
button.link,button.danger{height:auto;border:0;background:none;padding:0;color:var(--link);font-weight:500;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;isolation:auto}
button.danger{color:var(--bad)}
button.link:hover,button.danger:hover{text-decoration:underline}
form.inline{display:inline}

/* GlassButtonGroup: related actions share one body of white tinted glass; items are plain */
.group{position:relative;isolation:isolate;display:inline-flex;align-items:center;padding:4px;border-radius:999px;background:#fff;color:#171717;font-weight:600;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.06),0 0 0 1px rgba(0,0,0,.06)}
.group .item{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:32px;min-width:32px;padding:0 14px;border-radius:999px;color:inherit;font-size:14px}
.group .item:hover{text-decoration:none;background:rgba(0,0,0,.04)}
.group .sep{width:1px;height:50%;min-height:14px;margin:0 2px;background:currentColor;opacity:.2}

/* GlassTabs / GlassLens: a flat track; the selected option holds the highlight the lens rests on */
.tabs,.nav{position:relative;isolation:isolate;display:flex}
.tabs{gap:4px;padding:4px;border-radius:999px;background:var(--track);width:max-content;max-width:100%;overflow-x:auto}
.nav{flex-direction:column;gap:2px}
.nav>[role=tab],.tabs>[role=tab]{position:relative;display:inline-flex;align-items:center;gap:8px;white-space:nowrap;font-weight:600;color:var(--muted);transition:color .2s}
.nav>[role=tab]:hover,.tabs>[role=tab]:hover{color:var(--fg);text-decoration:none}
.nav>[role=tab][aria-selected=true],.tabs>[role=tab][aria-selected=true]{color:var(--fg)}
.nav[data-glass-traveling]>[role=tab][aria-selected=true]{color:var(--muted)}
.nav>[role=tab]>span,.tabs>[role=tab]>span{position:relative;z-index:20;display:inline-flex;align-items:center;gap:10px}
.tabs [role=tab]{height:32px;padding:0 14px;border-radius:999px;font-size:13px}
.nav [role=tab]{height:38px;padding:0 12px;border-radius:999px;font-size:14px;font-weight:500}
.nav [role=tab][aria-selected=true]{font-weight:600}
[data-glass-highlight]{position:absolute;inset:0;border-radius:inherit;background:var(--highlight);box-shadow:0 1px 2px rgba(0,0,0,.06)}
[data-glass-moving] [data-glass-highlight]{opacity:0}
.nav svg{width:17px;height:17px;flex:none}

/* sheet: a GlassCard over a dimmed page, opened by a link to #id and closed by any link to # (no JS) */
.sheet{display:none;position:fixed;inset:0;z-index:50;place-items:center;padding:24px 16px;overflow-y:auto}
.sheet:target{display:grid;animation:fade .2s ease-out}
.sheet-scrim{position:fixed;inset:0;background:rgba(9,9,11,.35)}
.sheet .card{width:min(560px,100%);margin:0;animation:rise .35s cubic-bezier(.2,.8,.2,1);--glass-fill:var(--surface)}
.sheet .card.wide{width:min(720px,100%)}
.sheet .card-head{border-bottom:0;padding-bottom:6px}
.sheet .card-foot{border-top:0;padding-top:0}
@keyframes fade{from{opacity:0}}
@keyframes rise{from{opacity:0;transform:translateY(12px)}}

/* disclosure */
details.drop>summary{list-style:none;display:inline-flex}details.drop>summary::-webkit-details-marker{display:none}
details.drop .panel{margin-top:12px}
details.more>summary{cursor:pointer;color:var(--muted);font-size:13px;font-weight:500;padding:14px 22px;list-style:none}
details.more>summary::-webkit-details-marker{display:none}
details.more>summary::before{content:"+";display:inline-block;width:14px}
details.more[open]>summary::before{content:"−"}
details.more[open]>summary{border-bottom:1px solid var(--line)}

/* badges + status: neutral chips; colour only for state */
.pill{display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:99px;background:var(--subtle);border:1px solid var(--line);font-size:11.5px;font-weight:500;color:var(--muted);margin-right:4px;white-space:nowrap}
a.pill:hover{color:var(--fg);text-decoration:none;border-color:var(--line-strong)}
.st{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;font-weight:500;white-space:nowrap;color:var(--muted)}
.st::before{content:"";width:7px;height:7px;border-radius:99px;background:currentColor}
.st.success{color:var(--ok)}
.st.failure,.st.dispatch_failed,.st.lost,.st.cancelled,.st.timed_out,.st.startup_failure{color:var(--bad)}
.st.active{color:var(--run)}.st.active::before{animation:pulse 1.2s ease-in-out infinite}
.st.none::before{background:var(--line-strong)}
@keyframes pulse{50%{opacity:.3}}

/* messages */
.flash{display:flex;gap:10px;align-items:center;padding:12px 16px;border-radius:16px;margin-bottom:20px;font-size:13.5px;font-weight:500;border:1px solid var(--line);background:var(--surface)}
.flash.ok{color:var(--ok)}.flash.err{color:var(--bad);border-color:color-mix(in srgb,var(--bad) 30%,transparent)}
.notice{padding:12px 16px;border-radius:16px;color:var(--muted);font-size:13px;margin-bottom:20px;border:1px solid var(--line);background:var(--subtle)}

.reveal{word-break:break-all;white-space:pre-wrap;background:var(--subtle);border:1px dashed var(--line-strong);border-radius:10px;padding:6px 8px}
.masked{color:var(--muted);letter-spacing:2px;margin-right:8px}
.muted{color:var(--muted)}.nowrap{white-space:nowrap}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
}
`;

const icons = {
  projects: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>,
  servers: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="7" rx="1.5" /><rect x="3" y="13" width="18" height="7" rx="1.5" /><path d="M7 7.5h.01M7 16.5h.01" /></svg>,
  audit: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>,
};

const logoutIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></svg>;

export type Nav = keyof typeof icons;

/** refresh: a URL to reload every 5 s (used while deploys run), without one-off ?ok=/?err= messages. */
export function Layout(props: { title: string; user: string; children: Child; refresh?: string | false; nav?: Nav }) {
  const nav = props.nav ?? "projects";
  const item = (key: Nav, href: string, label: string) => <Tab href={href} selected={nav === key}>{icons[key]}{label}</Tab>;
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content="#eef1f8" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#070a14" media="(prefers-color-scheme: dark)" />
        {/* Without JavaScript the browser reloads the page; with it, the panel swaps in the update in place. */}
        {props.refresh && <noscript><meta http-equiv="refresh" content={`5;url=${props.refresh}`} /></noscript>}
        {props.refresh && <meta name="ops-refresh" content={`5;url=${props.refresh}`} />}
        <title>{props.title} · Ops</title>
        <style dangerouslySetInnerHTML={{ __html: css }} />
        <link rel="stylesheet" href={GLASS_CSS} />
        <script type="module" src={GLASS_JS} blocking="render"></script>
      </head>
      <body>
        <div class="backdrop" aria-hidden="true"></div>
        <div class="backdrop-grid" aria-hidden="true"></div>
        <div class="shell">
          <aside class="side">
            <a href="/" class="brand"><i>◆</i><span>Ops<small>Deploy control</small></span></a>
            <div class="nav-label">Manage</div>
            <nav class="nav" role="tablist" aria-label="Sections" aria-orientation="vertical" data-glass-tabs="">
              {item("projects", "/", "Projects")}
              {item("servers", "/servers", "Servers")}
              {item("audit", "/audit", "Audit log")}
            </nav>
            <div class="theme-switch" data-theme-switch="" aria-label="Theme"></div>
            <div class="me">
              <span class="avatar" aria-hidden="true">{props.user.slice(0, 1)}</span>
              <span class="who"><b>{props.user}</b><small>Signed in</small></span>
              <form method="post" action="/logout"><button class="icon" title="Log out" aria-label="Log out">{logoutIcon}</button></form>
            </div>
          </aside>
          <main>{props.children}</main>
        </div>
      </body>
    </html>
  );
}

/**
 * One option of a GlassTabs-style bar (the sidebar nav, the environment tabs): a link with role="tab".
 * The selected one holds the flat highlight that the library's GlassLens rests on and slides from.
 */
export function Tab(props: { href: string; selected: boolean; children: Child }) {
  return (
    <a href={props.href} role="tab" aria-selected={props.selected ? "true" : "false"} aria-current={props.selected ? "page" : undefined}>
      {props.selected && <i data-glass-highlight="" aria-hidden="true"></i>}
      <span>{props.children}</span>
    </a>
  );
}

/** Related secondary actions sharing one body of glass (GlassButtonGroup). Items are plain links. */
export function Group(props: { label: string; items: [Child, string, boolean?][] }) {
  return (
    <div class="group" role="group" aria-label={props.label}>
      {props.items.map(([label, href, external], i) => (
        <>
          {i > 0 && <span class="sep" aria-hidden="true"></span>}
          <a class="item" href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{label}</a>
        </>
      ))}
    </div>
  );
}

/** Page title block: breadcrumbs, title, subtitle, and actions on the right. */
export function PageHead(props: { title: Child; sub?: Child; crumbs?: [string, string][]; children?: Child }) {
  return (
    <>
      {props.crumbs && props.crumbs.length > 0 && (
        <div class="crumbs">
          {props.crumbs.map(([label, href]) => <><a href={href}>{label}</a><span>/</span></>)}
        </div>
      )}
      <div class="head">
        <div>
          <h1>{props.title}</h1>
          {props.sub && <p class="sub">{props.sub}</p>}
        </div>
        {props.children && <div class="actions">{props.children}</div>}
      </div>
    </>
  );
}

/** A card with a title row (and optional actions on the right). */
export function Card(props: { title?: Child; sub?: Child; actions?: Child; children?: Child; flush?: boolean; id?: string }) {
  return (
    <section class="card" id={props.id}>
      {props.title && (
        <div class="card-head">
          <div><h2>{props.title}</h2>{props.sub && <p class="sub">{props.sub}</p>}</div>
          {props.actions && <div class="actions">{props.actions}</div>}
        </div>
      )}
      {props.flush ? props.children : <div class="card-body">{props.children}</div>}
    </section>
  );
}

const closeIcon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>;

/**
 * A pop-over form panel. Open it with a link to `#${id}`; it closes with the ✕, the scrim, or Cancel.
 * `action` posts the form; `submit` labels the primary button.
 */
export function Sheet(props: { id: string; title: Child; sub?: Child; action: string; submit: string; wide?: boolean; children: Child }) {
  return (
    <div class="sheet" id={props.id} role="dialog" aria-modal="true" aria-labelledby={`${props.id}-title`}>
      <a class="sheet-scrim" href="#" aria-label="Close" tabindex={-1}></a>
      <section class={`card${props.wide ? " wide" : ""}`}>
        <div class="card-head">
          <div><h2 id={`${props.id}-title`}>{props.title}</h2>{props.sub && <p class="sub">{props.sub}</p>}</div>
          <a class="btn icon" href="#" aria-label="Close">{closeIcon}</a>
        </div>
        <form method="post" action={props.action}>
          <div class="card-body">{props.children}</div>
          <div class="card-foot"><a class="btn" href="#">Cancel</a><button class="primary">{props.submit}</button></div>
        </form>
      </section>
    </div>
  );
}

/** Empty state with one clear next step. */
export function Empty(props: { title: Child; children?: Child; cta?: [string, string] }) {
  return <div class="empty"><b>{props.title}</b>{props.children}{props.cta && <div><a class="btn primary" href={props.cta[1]}>{props.cta[0]}</a></div>}</div>;
}

/** A row of glass overview tiles. tone colours the tile's glow. */
export function Stats(props: { items: { label: Child; value: Child; tone?: "ok" | "bad" | "run" | "violet" }[] }) {
  return (
    <div class="stats">
      {props.items.map((s) => <div class={`stat ${s.tone ?? ""}`}><span>{s.label}</span><b>{s.value}</b></div>)}
    </div>
  );
}

export function Flash(props: { ok?: string; err?: string }) {
  return (
    <>
      {props.ok && <div class="flash ok" role="status">✓ {props.ok}</div>}
      {props.err && <div class="flash err" role="alert">! {props.err}</div>}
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
