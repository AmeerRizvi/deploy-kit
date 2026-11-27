/** @jsxImportSource hono/jsx */
import type { Child } from "hono/jsx";
import { GLASS_JS } from "../client-bundle";

// Design: "liquid glass". A softly lit colour field sits behind translucent, blurred panes with a
// specular top edge; controls are pills that swell under the pointer and press in on click.
// Server-rendered only, no client JS: disclosures use <details>, tabs are links.
const css = `
:root{
  --bg:#eef1f8;--fg:#0b1020;--muted:#5b6478;--line:rgba(15,23,42,.08);--line-strong:rgba(15,23,42,.14);
  --glass:rgba(255,255,255,.52);--glass-2:rgba(255,255,255,.34);--glass-hi:rgba(255,255,255,.92);--glass-edge:rgba(255,255,255,.75);
  --glass-shadow:0 1px 1px rgba(15,23,42,.04),0 10px 30px -8px rgba(30,41,90,.18),0 30px 60px -30px rgba(30,41,90,.22);
  --subtle:rgba(255,255,255,.45);--surface:rgba(255,255,255,.62);
  --accent:#0a84ff;--accent-2:#5e5ce6;--accent-fg:#fff;--link:#0a6cff;
  --ok:#1f9d55;--bad:#e5484d;--warn:#d97706;--run:#0a84ff;
  --ring:0 0 0 4px rgba(10,132,255,.22);
  --blur:blur(22px) saturate(180%);
  --blob-a:#7dd3fc;--blob-b:#c4b5fd;--blob-c:#fbcfe8;--blob-d:#99f6e4;
  --spring:cubic-bezier(.34,1.56,.64,1);
}
@media (prefers-color-scheme:dark){:root{
  --bg:#070a14;--fg:#eef2ff;--muted:#98a2bc;--line:rgba(255,255,255,.07);--line-strong:rgba(255,255,255,.14);
  --glass:rgba(22,28,48,.48);--glass-2:rgba(255,255,255,.04);--glass-hi:rgba(255,255,255,.22);--glass-edge:rgba(255,255,255,.12);
  --glass-shadow:0 1px 1px rgba(0,0,0,.3),0 12px 34px -10px rgba(0,0,0,.6),0 30px 70px -30px rgba(0,0,0,.7);
  --subtle:rgba(255,255,255,.05);--surface:rgba(255,255,255,.06);
  --accent:#0a84ff;--accent-2:#7c6cff;--link:#6cb4ff;
  --ok:#4ade80;--bad:#ff6b70;--warn:#fbbf24;--run:#5aa9ff;
  --ring:0 0 0 4px rgba(10,132,255,.35);
  --blob-a:#0c4a6e;--blob-b:#3b1f7a;--blob-c:#5b1440;--blob-d:#064e48;
}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;background:var(--bg)}
body{margin:0;min-height:100vh;position:relative;z-index:0;font:14px/1.5 "SF Pro Text",Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg);-webkit-font-smoothing:antialiased;background:transparent}
/* the colour field the glass bends */
.backdrop{position:fixed;inset:-20vmax;z-index:-2;pointer-events:none;
  background:
    radial-gradient(38vmax 38vmax at 12% 18%,var(--blob-a),transparent 62%),
    radial-gradient(34vmax 34vmax at 88% 10%,var(--blob-b),transparent 60%),
    radial-gradient(40vmax 40vmax at 78% 88%,var(--blob-c),transparent 62%),
    radial-gradient(30vmax 30vmax at 20% 92%,var(--blob-d),transparent 60%),var(--bg)}
.backdrop-grid{position:fixed;inset:0;z-index:-1;pointer-events:none;
  background-image:linear-gradient(var(--line) 1px,transparent 1px),linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:44px 44px;
  -webkit-mask-image:radial-gradient(ellipse at 50% 30%,#000 10%,transparent 70%);mask-image:radial-gradient(ellipse at 50% 30%,#000 10%,transparent 70%)}
a{color:var(--link);text-decoration:none}a:hover{text-decoration:underline}
code,.mono,textarea{font-family:"SF Mono",ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
code{background:var(--subtle);border:1px solid var(--line);border-radius:6px;padding:0 5px}
::selection{background:rgba(10,132,255,.25)}

/* glass material: shared by every pane */
.glass,.side,.card,.stat,.tabs,.flash,.notice{
  position:relative;background:linear-gradient(160deg,var(--glass) 0%,var(--glass-2) 100%);
  -webkit-backdrop-filter:var(--blur);backdrop-filter:var(--blur);
  border:1px solid var(--glass-edge);
  box-shadow:inset 0 1px 0 var(--glass-hi),inset 0 -1px 0 rgba(255,255,255,.08),var(--glass-shadow)}
/* specular rim: brighter at the top-left, fading round the edge */
.side::before,.card::before,.stat::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;
  background:linear-gradient(135deg,rgba(255,255,255,.9),rgba(255,255,255,0) 35%,rgba(255,255,255,0) 70%,rgba(255,255,255,.4));
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;opacity:.7}
@media (prefers-color-scheme:dark){.side::before,.card::before,.stat::before{opacity:.25}}

/* once Liquid Glass draws a pane (data-glass-ready), the CSS rim and blur step aside */
[data-glass-ready]::before{display:none}
/* text follows the tone the glass ends up (the library sets data-glass-tone), as its own components do */
button:not(.primary)[data-glass-tone=light],.btn:not(.primary)[data-glass-tone=light]{color:#0b1020}
button:not(.primary)[data-glass-tone=dark],.btn:not(.primary)[data-glass-tone=dark]{color:#fff}

/* shell: a floating glass sidebar over the colour field */
.shell{display:grid;grid-template-columns:252px minmax(0,1fr);min-height:100vh}
.side{position:sticky;top:14px;margin:14px 0 14px 14px;height:calc(100vh - 28px);display:flex;flex-direction:column;gap:4px;padding:16px 12px;border-radius:26px;z-index:2}
.brand{display:flex;align-items:center;gap:11px;padding:4px 8px 18px;font-weight:650;font-size:15px;letter-spacing:-.01em;color:var(--fg)}
.brand:hover{text-decoration:none}
.brand i{display:grid;place-items:center;width:30px;height:30px;border-radius:10px;font-style:normal;font-size:14px;color:#fff;
  background:linear-gradient(145deg,var(--accent),var(--accent-2));box-shadow:inset 0 1px 0 rgba(255,255,255,.55),0 6px 16px -4px rgba(10,132,255,.55)}
.brand small{display:block;font-size:11px;font-weight:500;color:var(--muted);letter-spacing:0}
.nav-label{padding:10px 10px 4px;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);opacity:.8}
.nav{display:flex;flex-direction:column;gap:2px}
.nav a{position:relative;display:flex;align-items:center;gap:11px;padding:8px 12px;border-radius:14px;color:var(--muted);font-weight:550;transition:color .2s,background .2s,transform .35s var(--spring)}
.nav a:hover{color:var(--fg);background:var(--subtle);text-decoration:none}
.nav a:active{transform:scale(.97)}
.nav a.on{color:var(--fg);background:linear-gradient(160deg,rgba(255,255,255,.85),rgba(255,255,255,.45));
  box-shadow:inset 0 1px 0 #fff,inset 0 -1px 2px rgba(15,23,42,.05),0 4px 14px -6px rgba(30,41,90,.3)}
@media (prefers-color-scheme:dark){.nav a.on{background:linear-gradient(160deg,rgba(255,255,255,.14),rgba(255,255,255,.05));box-shadow:inset 0 1px 0 rgba(255,255,255,.2),0 4px 14px -6px rgba(0,0,0,.6)}}
.nav a.on svg{color:var(--accent)}
.nav svg{width:17px;height:17px;flex:none}
.side .me{margin-top:auto;display:flex;align-items:center;gap:10px;padding:8px 8px 8px 10px;border-radius:18px;background:var(--subtle);border:1px solid var(--line)}
.me .who{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.25}
.me .who b{font-size:13px;font-weight:600;color:var(--fg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.me .who small{font-size:11.5px;color:var(--muted)}
.me form{display:flex;margin:0}
button.icon,.btn.icon{width:32px;height:32px;padding:0;flex:none;color:var(--muted)}
button.icon:hover,.btn.icon:hover{color:var(--fg)}
button.icon svg,.btn.icon svg{width:16px;height:16px}
.avatar{display:grid;place-items:center;width:30px;height:30px;border-radius:99px;flex:none!important;color:#fff;font-size:12px;font-weight:650;text-transform:uppercase;
  background:linear-gradient(145deg,#ff9f0a,#ff375f);box-shadow:inset 0 1px 0 rgba(255,255,255,.5)}
main{width:100%;max-width:1160px;margin:0 auto;padding:40px 36px 72px}
@media (max-width:860px){
  .shell{grid-template-columns:minmax(0,1fr)}
  .side{position:sticky;top:8px;margin:8px;height:auto;flex-direction:row;align-items:center;flex-wrap:nowrap;padding:8px 10px;border-radius:22px}
  .brand{padding:0 6px 0 0}.brand>span,.nav-label{display:none}
  .stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.stat{padding:12px 14px;border-radius:18px}.stat b{font-size:24px;margin-top:2px}
  h1{font-size:28px}
  .nav{flex-direction:row;gap:2px;overflow-x:auto;min-width:0;flex:1}.nav a{padding:7px 10px;white-space:nowrap}
  .side .me{margin:0;padding:0;background:none;border:0}.me .who,.side .me form{display:none}
  .head{align-items:flex-start}
  main{padding:20px 14px 56px}
}

/* page header */
.crumbs{display:flex;gap:6px;align-items:center;color:var(--muted);font-size:13px;margin-bottom:8px}
.crumbs a{color:var(--muted)}.crumbs a:hover{color:var(--fg)}
.head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:28px}
h1{font-size:34px;line-height:1.1;letter-spacing:-.03em;margin:0;font-weight:700}
h2{font-size:15px;margin:0;font-weight:650;letter-spacing:-.01em}
h3{font-size:13px;margin:0 0 8px;font-weight:600}
.sub{color:var(--muted);margin:6px 0 0}
.actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.section-title{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:36px 0 14px}

/* overview tiles */
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px;margin-bottom:24px}
.stat{border-radius:22px;padding:16px 18px;overflow:hidden}
.stat b{display:block;font-size:30px;line-height:1.1;font-weight:700;letter-spacing:-.03em;margin-top:6px;font-variant-numeric:tabular-nums}
.stat span{font-size:12.5px;color:var(--muted);font-weight:550}
.stat i{position:absolute;right:-18px;top:-18px;width:72px;height:72px;border-radius:99px;filter:blur(18px);opacity:.55;background:var(--c,var(--accent))}
.stat.ok{--c:var(--ok)}.stat.bad{--c:var(--bad)}.stat.run{--c:var(--run)}.stat.violet{--c:var(--accent-2)}
.stat.bad b{color:var(--bad)}

/* cards */
.card{border-radius:24px;margin-bottom:18px;overflow:hidden}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:16px 20px;border-bottom:1px solid var(--line)}
.card-head .sub{margin:2px 0 0;font-size:13px}
.card-body{padding:20px}
.card-foot{padding:12px 20px;border-top:1px solid var(--line);background:var(--subtle);display:flex;justify-content:flex-end;gap:8px}
.empty{padding:40px 16px;text-align:center;color:var(--muted)}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:18px}@media (max-width:860px){.grid2{grid-template-columns:1fr}}

/* tables */
.table-scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:12px 20px;border-bottom:1px solid var(--line);vertical-align:middle}
th{color:var(--muted);font-weight:600;font-size:11.5px;letter-spacing:.04em;text-transform:uppercase;background:var(--subtle);white-space:nowrap}
tbody tr{transition:background .15s}
tbody tr:hover td{background:rgba(255,255,255,.35)}
@media (prefers-color-scheme:dark){tbody tr:hover td{background:rgba(255,255,255,.04)}}
tr:last-child td{border-bottom:0}
td .muted{font-size:12.5px}
td.right,th.right{text-align:right}

/* forms */
label{display:block;color:var(--fg);font-size:13px;font-weight:550;margin:0 0 6px}
.hint{color:var(--muted);font-size:12.5px;margin:6px 0 0}
.field{margin-bottom:16px}
input,textarea,select{font:inherit;color:inherit;background:var(--surface);border:1px solid var(--line-strong);border-radius:12px;padding:0 12px;height:38px;width:100%;outline:none;
  box-shadow:inset 0 1px 2px rgba(15,23,42,.06);transition:border-color .15s,box-shadow .15s,background .15s}
/* chevron drawn with gradients: the panel's CSP blocks data: images */
select{appearance:none;-webkit-appearance:none;padding-right:34px;
  background-image:linear-gradient(45deg,transparent 50%,var(--muted) 50%),linear-gradient(135deg,var(--muted) 50%,transparent 50%);
  background-position:calc(100% - 18px) 55%,calc(100% - 13px) 55%;background-size:5px 5px;background-repeat:no-repeat}
textarea{height:auto;min-height:92px;padding:10px 12px;resize:vertical;line-height:1.45}
input:focus,textarea:focus,select:focus{border-color:var(--accent);box-shadow:var(--ring);background-color:var(--glass)}
input::placeholder,textarea::placeholder{color:var(--muted);opacity:.7}
.row{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap}.row>*{flex:1;min-width:160px}.row>.fit{flex:0;min-width:0}
.fields{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:0 16px}

/* buttons: clear glass pills that swell under the pointer; primary is tinted glass */
button,.btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 16px;font:inherit;font-size:13px;font-weight:600;line-height:1;white-space:nowrap;
  border:1px solid var(--glass-edge);color:var(--fg);border-radius:999px;cursor:pointer;text-decoration:none;
  background:linear-gradient(160deg,var(--glass),var(--glass-2));-webkit-backdrop-filter:var(--blur);backdrop-filter:var(--blur);
  box-shadow:inset 0 1px 0 var(--glass-hi),0 2px 8px -2px rgba(30,41,90,.18);
  transition:transform .4s var(--spring),box-shadow .2s,background .2s,opacity .2s}
button:hover,.btn:hover{transform:scale(1.04);text-decoration:none;box-shadow:inset 0 1px 0 var(--glass-hi),0 8px 20px -6px rgba(30,41,90,.3)}
button:active,.btn:active{transform:scale(.96);transition-duration:.1s}
button:focus-visible,.btn:focus-visible,summary:focus-visible{outline:none;box-shadow:var(--ring)}
button:disabled{opacity:.45;cursor:not-allowed;transform:none}
button.primary,.btn.primary{color:var(--accent-fg);border-color:rgba(255,255,255,.35);
  background:linear-gradient(160deg,color-mix(in srgb,var(--accent) 88%,#fff),var(--accent) 55%,var(--accent-2));background-color:var(--accent);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.55),inset 0 -2px 6px rgba(0,0,40,.18),0 8px 20px -8px rgba(10,132,255,.7)}
button.primary:hover,.btn.primary:hover{box-shadow:inset 0 1px 0 rgba(255,255,255,.6),inset 0 -2px 6px rgba(0,0,40,.18),0 12px 28px -8px rgba(10,132,255,.8)}
button.sm,.btn.sm{height:30px;padding:0 13px;font-size:12.5px}
button.link,button.danger{height:auto;border:0;background:none;padding:0;color:var(--link);font-weight:550;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none}
button.danger{color:var(--bad)}
button.link:hover,button.danger:hover{background:none;text-decoration:underline;transform:none;box-shadow:none}
form.inline{display:inline}
@media (prefers-reduced-motion:reduce){*,*::before{animation:none!important;transition:none!important}}

/* sheet: a glass panel over a dimmed page, opened by a link to #id and closed by any link to # (no JS) */
.sheet{display:none;position:fixed;inset:0;z-index:50;place-items:center;padding:24px 16px;overflow-y:auto}
.sheet:target{display:grid;animation:fade .2s ease-out}
.sheet-scrim{position:fixed;inset:0;background:rgba(10,14,30,.28);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.sheet>.card{width:min(560px,100%);margin:0;animation:rise .45s var(--spring);
  background:linear-gradient(160deg,color-mix(in srgb,var(--glass) 60%,var(--bg)),var(--glass));box-shadow:inset 0 1px 0 var(--glass-hi),0 30px 80px -20px rgba(10,14,40,.45)}
.sheet>.card.wide{width:min(720px,100%)}
.sheet .card-foot{background:none;border-top:1px solid var(--line)}
.sheet .card-body>.field:last-child,.sheet .fields .field{margin-bottom:14px}
@keyframes fade{from{opacity:0}}
@keyframes rise{from{opacity:0;transform:translateY(16px) scale(.97)}}
.empty .btn{margin-top:14px}
.empty b{display:block;color:var(--fg);font-size:15px;margin-bottom:4px}

/* disclosure: a button that opens a panel */
details.drop>summary{list-style:none;display:inline-flex}details.drop>summary::-webkit-details-marker{display:none}
details.drop[open]>summary .btn{background:var(--surface)}
details.drop .panel{margin-top:12px}
details.more>summary{cursor:pointer;color:var(--muted);font-size:13px;font-weight:550;padding:14px 20px;list-style:none}
details.more>summary::-webkit-details-marker{display:none}
details.more>summary::before{content:"+";display:inline-block;width:14px}
details.more[open]>summary::before{content:"−"}
details.more[open]>summary{border-bottom:1px solid var(--line)}

/* tabs: a glass track; the selected tab is a raised lens */
.tabs{display:flex;gap:2px;padding:4px;border-radius:999px;width:max-content;max-width:100%;overflow-x:auto}
.tabs a{padding:6px 16px;border-radius:999px;color:var(--muted);font-size:13px;font-weight:600;transition:color .2s,transform .4s var(--spring)}
.tabs a:hover{color:var(--fg);text-decoration:none}
.tabs a:active{transform:scale(.95)}
.tabs a.on{color:var(--fg);background:linear-gradient(160deg,rgba(255,255,255,.95),rgba(255,255,255,.6));
  box-shadow:inset 0 1px 0 #fff,inset 0 -1px 3px rgba(15,23,42,.08),0 4px 12px -4px rgba(30,41,90,.35)}
@media (prefers-color-scheme:dark){.tabs a.on{background:linear-gradient(160deg,rgba(255,255,255,.2),rgba(255,255,255,.07));box-shadow:inset 0 1px 0 rgba(255,255,255,.25),0 4px 12px -4px rgba(0,0,0,.6)}}

/* badges + status */
.pill{display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:99px;background:var(--subtle);border:1px solid var(--line-strong);font-size:11.5px;font-weight:600;color:var(--muted);margin-right:4px;white-space:nowrap;
  box-shadow:inset 0 1px 0 rgba(255,255,255,.5)}
a.pill:hover{color:var(--fg);text-decoration:none;border-color:var(--accent)}
.st{display:inline-flex;align-items:center;gap:7px;height:24px;padding:0 10px 0 8px;border-radius:99px;font-size:12px;font-weight:600;white-space:nowrap;color:var(--muted);
  background:color-mix(in srgb,currentColor 10%,transparent);border:1px solid color-mix(in srgb,currentColor 22%,transparent)}
.st::before{content:"";width:7px;height:7px;border-radius:99px;background:currentColor;box-shadow:0 0 8px currentColor}
.st.success{color:var(--ok)}
.st.failure,.st.dispatch_failed,.st.lost,.st.cancelled,.st.timed_out,.st.startup_failure{color:var(--bad)}
.st.active{color:var(--run)}.st.active::before{animation:pulse 1.2s ease-in-out infinite}
.st.none{background:none;border-color:transparent;padding-left:0}.st.none::before{background:var(--line-strong);box-shadow:none}
@keyframes pulse{50%{opacity:.3;transform:scale(.7)}}

/* flash */
.flash{display:flex;gap:10px;align-items:center;padding:12px 16px;border-radius:18px;margin-bottom:20px;font-size:13.5px;font-weight:550}
.flash.ok{color:var(--ok);background:linear-gradient(160deg,color-mix(in srgb,var(--ok) 16%,var(--glass)),var(--glass-2))}
.flash.err{color:var(--bad);background:linear-gradient(160deg,color-mix(in srgb,var(--bad) 16%,var(--glass)),var(--glass-2))}
.notice{padding:12px 16px;border-radius:18px;color:var(--muted);font-size:13px;margin-bottom:18px}
.card .notice{box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;background:var(--subtle);border-color:var(--line)}

.reveal{word-break:break-all;white-space:pre-wrap;background:var(--subtle);border:1px dashed var(--line-strong);border-radius:10px;padding:6px 8px}
.masked{color:var(--muted);letter-spacing:2px;margin-right:8px}
.muted{color:var(--muted)}.nowrap{white-space:nowrap}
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
  const item = (key: Nav, href: string, label: string) => <a href={href} class={nav === key ? "on" : ""}>{icons[key]}{label}</a>;
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content="#eef1f8" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#070a14" media="(prefers-color-scheme: dark)" />
        {props.refresh && <meta http-equiv="refresh" content={`5;url=${props.refresh}`} />}
        <title>{props.title} · Ops</title>
        <style dangerouslySetInnerHTML={{ __html: css }} />
        <script type="module" src={GLASS_JS}></script>
      </head>
      <body>
        <div class="backdrop" aria-hidden="true"></div>
        <div class="backdrop-grid" aria-hidden="true"></div>
        <div class="shell">
          <aside class="side">
            <a href="/" class="brand"><i>◆</i><span>Ops<small>Deploy control</small></span></a>
            <div class="nav-label">Manage</div>
            <nav class="nav">
              {item("projects", "/", "Projects")}
              {item("servers", "/servers", "Servers")}
              {item("audit", "/audit", "Audit log")}
            </nav>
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
      {props.items.map((s) => <div class={`stat ${s.tone ?? ""}`}><i aria-hidden="true" /><span>{s.label}</span><b>{s.value}</b></div>)}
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
