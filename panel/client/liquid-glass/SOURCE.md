# Liquid Glass (vendored)

These three files are copied verbatim from Liquid Glass UI (MIT, https://github.com/bilalgursen/liquid-glass),
taken from the registry item https://liquidglass.onemorethink.dev/r/liquid-glass.json on 2026-11-27.
Only the dependency-free core is used (`GlassLayer` and its engine), so the panel needs React but not
`@ui-sdk/*`. Do not edit them; replace them from the registry to upgrade, and re-check the hashes.

Reviewed for the panel's CSP: no eval/`new Function`, no workers or blob: URLs, no network calls,
no remote assets. It draws inline SVG icons as `data:` images (so `img-src` allows `data:`) and
injects one `<style>` (allowed by the existing `style-src 'unsafe-inline'`).

| file | sha256 |
| --- | --- |
| dom-snapshot.ts | 8a310d62a75b19f423451311f66765ee80f95d2f1e4ed37cca7c636a8bbe8731 |
| engine.ts | 514d6372d03dce35ce5433f6333077cbd6daccfdf5ecfc5dce206fa3096ce03d |
| glass-layer.tsx | 424d61bcdcfa45f53beca68f17f187b0df6fb2bc60b61e38bf341f4ee3c76283 |
