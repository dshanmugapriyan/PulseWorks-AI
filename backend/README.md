# PulseWorks backend

The Express API is separate from the Vite dashboard.

## Run

Copy `backend/.env.example` to `backend/.env`. Set `MONGODB_URI` to a MongoDB
connection string and `JWT_SECRET` to a random secret of at least 32 bytes.
Optionally set `PORT` (default `3001`) and `CORS_ORIGINS` to a comma-separated
list of exact frontend origins (default `http://localhost:5173`). Then run:

```sh
cd backend
npm install
npm run dev
```

`npm start` starts the API without file watching. The service applies
Helmet security headers, accepts JSON request bodies up to 100 KB, restricts
browser origins to the configured allowlist, and returns consistent JSON errors.
Sessions use signed HS256 JWTs in HttpOnly, SameSite=Strict cookies; production
cookies are Secure. Passwords are stored as scrypt hashes. Keep the frontend
and API same-site so browsers can send the strict session cookie.

Task images are optional, limited to 5 MB, and accepted as JPEG, PNG, GIF, or
WebP. Configure `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and
`CLOUDINARY_API_SECRET` on the backend. Attachment submissions are uploaded to
Cloudinary over HTTPS, and the resulting secure URL is saved as `attachmentUrl`
on the MongoDB task. To enable AI task summaries, configure
`OPENROUTER_API_KEY` (defaults to `openai/gpt-4o-mini`) or `OPENAI_API_KEY`
(defaults to `gpt-4o-mini`) on the backend. `OPENROUTER_MODEL` and
`OPENAI_MODEL` optionally select their provider's model. The API proxies
summary requests without exposing provider keys to the browser. The Vite
development server proxies `/api` to port 3001.

For production deployment on Vercel, Render, and MongoDB Atlas, follow
[`../DEPLOYMENT.md`](../DEPLOYMENT.md). Production requires `CORS_ORIGINS` to
contain exact HTTPS origins; application requests without HTTPS are rejected
(the `/api/health` probe is exempt).

The backend also exposes an authenticated Socket.IO connection at
`/api/socket.io`. It reuses the session cookie and requires an active user.
Task creation, updates, and deletions appear in the live activity panel;
authenticated workspace members can exchange chat messages of up to 1000
characters. The latest 50 activities and 100 chat messages are kept in process
memory and are cleared when the API restarts. Chat is limited to 20 messages
per connection every 10 seconds.

## Routes

- `GET /api/health`
- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `GET|POST /api/tasks`
- `GET|PATCH|DELETE /api/tasks/:id`
- `POST /api/ai/summarize-task`
- `GET|POST /api/users`
- `GET|PATCH|DELETE /api/users/:id`

List routes return at most 100 records. Task list requests may filter by
`status` and `category`. Unknown request fields are stripped by validation
schemas; response serializers expose only the public fields. Registration
always creates a member account and requires a 12-character minimum password.
All task and AI endpoints require an active session. AI summaries are limited
to 10 requests per authenticated user per minute; requests that exceed the
limit receive HTTP 429 and a `Retry-After` header. This in-memory limit is
per API process; multi-instance deployments should use a shared rate-limit
store. User-management endpoints are administrator-only; members cannot assign
roles during registration. To
provision the first administrator, register an account and promote its `role`
to `admin` through a trusted database administration channel. Administrators
cannot disable, demote, or delete their own account.
