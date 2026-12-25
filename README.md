# UniZ | University Intelligence Engine

[![VPS Automated Deployment](https://github.com/unizhq/pomelo/actions/workflows/deploy.yml/badge.svg)](https://github.com/unizhq/pomelo/actions/workflows/deploy.yml)

**New here?** [Handover](docs/HANDOVER.md) · **Live docs:** [api-uniz.rguktong.in/docs](https://api-uniz.rguktong.in/docs) · **Action flows:** [docs/system/action-flows](https://api-uniz.rguktong.in/docs/system/action-flows) · **UI guide (trainers):** [docs/guides/UniZ-UI-Guidance.docx](docs/guides/UniZ-UI-Guidance.docx) · **Ops:** [docs/ops/INDEX.md](docs/ops/INDEX.md) · **Secrets:** [docs/ops/SECRETS.md](docs/ops/SECRETS.md)

## Architecture

<img width="1379" height="1141" alt="image" src="https://github.com/user-attachments/assets/e1a7c496-4754-4ef8-b045-f26dd9684317" />

### What you are looking at

UniZ is the exam-cell, attendance, and campus admin platform for RGUKT Ongole. The public college website is [rguktong.in](https://rguktong.in); UniZ itself lives at [https://uniz.rguktong.in](https://uniz.rguktong.in). Outpass is parked.

## Live URLs

| Surface | URL | Host |
|---|---|---|
| Production portal | [https://uniz.rguktong.in](https://uniz.rguktong.in) | Cloudflare Pages. The API stays on k3s at [https://api-uniz.rguktong.in](https://api-uniz.rguktong.in). |
| Production college site | [https://rguktong.in](https://rguktong.in) | Cloudflare Pages. Landing API stays on the VPS. |
| Vercel preview | [https://pomelo-uniz-portal-git-cursor-a58de9-sreecharan-desus-projects.vercel.app](https://pomelo-uniz-portal-git-cursor-a58de9-sreecharan-desus-projects.vercel.app) | Preview only. Unique deployment hosts change on each push. Not production. DNS was not moved. |

UniZ runs on a **single VPS + Cloudflare free**:

| Layer | Owns |
|---|---|
| **Cloudflare Pages** | Portal (`uniz.rguktong.in`, Turnstile on sign-in) and the college site (`rguktong.in` — official RGUKT Ongole look: primary `#C00404`, nav/footer `#1b262c`, titles `#0f3057`, page `#f9f9f9`). UniZ is a small text link on the college site, not the site brand. |
| **VPS (k3s)** | APIs, VitePress docs, landing-api, Postgres, Redis, uploads, observability |
| **Off-box** | AWS SES for mail only |

There is no always-on legacy monolith (`uniz-api` is gone). Public API traffic is **host nginx → Traefik → `uniz-gateway-api` → microservices**. The platform monorepo is [`unizhq/pomelo`](https://github.com/unizhq/pomelo). Production is Cloudflare Pages plus the k3s API, not a Vercel deployment. APIs, Postgres, and Redis stay on the VPS. A Vercel preview of the portal is recorded above and in [docs/ops/VERCEL.md](docs/ops/VERCEL.md). Public pages load. Sign-in from that preview still fails: the gateway CORS allowlist does not include the preview origin, this preview build has no Turnstile site key, production Turnstile keys are hostname-bound, and passkeys are bound to `uniz.rguktong.in`. The preview also baked `VITE_API_URL` without the `/api/v1` suffix.

### Request path

User loads Portal from Cloudflare Pages → SPA calls `api-uniz.rguktong.in` → Cloudflare → host nginx → Traefik → gateway-api → Auth / User / Academics / Notifications → Postgres (Redis / uploads / SES as needed).

### Always-on (earns its place)

`uniz-gateway-api` · `uniz-auth-service` · `uniz-user-service` · `uniz-academics-service` · `uniz-notification-service` · `uniz-redis` · `uniz-docs-service` · Netdata + Uptime Kuma (localhost / SSH tunnel)

HPA scales gateway / auth / user / academics / notifications within one 4-vCPU / ~15Gi box. Spare CPU is HPA budget, not “pin idle at 90%.”

### Parked or folded

| Item | Status |
|---|---|
| Portal / Landing pods | Parked — production FE on Cloudflare Pages |
| nginx `uniz-gateway` hop | Parked — Traefik → gateway-api |
| Outpass | Parked / gated (`503`) |
| Mail / files / always-on cron Deployments | Folded into notifications / user / CronJobs |
| Legacy `uniz-api` | **Removed** |

### Docs (VitePress)

In-house docs are a static VitePress site on the VPS — not Cloudflare Pages.

![UniZ API Docs](docs/assets/screenshots/docs-home.png)

## Live Screenshots

| UniZ Portal (`uniz.rguktong.in`) | RGUKT Ongole Site (`rguktong.in`) |
| :---: | :---: |
| ![UniZ Portal](docs/assets/screenshots/portal-home.png) | ![RGUKT Ongole](docs/assets/screenshots/landing-home.png) |

- App: `apps/uniz-docs`
- Public: [https://api-uniz.rguktong.in/docs](https://api-uniz.rguktong.in/docs)
- Architecture, API reference, role guides, [action flows](https://api-uniz.rguktong.in/docs/system/action-flows)
- Campus UI inventory (Word): [`docs/guides/`](docs/guides/) — features/actions by role; not a substitute for API docs

### Backend services

Auth issues JWT (faculty sign in as `firstname.lastname`; a first password change needs an email code). User holds profiles, campus CMS, grievances, and file uploads. Academics is results and registration. Notifications owns inbox, web push, and email — password-reset and first-login codes go by **email only**, not push. Landing-backend (FastAPI) powers the public website CMS; webadmin can edit rguktong.in from a live preview in the portal and browse Postgres in the database page. Docs is VitePress under `/docs`.

### Self-hosted images and AWS SES

Uploads go to user-service `/files/image/upload` (WebP via `sharp`, persistent volume), served at `/api/v1/files/img/*` and cached by Cloudflare. **AWS SES** sends OTP / reset / campus mail via Notifications. (Excel/CSV bulk backups still use Cloudinary.)

### Postgres, Redis, host exposure

Postgres is source of truth. Redis is short-lived (gateway cache, BullMQ). DB / admin Docker ports bind **loopback + k3s cni0 only** — not the public NIC. Observability UIs are SSH-tunnel only (`docs/ops/INDEX.md`).

### Role cheat sheet

| Role | Shell | Main actions |
|------|-------|----------------|
| Student | `/student` | Login, profile, grades, attendance, registration, PDF, notices, grievance, inbox |
| Webadmin | Admin dashboards | Only `webadmin@rguktong.ac.in`. Students, uploads, semester, website editor, database browser, CMS, push, resets |
| COE / Director | Admin dashboards | Students, uploads, semester, CMS, push, resets |
| Dean | DeanDashboard | Allocations, advance, academics, CMS |
| HOD | DeanDashboard slim | Branch approval, registration tracking |
| SWO | SWODashboard | Grievance list / resolve / delete |
| Faculty | `/faculty` | `firstname.lastname` login, profile, student search, first password change |

Canonical layout: **[STRUCTURE.md](STRUCTURE.md)** · Infra: **[infra/README.md](infra/README.md)** · Ops: **[docs/ops/INDEX.md](docs/ops/INDEX.md)**.

### Contributing & review flow

Collaborators work on branches and open PRs to `main`. Every PR needs an approving review from a **code owner** and only a maintainer with push access can merge — see **[CONTRIBUTING.md](CONTRIBUTING.md)** and **[docs/ops/github-governance.md](docs/ops/github-governance.md)**.

---

<details>
<summary> 
    <b>okay, but how to setup this locally ?</b>
</summary>

<br/>

You do **not** need production passwords or VPS access.

### A — Full stack in Docker (fastest demo)

```bash
git clone https://github.com/unizhq/pomelo.git
cd pomelo
cp .env.example .env
make up && make seed
```

| What | Where |
|------|--------|
| Portal | http://localhost:8080 (or `WEB_PORT`) |
| API (via portal) | http://localhost:8080/api/v1 |
| Sign-in | `webadmin@rguktong.ac.in` / `password123` (local seed only) |

Details: [docker/README.md](docker/README.md).

### B — Hot-reload development

```bash
cp secrets.env.example secrets.env
npm run setup:local
npm run seed:local    # first time
npm run dev:all
```

| What | Where |
|------|--------|
| Portal | http://localhost:5173 |
| API gateway | http://localhost:3000/api/v1 |
| Docs (optional) | `npm run docs:dev` → http://localhost:3333/docs/ |
| Sign-in (after seed) | `webadmin@rguktong.ac.in` / `password123` (local seed only) |

Full guide: [docs/local/LOCAL_SETUP.md](docs/local/LOCAL_SETUP.md) · [CONTRIBUTING.md](CONTRIBUTING.md).

### Manual / troubleshooting

```bash
# Postgres + Redis only
docker compose -f docker/local/compose.db.yml up -d uniz-redis uniz-postgres
npm install
npm run vault:sync
npm run prisma:generate
# then: npm run setup:local  OR  make up
```

### Seed

```bash
npm run seed:local
```

### Windows

Use WSL2 + Docker Desktop. Prefer bash for `setup-local.sh`.

`secrets.env.example` and `.env.example` ship **dev-only** placeholders. Never commit `secrets.env` or `.env`.

</details>
