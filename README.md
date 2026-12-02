# Software Hub — Backend

Node.js + Express + MongoDB backend API for **Software Hub – Download Center**.

## Local Development

```bash
npm install
cp .env.example .env
npm run dev
```

Runs on `http://localhost:6700`.

## Tests

```bash
npm test
```

## Deployment (Cloudflare Containers / Tunnel + Cloudflare R2)

See `.env.example` and `Dockerfile` for running on port `6700` with MongoDB Atlas and Cloudflare R2 (`STORAGE_PROVIDER=s3`).
