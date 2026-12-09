# PulseWorks AI deployment

The frontend is deployed to Vercel, the API to Render, and data to MongoDB
Atlas. Use two HTTPS subdomains on the same domain, for example
`app.example.com` and `api.example.com`. The session cookie is Secure and
SameSite=Strict; sibling subdomains remain same-site, while unrelated Vercel
and Render hostnames do not. Configure these custom domains before testing
sign-in and live workspace updates.

## 1. Configure MongoDB Atlas

1. Create a production cluster and a dedicated database user with access only
   to the PulseWorks database.
2. Add the Render service's outbound IP addresses to the Atlas IP access list.
   If your Render plan does not provide fixed outbound addresses, Atlas may
   require `0.0.0.0/0`; use a strong database password and least-privilege
   database user in that case.
3. Copy the application connection string. Replace its password placeholder
   and use the database name `pulseworks`.

## 2. Deploy the API to Render

1. Create a Render Blueprint from this repository and use `render.yaml`.
   The Blueprint uses `backend/` as its service root and starts `npm start`.
2. Add the custom domain `api.example.com` to the Render service and complete
   Render's DNS/TLS verification.
3. In the Render service environment, set:
   - `MONGODB_URI`: the Atlas connection string.
   - `JWT_SECRET`: a unique random value of at least 32 bytes.
   - `CORS_ORIGINS`: exactly `https://app.example.com` (no trailing slash).
   - `NODE_ENV` is set to `production` by the Blueprint.
4. Optionally add `OPENROUTER_API_KEY` (or `OPENAI_API_KEY`) and the Cloudinary
   credentials if those backend features are needed.

The API rejects non-HTTPS application requests in production (including
Socket.IO handshakes), validates that its CORS allowlist contains exact HTTPS
origins, and sets Secure cookies. The simple `/api/health` liveness probe is
also available to Render's internal health checker. Render terminates TLS and
forwards the original protocol to the service.

## 3. Deploy the frontend to Vercel

1. Import the same repository into Vercel and set its Root Directory to
   `frontend/`. The frontend package builds to `dist`.
2. Add the custom domain `app.example.com` and wait for Vercel to issue its
   HTTPS certificate.
3. Set the Vercel **Production** environment variable
   `VITE_API_BASE_URL=https://api.example.com` and redeploy. The value must be
   the API origin only, without a trailing slash. Other `VITE_*` settings may
   be copied from `.env.example`.

Vercel serves the app with HSTS and basic browser security headers. The
frontend sends credentialed REST and Socket.IO requests directly to the
configured API origin; the API CORS allowlist must match the browser's
frontend origin exactly.

## 4. Verify

- Visit `https://api.example.com/api/health`; expect `{"status":"ok"}`.
- Make an HTTP request to `https://api.example.com/api/auth/me`; it must be
  rejected with `HTTPS_REQUIRED` (the health probe is intentionally exempt).
- Sign in from `https://app.example.com`, refresh the page, and confirm the
  session remains active.
- Create a task and verify that the live activity panel connects.
- Confirm requests from an origin other than `https://app.example.com` are
  denied by CORS.

For local development, copy `frontend/.env.example` to `frontend/.env` and
leave `VITE_API_BASE_URL` empty: Vite proxies `/api` and `/api/socket.io` to
`http://localhost:3001`. Copy `backend/.env.example` to `backend/.env` and
set its database URI and a random 32-byte JWT secret. These `.env` files are
ignored by Git. The backend allows `http://localhost:5173` by default outside
production.
