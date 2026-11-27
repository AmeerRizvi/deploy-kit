# Liquid Glass (vendored)

These files are copied verbatim from Liquid Glass UI (MIT, https://github.com/bilalgursen/liquid-glass),
taken from the registry items https://liquidglass.onemorethink.dev/r/liquid-glass.json and
https://liquidglass.onemorethink.dev/r/select.json and /r/popover.json on 2026-11-27. Do not edit them; replace them from
the registry to upgrade, and re-check the hashes.

The panel renders the real components (GlassCard, GlassButton, GlassActionButton, GlassButtonGroup,
GlassTabs, GlassSelect, GlassPopover, GlassSlideToConfirm, and GlassLens on the sidebar's own tab markup) over its
server-rendered pages: see ../glass.tsx. Their npm dependencies are pinned exactly, at the versions
the registry names: `@ui-sdk/core` and `@ui-sdk/react` 0.1.0-beta.13 (behaviour: select, popover,
segmented control, button), React 19, and Tailwind CSS 4 (their classes, compiled in-process without preflight).

Reviewed for the panel's CSP: no eval/`new Function`, no workers or blob: URLs, no network calls,
no remote assets, and no install scripts in the packages. The glass draws inline SVG icons as `data:`
images (so `img-src` allows `data:`) and injects one `<style>` (allowed by `style-src 'unsafe-inline'`).
`connect-src` stays `'none'`: nothing on the page can send data anywhere.

| file | sha256 |
| --- | --- |
| dom-snapshot.ts | 8a310d62a75b19f423451311f66765ee80f95d2f1e4ed37cca7c636a8bbe8731 |
| engine.ts | 514d6372d03dce35ce5433f6333077cbd6daccfdf5ecfc5dce206fa3096ce03d |
| glass-action-button.tsx | a45d9658419e7b39767770fe9b910685c898eb36e03a5303350f0026961de9cc |
| glass-button-group.tsx | bac47958d41cbf789a7322fb1d16ef4a30bacd29264e0db4b1e0b1ce5e4783b6 |
| glass-button.tsx | 990f460cd49670c040100b96e296cbf497a44ebb9afa47373d1de8ee0277d39d |
| glass-card.tsx | ffc4a5cc0722781baa22afadf611861da78495249c4f3a983deeaf2c6f6abfe4 |
| glass-layer.tsx | 424d61bcdcfa45f53beca68f17f187b0df6fb2bc60b61e38bf341f4ee3c76283 |
| glass-lens.tsx | b9f41f508835baf5b7a60c3d154fe26a4dc762a96c03d0666d0cc807e4a04af4 |
| glass-popover.tsx | e66c18d6a7318898250ac40909f1bffd9454cf3464057858017a692b97a71332 |
| glass-popup.tsx | 1b3507357b3577e2c7a93796181bbab5b6e4830dc7749e5af9ea91119f73fab4 |
| glass-select.tsx | ba02d539b92eeb62f807bccaa8e4a45ecfd093acd772838c218d9c19f404749d |
| glass-slide-to-confirm.tsx | c5212052ae4ea6382c6e14d649a5b7fd8c51d7b2a4a81d1be12aa5d25be3167b |
| glass-tabs.tsx | 9c7c80fe1447dbc42f95d1c10d130245a902da527c8046cd647f71c4dae12648 |
