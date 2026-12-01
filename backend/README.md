# PulseWorks backend

The Express API is separate from the Vite dashboard.

## Run

Set `MONGODB_URI` to a MongoDB connection string. Optionally set `PORT` (default
`3001`) and `CORS_ORIGINS` to a comma-separated list of exact frontend origins
(default `http://localhost:5173`). Then run:

```sh
npm run dev:backend
```

`npm run start:backend` starts the API without file watching. The service applies
Helmet security headers, accepts JSON request bodies up to 100 KB, restricts
browser origins to the configured allowlist, and returns consistent JSON errors.

## Routes

- `GET /api/health`
- `GET|POST /api/tasks`
- `GET|PATCH|DELETE /api/tasks/:id`
- `GET|POST /api/users`
- `GET|PATCH|DELETE /api/users/:id`

List routes return at most 100 records. Task list requests may filter by
`status` and `category`. Unknown request fields are stripped by validation
schemas; response serializers expose only the public fields. User records
contain profile and role data only; authentication and authorization are not
implemented by this API.
