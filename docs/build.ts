// Renders docs/ops.md into docs/dist/: index.html (served at /docs), ops.md (/docs.md) and docs.js.
// Usage: bun docs/build.ts
import {mkdir,rm,writeFile,copyFile} from 'node:fs/promises';
import {join} from 'node:path';

const here=import.meta.dir, out=join(here,'dist');
const md=await Bun.file(join(here,'ops.md')).text();
let body=Bun.markdown.html(md,{headings:{ids:true}} as never) as string;

const title=md.match(/^# (.+)$/m)![1];
// The page header carries the title and intro; drop the Markdown h1.
body=body.replace(/<h1[^>]*>.*?<\/h1>\n?/,'');
// The first paragraph becomes the hero's intro.
const intro=body.match(/<p>[\s\S]*?<\/p>/)![0];body=body.replace(intro,'');
// Wide tables scroll inside their own box instead of widening the page.
body=body.replace(/<table>/g,'<div class="scroll"><table>').replace(/<\/table>/g,'</table></div>');
// External links open normally but never get the opener.
body=body.replace(/<a href="(https?:\/\/[^"]+)">/g,'<a href="$1" rel="noopener">');

const strip=(s:string)=>s.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&');
const sections=[...body.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)].map(([,id,text])=>({id,text:strip(text!)}));
const nav=sections.map(s=>`<a href="#${s.id}">${s.text}</a>`).join('');

const steps=[
 ['Your repo','Workflow on main calls <code>ops.yml@v1</code>'],
 ['Ops','Checks the run’s GitHub identity, hands over settings'],
 ['Mac runner','Builds the image or site'],
 ['Server','Compose with health check, or a release switch'],
];
const flow=steps.map(([h,p],i)=>`<li><span class="n">${i+1}</span><b>${h}</b><span>${p}</span></li>`).join('');

const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ops deployment docs</title>
<meta name="description" content="How Ops deploys Joyboy apps, and what each app repository must provide.">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#0a0a0a);--ink:light-dark(#171717,#f5f5f5);--muted:light-dark(#5c5c5c,#a3a3a3);--line:light-dark(#e5e5e5,#262626);--soft:light-dark(#f5f5f5,#171717);--band:light-dark(#171717,#f5f5f5);--on-band:light-dark(#fafafa,#171717);--accent:light-dark(#2563eb,#60a5fa)}
*{box-sizing:border-box;min-width:0}
html{scroll-padding-top:64px}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-x:clip}
a{color:var(--accent)}
.pad{padding-left:max(5vw,16px);padding-right:max(5vw,16px)}
.wrap{max-width:1040px;margin:0 auto}
header.top{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line)}
header.top .wrap{display:flex;gap:16px;align-items:center;height:52px}
header.top strong{font-size:15px;letter-spacing:-.01em;margin-right:auto}
header.top a{color:var(--ink);text-decoration:none;font-size:14px}
header.top a:hover{text-decoration:underline}
.hero{background:var(--band);color:var(--on-band);padding-block:clamp(36px,6vw,72px)}
.hero h1{font-size:clamp(32px,5vw,48px);line-height:1.05;letter-spacing:-.03em;margin:0 0 14px}
.hero p{max-width:64ch;margin:0;opacity:.82;font-size:17px}
.hero a{color:inherit}.hero code{background:color-mix(in srgb,var(--on-band) 12%,transparent);color:inherit}
.flow{list-style:none;padding:0;margin:32px 0 0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:12px}
.flow li{display:grid;gap:4px;padding:16px;border:1px solid color-mix(in srgb,var(--on-band) 22%,transparent);border-radius:10px}
.flow .n{font-size:13px;opacity:.6}
.flow b{font-size:18px}
.flow span:last-child{font-size:14px;opacity:.82}
nav.scroll{display:flex;gap:6px;overflow-x:auto;padding-block:14px;border-bottom:1px solid var(--line)}
nav.scroll a{flex:none;color:var(--ink);text-decoration:none;font-size:14px;padding:8px 12px;border-radius:999px;background:var(--soft)}
nav.scroll a:hover,nav.scroll a:focus-visible{background:var(--line)}
main{padding-block:8px 64px}
main .wrap{max-width:820px}
h2{font-size:26px;letter-spacing:-.02em;line-height:1.2;margin:48px 0 12px;padding-top:16px;border-top:1px solid var(--line)}
h3{font-size:18px;margin:28px 0 8px}
p,li{max-width:72ch}
code{font:13.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--soft);padding:.1em .35em;border-radius:5px;overflow-wrap:anywhere}
pre{position:relative;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:16px;overflow-x:auto}
pre code{background:none;padding:0;overflow-wrap:normal;white-space:pre}
pre button{position:absolute;top:8px;right:8px;font:13px system-ui,sans-serif;min-height:32px;padding:4px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink);cursor:pointer}
pre button:focus-visible,a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:14.5px;margin:12px 0}
th,td{text-align:left;vertical-align:top;padding:9px 10px;border-bottom:1px solid var(--line)}
th{font-weight:600;white-space:nowrap}
footer{border-top:1px solid var(--line);padding-block:24px;color:var(--muted);font-size:14px}
@media(max-width:600px){table{font-size:13px}th,td{padding:7px 6px}}
</style>
</head><body>
<header class="top pad"><div class="wrap"><strong>Ops docs</strong><a href="/docs.md">Markdown</a><a href="https://github.com/AmeerRizvi/ops" rel="noopener">GitHub</a><a href="/">Ops</a></div></header>
<section class="hero pad"><div class="wrap">
<h1>${title}</h1>
${intro}
<ol class="flow">${flow}</ol>
</div></section>
<div class="pad"><div class="wrap"><nav class="scroll" aria-label="Sections">${nav}</nav></div></div>
<main class="pad"><div class="wrap">
${body}
</div></main>
<footer class="pad"><div class="wrap">Source: <a href="https://github.com/AmeerRizvi/ops/blob/main/docs/ops.md" rel="noopener">docs/ops.md</a> in AmeerRizvi/ops. Agents: read <a href="/docs.md">/docs.md</a>.</div></footer>
<script src="/docs/docs.js" defer></script>
</body></html>
`;

const js=`{
for(const pre of document.querySelectorAll('pre')){
 const b=document.createElement('button');b.type='button';b.textContent='Copy';
 b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(pre.querySelector('code').textContent);b.textContent='Copied';}catch{b.textContent='Select and copy';}setTimeout(()=>b.textContent='Copy',1600);});
 pre.append(b);
}
}
`;

await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});
await writeFile(join(out,'index.html'),html);
await writeFile(join(out,'docs.js'),js);
await copyFile(join(here,'ops.md'),join(out,'ops.md'));
console.log(`Built ${out}: ${sections.length} sections`);
