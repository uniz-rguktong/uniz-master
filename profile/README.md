<p align="center">
  <img width="1680" alt="UniZ" src="https://raw.githubusercontent.com/uniz-rguktong/.github/main/profile/uniz.webp" />
</p>

# UniZ

The exam cell, attendance and campus admin platform for RGUKT Ongole. Students and faculty use it at [uniz.rguktong.in](https://uniz.rguktong.in).

| Repo | What's in it |
|---|---|
| [pomelo](https://github.com/uniz-rguktong/pomelo) | Everything: React portal, gateway and services (auth, user, academics, notifications), FastAPI CMS for [rguktong.in](https://rguktong.in), VitePress docs, k3s manifests, Android TWA |
| [uniz-app](https://github.com/uniz-rguktong/uniz-app) | Reserved for a native Android app |

**Stack:** TypeScript, React, Node, FastAPI, Prisma, PostgreSQL, Redis, k3s on one VPS, Cloudflare Pages, AWS SES, GitHub Actions.

**Status:** In production. The portal and the college site deploy to Cloudflare Pages, and the APIs run on k3s behind a single gateway.

Docs: [api-uniz.rguktong.in/docs](https://api-uniz.rguktong.in/docs). Want to help? Pick a [good first issue](https://github.com/uniz-rguktong/pomelo/issues?q=is%3Aopen+label%3A%22good+first+issue%22) and read [CONTRIBUTING.md](https://github.com/uniz-rguktong/pomelo/blob/main/CONTRIBUTING.md).
