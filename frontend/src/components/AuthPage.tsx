import { useState, type FormEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { apiUrl } from '../config/env';
import { parseApiJson } from '../lib/http';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'member';
}

interface AuthPageProps {
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthPage({ onAuthenticated }: AuthPageProps) {
  const [isRegistering, setIsRegistering] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const response = await fetch(apiUrl(`/api/auth/${isRegistering ? 'register' : 'login'}`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isRegistering ? { name, email, password } : { email, password }),
      });
      const body = await parseApiJson<{ data?: AuthUser; error?: { message?: string } }>(
        response,
        'Unable to authenticate.',
      );
      if (!response.ok) {
        throw new Error(body.error?.message ?? 'Unable to authenticate.');
      }
      onAuthenticated(body.data as AuthUser);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to authenticate.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl shadow-black/30">
        <div className="mb-7 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-400 text-slate-950">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-white">PulseWorks AI</h1>
            <p className="text-sm text-slate-400">
              {isRegistering ? 'Create your workspace account' : 'Sign in to your workspace'}
            </p>
          </div>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          {isRegistering && (
            <label className="block text-sm text-slate-300">
              Name
              <input
                autoComplete="name"
                required
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-cyan-400"
              />
            </label>
          )}
          <label className="block text-sm text-slate-300">
            Email
            <input
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-cyan-400"
            />
          </label>
          <label className="block text-sm text-slate-300">
            Password
            <input
              type="password"
              autoComplete={isRegistering ? 'new-password' : 'current-password'}
              required
              minLength={isRegistering ? 12 : 1}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-white outline-none focus:border-cyan-400"
            />
            {isRegistering && (
              <span className="mt-1 block text-xs text-slate-500">Use at least 12 characters.</span>
            )}
          </label>

          {error && (
            <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/50 p-3 text-sm text-rose-200">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-cyan-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-60"
          >
            {submitting ? 'Please wait...' : isRegistering ? 'Create account' : 'Sign in'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-400">
          {isRegistering ? 'Already have an account?' : 'New to PulseWorks?'}{' '}
          <button
            type="button"
            onClick={() => {
              setIsRegistering((current) => !current);
              setError('');
            }}
            className="font-medium text-cyan-300 hover:text-cyan-200"
          >
            {isRegistering ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      </section>
    </main>
  );
}
