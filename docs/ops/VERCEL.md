# Vercel deploy note

UniZ is not a single Vercel application. Production today is Cloudflare Pages for the two static frontends, and k3s on one VPS for the APIs, data stores, and workers.

## Recorded URLs

| Role | URL |
|---|---|
| Production portal | [https://uniz.rguktong.in](https://uniz.rguktong.in) |
| Production API | [https://api-uniz.rguktong.in](https://api-uniz.rguktong.in) |
| Production college site | [https://rguktong.in](https://rguktong.in) |
| Vercel preview | [https://pomelo-uniz-portal-git-cursor-a58de9-sreecharan-desus-projects.vercel.app](https://pomelo-uniz-portal-git-cursor-a58de9-sreecharan-desus-projects.vercel.app) |

Production is [https://uniz.rguktong.in](https://uniz.rguktong.in): Cloudflare Pages for the portal, k3s for the API. The Vercel URL above is a preview of `apps/uniz-portal` from branch `cursor/uniz-vercel-audit-7aed`. It is not production. DNS was not moved. The branch alias stays with this branch. Unique deployment hosts change on each push.

A public fetch of the preview returns the portal HTML (`uniZ — RGUKT Ongole campus portal`). `/developers` and `/student/signin` also load. The preview serves static pages only.

The portal (`apps/uniz-portal`) can be built as a static Vite SPA and hosted on Vercel. The recorded Vercel host is a preview only. It does not move the rest of the platform.

Do not import this monorepo into Vercel and expect the services, Postgres, or Redis to run there.

## What can run on Vercel

| App | Path | Framework | Vercel fit |
|---|---|---|---|
| Portal | `apps/uniz-portal` | Vite + React 18 SPA | A static preview is possible. Production is Cloudflare Pages at https://uniz.rguktong.in. |
| College landing | `apps/uniz-landing` | Vite + React 19 SPA | Same pattern as the portal. Not configured in this note. |

A Vercel portal deploy needs:

1. Root Directory `apps/uniz-portal`
2. Source files outside that directory included, so npm workspaces and the root lockfile resolve
3. The config in `apps/uniz-portal/vercel.json` (install from the repo root, Vite build, `dist` output, SPA fallback)
4. An absolute `VITE_API_URL` at **build** time. Vite inlines `VITE_*` values. Changing them later requires a rebuild.

If `VITE_API_URL` is empty, the portal falls back to same-origin `/api/v1`. That path exists behind nginx on the old portal image. It does not exist on Vercel. The Vite config therefore fails a Vercel build when `VITE_API_URL` is missing or is not an absolute `https://` URL.

## What must stay off Vercel

| Piece | Why it stays on the VPS / k3s |
|---|---|
| `uniz-gateway-api` and the auth, user, academics, notifications services | Long-running Express processes, cluster DNS, Redis cache |
| Postgres and Redis | Persistent data stores |
| CronJobs, mail, push | Scheduled and background work |
| Landing FastAPI (`landing-api.rguktong.in`) | Separate process and database on the host |
| VitePress docs | Served from the VPS at `api-uniz.rguktong.in/docs` |
| Uploads volume | Files written by user-service |

Leftover `api/index.ts` handlers and `vercel-build` scripts in some service packages are not a supported production path. Those services need Prisma, Redis, and in-cluster URLs. Do not deploy them as Vercel serverless functions.

## Portal build environment

Set these on the Vercel project. They are public in the browser bundle. Never put `JWT_SECURITY_KEY`, database URLs, `INTERNAL_SECRET`, or Turnstile **secret** keys in a portal build.

| Variable | Required | Production example |
|---|---|---|
| `VITE_API_URL` | Yes | `https://api-uniz.rguktong.in/api/v1` |
| `VITE_TURNSTILE_SITE_KEY` | Yes for production sign-in | Site key from the vault. Add the Vercel hostname in the Turnstile dashboard. |
| `VITE_MAINTENANCE_MODE` | No | `false` |
| `VITE_ENABLE_OUTPASS_OUTING` | No | `false` |
| `VITE_LANDING_API_URL` | No | Defaults to `{VITE_API_URL}/cms` |
| `VITE_LANDING_PREVIEW_URL` | No | Defaults to `https://rguktong.in` |
| `VITE_CMS_PUBLIC_API_KEY` | No | Used for public CMS reads when the origin is not already allowlisted |
| `VITE_CLOUDINARY_CLOUD_NAME` | No | Only if a screen still uploads through Cloudinary |
| `VITE_CLOUDINARY_UPLOAD_PRESET` | No | Same |
| `VITE_ANALYTICS_URL` | No | Optional analytics host |
| `VITE_ANALYTICS_API_KEY` | No | Optional analytics key |
| `VITE_ANALYTICS_KEY` | No | Alias accepted by the portal |

This preview build set `VITE_API_URL` to `https://api-uniz.rguktong.in` because a Vercel build fails without an absolute `https://` value. That host is not the portal API base. Cloudflare Pages production uses `https://api-uniz.rguktong.in/api/v1`. `GET https://api-uniz.rguktong.in/system/health` returns 404; `GET https://api-uniz.rguktong.in/api/v1/system/health` returns healthy. A later preview that needs working API calls should rebuild with the `/api/v1` suffix. Production remains [https://uniz.rguktong.in](https://uniz.rguktong.in).

Local names: [apps/uniz-portal/.env.example](../../apps/uniz-portal/.env.example). Pages deploy vars: [CLOUDFLARE_FREE.md](CLOUDFLARE_FREE.md).

## Blockers for a working Vercel preview

The preview serves the public portal pages. Sign-in against the current production API fails until operators change host allowlists and the preview is rebuilt with the `/api/v1` API base. None of these are fixed by `vercel.json` alone.

1. **CORS.** Gateway `CLIENT_URL` is an exact origin list. Production currently allows `https://uniz.rguktong.in` and `https://www.uniz.rguktong.in`. A preflight from the recorded preview origin `https://pomelo-uniz-portal-git-cursor-a58de9-sreecharan-desus-projects.vercel.app` gets HTTP 204 and no `Access-Control-Allow-Origin`. The same preflight from `https://uniz.rguktong.in` returns `Access-Control-Allow-Origin: https://uniz.rguktong.in`. Add the exact preview origin to `CLIENT_URL` and restart gateway-api. Preview URLs change per deploy; this repo does not treat `*.vercel.app` as a wildcard allowlist.
2. **Turnstile.** This preview project has no `VITE_TURNSTILE_SITE_KEY`, so the sign-in page does not render the widget. Production site keys are also bound to hostnames. Add a site key and the Vercel host before treating preview sign-in as production-equivalent. Production login still requires a captcha token.
3. **Passkeys.** Production RP ID is `uniz.rguktong.in`. Passkeys registered on the campus host will not work on a `vercel.app` host. Password sign-in remains the fallback after CORS is fixed.
4. **CMS origin guard.** Public CMS reads allow a fixed origin list (including an old `uniz-rgukt.vercel.app` host). A new Vercel origin needs either that list updated or `VITE_CMS_PUBLIC_API_KEY` set.
5. **API base path.** This preview baked `VITE_API_URL=https://api-uniz.rguktong.in`. The portal client uses that string as the API base, so calls miss `/api/v1`.
6. **Custom domain.** Moving `uniz.rguktong.in` off Cloudflare Pages is a DNS cutover. Do not do that as part of a preview.

Until those items are done, keep production on Cloudflare Pages at [https://uniz.rguktong.in](https://uniz.rguktong.in). The Vercel host is a static preview only. Do not move DNS. Postgres stays on the k3s VPS. This preview does not use Neon.

## Project settings

| Setting | Value |
|---|---|
| Vercel project | `pomelo-uniz-portal` |
| Framework Preset | Vite |
| Root Directory | `apps/uniz-portal` |
| Include files outside Root Directory | Enabled |
| Node.js | 20.x or later |
| Install Command | `cd ../.. && npm ci --legacy-peer-deps` (also in `vercel.json`) |
| Build Command | `npm run build` |
| Output Directory | `dist` |

Cloudflare Pages remains the production frontend pipeline: `.github/workflows/deploy-cloudflare-pages.yml`.
