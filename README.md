# UniZ

UniZ is the exam-cell, attendance, and campus admin platform for RGUKT Ongole. Students and faculty sign in at [uniz.rguktong.in](https://uniz.rguktong.in).

The repository is `pomelo`. Live docs: [api-uniz.rguktong.in/docs](https://api-uniz.rguktong.in/docs).

## Run

Local setup does not need production passwords or VPS access.

```bash
git clone https://github.com/unizhq/pomelo.git
cd pomelo
cp .env.example .env
make up && make seed
```

The portal is on port 8080 unless `WEB_PORT` is set. Local seed accounts are listed in [docs/local/LOCAL_SETUP.md](docs/local/LOCAL_SETUP.md).

Hot reload:

```bash
cp secrets.env.example secrets.env
npm run setup:local
npm run seed:local
npm run dev:all
```

Full guide: [docs/local/LOCAL_SETUP.md](docs/local/LOCAL_SETUP.md).

## Layout

```
apps/       portal, services, and docs
packages/   shared packages
docker/     local Compose
infra/      deployment
docs/       setup, ops, and guides
```

Canonical layout: [STRUCTURE.md](STRUCTURE.md). Operations: [docs/ops/INDEX.md](docs/ops/INDEX.md).

## License

[MIT](LICENSE)
