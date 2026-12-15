# UniZ UI design rules

Follow this document before changing any user-facing UI: components, pages, styles, tokens, assets, or copy, in the portal, the landing site, or the docs site.

The feature inventory (what each screen does, by role) lives in [UniZ-UI-Feature-Guide.md](./UniZ-UI-Feature-Guide.md) and the trainer guide in [docs/guides/UniZ-UI-Guidance.md](../guides/UniZ-UI-Guidance.md). This file is the design system and PR bar, not a screen catalog.

## Design system

The design system is the repo's real theme, Tailwind config, token modules, and existing components. There is no separate written palette, type scale, or spacing spec. Read the values from the files below and use those names. Never invent hex colours, font sizes, or spacing values in component or page code.

| Surface | Tokens and theme | Tailwind | Components |
| --- | --- | --- | --- |
| Portal (signed-in and portal public pages) | `apps/uniz-portal/src/index.css`, `apps/uniz-portal/src/lib/ui-tokens.ts`, `apps/uniz-portal/src/lib/portal-ui.ts`, `apps/uniz-portal/src/lib/student-ui.ts`, `apps/uniz-portal/src/lib/landing-ui.ts` | `apps/uniz-portal/tailwind.config.js` | `apps/uniz-portal/src/components/`, `apps/uniz-portal/src/components/ui/` |
| Landing (`rguktong.in`) | `apps/uniz-landing/src/index.css` | `apps/uniz-landing/tailwind.config.js` | `apps/uniz-landing/src/components/`, `apps/uniz-landing/src/components/ui/` |
| Docs site | `apps/uniz-docs/.vitepress/theme/custom.css` | — | existing VitePress theme files |

CSS variables are defined in the `index.css` files (and the docs `custom.css`). Tailwind maps those variables to utility names. Portal class strings for repeated patterns live in the `*-ui.ts` modules; import those instead of restating the same utilities.

Raw hex is allowed only in the CSS variable source files (`src/index.css`) and SVG logo sources. `npm run lint:hex` (portal workspace `uniz`, landing workspace `uniz-landing`) fails the CI hex-lint job if hex appears anywhere else under `src/`.

Reuse existing components and token classes. Do not add a one-off colour, type size, radius, or shadow, and do not duplicate a component that already exists.

## Light and dark

Keep WCAG AA contrast for text and UI chrome.

The portal and landing sites are light-only today. The portal calls `forceLightTheme()` from `apps/uniz-portal/src/lib/forceLightTheme.ts` (also from `apps/uniz-portal/src/main.tsx` and `apps/uniz-portal/src/layout.tsx`) so the document never gets a `.dark` class. Landing sets `document.documentElement.style.colorScheme = "light"` in `apps/uniz-landing/src/main.tsx`.

Do not invent a dark palette, and do not add unused `dark:` utilities. If a change introduces a real dark theme, or a screen already has one, use tokens from the theme files, keep AA contrast in both modes, and attach light and dark screenshots.

## Mobile (390px)

At a 390px-wide viewport:

- Content stacks; nothing overflows or clips.
- No horizontal scroll.
- Tap targets are at least 44px in both dimensions.
- Existing spacing and type tokens still apply; do not invent a separate mobile scale.

## States

Every interactive or data-backed control needs a designed state for hover, focus, active, loading, empty, error, and long text (labels, names, and body copy that wrap instead of overflowing). Focus must be visible. Disabled states should stay readable and must not be the only way to hide an error.

## Copy and visuals

- Plain language. Sentence case for labels and headings, not uppercase.
- No emoji in the UI, and no hype or marketing filler in product copy.
- Icon-only buttons have an accessible name (visible text, `aria-label`, or an equivalent).
- No glow or bloom effects (including coloured focus halos beyond the existing `--ring` / `--ring-soft` focus tokens).
- Dev-only routes and preview tooling must stay out of release builds.

## Pull requests

If the issue includes a mockup or written spec, follow it. If anything in the implementation has to differ, say so in the PR and why.

A UI PR must attach screenshots (in the PR body or a comment, not in the repo) of every changed screen at:

- 1440px wide and 390px wide
- light and dark, when the surface actually has a dark theme; light-only surfaces need the 1440 and 390 shots in light
- key states that changed: empty, loading, error, long text, hover/focus as relevant

Do not commit screenshots or other binaries as evidence of a UI change. The images already under `docs/ui-guidance/screenshots/`, `docs/guides/screenshots/`, and `docs/assets/screenshots/` belong to the published guides, not to PR review.
