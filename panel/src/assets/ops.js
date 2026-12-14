// The panel's only script. While deploys run, pages ask to reload (<meta name="ops-refresh">).
// Reload only when it is safe: no dialog open, no field focused, nothing typed but not yet saved.
// The scroll position survives the reload.
const KEY = "ops-scroll";
const saved = JSON.parse(sessionStorage.getItem(KEY) || "null");
sessionStorage.removeItem(KEY);
if (saved && saved.url === location.pathname + location.search) scrollTo(0, saved.y);

const meta = document.querySelector('meta[name="ops-refresh"]');
if (meta) {
  const [secs, url] = meta.content.split(";url=");
  let dirty = false;
  document.addEventListener("input", () => { dirty = true; });
  const busy = () => dirty || location.hash.length > 1 || document.activeElement?.matches("input,textarea,select");
  setInterval(() => {
    if (busy() || document.hidden) return;
    sessionStorage.setItem(KEY, JSON.stringify({ url, y: scrollY }));
    location.replace(url);
  }, Number(secs) * 1000);
}
