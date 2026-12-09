import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAllowedOrigins } from '../src/config.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('production CORS configuration', () => {
  it('accepts a precise HTTPS origin', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CORS_ORIGINS', 'https://app.example.com');

    expect(getAllowedOrigins()).toEqual(['https://app.example.com']);
  });

  it.each(['', 'http://app.example.com', 'https://app.example.com/'])(
    'rejects invalid production origin configuration: %s',
    (origin) => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('CORS_ORIGINS', origin);

      expect(() => getAllowedOrigins()).toThrow();
    },
  );
});
