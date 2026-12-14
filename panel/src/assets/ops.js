// The panel's only script. While deploys run, pages ask to reload every 5 s (<meta name="ops-refresh">).
// Reload only when it is safe: no dialog open, no field focused, nothing typed but not yet saved.
const meta = document.querySelector('meta[name="ops-refresh"]');
if (meta) {
  const [secs, url] = meta.content.split(";url=");
  let dirty = false;
  document.addEventListener("input", () => { dirty = true; });
  const busy = () => dirty || location.hash.length > 1 || document.activeElement?.matches("input,textarea,select");
  setInterval(() => { if (!busy() && !document.hidden) location.replace(url); }, Number(secs) * 1000);
}
