# Deployment

Sketch2Life can run as **one service**: FastAPI serves the API and the built frontend. You can also host the frontend on a static host and the API separately.

## Render (recommended, uses the files in this repo)

The repository has a `Dockerfile` and a `render.yaml` Blueprint.

1. Push the project to GitHub or GitLab (`.env` is git-ignored; never commit it).
2. In Render: **New → Blueprint**, then pick the repository. Render reads `render.yaml` and creates one web service, `sketch2life` (Docker, free plan, health check `/api/health`).
3. When asked, paste your Gemini key into **GEMINI_API_KEY**. It is stored only in Render's environment settings. You can also leave it empty: the site then runs in demo mode, and visitors can add their own key from the badge in the top bar.
4. Wait for the build (about 3–5 minutes). Open `https://<service>.onrender.com`. The top bar should show **AI · gemini-3.5-flash-lite**.

Notes:
- The container runs uvicorn with `--proxy-headers`, so rate limiting sees each visitor's real IP rather than Render's proxy.
- The free plan sleeps after about 15 minutes idle; the first visit afterwards takes 30–60 s to wake up. Use a paid instance for a live demo, or open the site a minute before presenting.
- Without `GEMINI_API_KEY` the site still works in demo mode.

## Option A: single service (simplest)

```bash
cd frontend && npm ci && npm run build        # creates frontend/dist
cd ../backend && pip install -r requirements.txt
GEMINI_API_KEY=... uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}
```

If `frontend/dist/index.html` exists, the backend mounts it at `/`. The app uses hash routing (`/#/app`), so no server-side rewrite rules are needed. In this mode the browser and API share one origin, so CORS isn't involved.

Works on Render, Railway, Fly.io, Google Cloud Run or any VM:
- **Build command:** `cd frontend && npm ci && npm run build && cd ../backend && pip install -r requirements.txt`
- **Start command:** `cd backend && uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- **Secrets:** set `GEMINI_API_KEY` in the platform's secret or env settings. Never commit `.env`.

The `Dockerfile` in the repository root builds this as one container.

## Option B: static frontend + separate API

1. Deploy `backend/` as above, but without the frontend build.
2. Set `CORS_ORIGINS=https://your-frontend.example`.
3. The frontend calls relative `/api/...` URLs. On the static host (Netlify, Vercel, Cloudflare Pages…), add a rewrite or proxy from `/api/*` to the API's URL. For Netlify:
   ```
   # frontend/public/_redirects
   /api/*  https://your-api.example/api/:splat  200
   ```
4. Build with `npm run build` and publish `frontend/dist`.

Without a reachable API, the frontend still works in demo mode.

## Production checklist

- [ ] `GEMINI_API_KEY` is stored as a platform secret. It is only read on the server and never returned by any endpoint.
- [ ] Visitors' own keys (`X-Gemini-Key` header) are used per request only. Don't add request-header logging at a proxy in front of the app, or it would record them.
- [ ] `CORS_ORIGINS` is limited to your domain(s), in option B.
- [ ] `RATE_LIMIT_PER_MINUTE` is tuned. The limiter is per process: for several instances, add a shared limiter (e.g. Redis) or an API-gateway rule.
- [ ] HTTPS is terminated at the platform or load balancer. Camera capture requires a secure context.
- [ ] Logs contain no keys: the app logs only model status and counts.
- [ ] `GET /api/health` is used as the health check.
