export function getAllowedOrigins() {
  const origins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (origins.length === 0) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('CORS_ORIGINS must contain the HTTPS frontend origin in production.');
    }
    return ['http://localhost:5173', 'http://localhost:5174'];
  }

  if (process.env.NODE_ENV === 'production') {
    for (const origin of origins) {
      let parsedOrigin;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        throw new Error(`CORS_ORIGINS contains an invalid origin: ${origin}`);
      }
      if (parsedOrigin.protocol !== 'https:' || parsedOrigin.origin !== origin) {
        throw new Error(`CORS_ORIGINS must contain exact HTTPS origins: ${origin}`);
      }
    }
  }

  return origins;
}
