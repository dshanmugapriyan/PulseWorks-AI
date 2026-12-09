import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';

vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn(), disconnect: vi.fn(), emit: vi.fn() }),
}));

const validMetrics = {
  full_name: 'dshanmugapriyan/PulseWorks-AI',
  stargazers_count: 7,
  forks_count: 2,
  open_issues_count: 3,
  updated_at: '2026-11-27T00:00:00Z',
};

function apiResponse(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

describe('workspace pages', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('navigates between Tasks, Analytics, and Settings and loads public metrics', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url === '/api/auth/me'
          ? apiResponse({
              data: { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
            })
          : url === '/api/tasks'
            ? apiResponse({ data: [] })
          : apiResponse(validMetrics),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await user.click(await screen.findByRole('link', { name: 'Analytics' }));
    expect(await screen.findByText('Repository health')).toBeInTheDocument();
    expect(await screen.findByText('dshanmugapriyan/PulseWorks-AI')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();

    const [url, options] = fetchMock.mock.calls.find(
      ([calledUrl]) => calledUrl === 'https://api.github.com/repos/dshanmugapriyan/PulseWorks-AI',
    ) as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/dshanmugapriyan/PulseWorks-AI');
    expect(options.headers).not.toHaveProperty('Authorization');
    expect(screen.getByRole('link', { name: 'Analytics' })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('link', { name: 'Settings' }));
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByText(/No task descriptions.*are sent to GitHub/i)).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Tasks' }));
    expect(screen.getByRole('heading', { name: 'AI tasks' })).toBeInTheDocument();
  });

  it('rejects unexpected API data and allows a retry', async () => {
    const user = userEvent.setup();
    const metricsResponses = [
      apiResponse({ ...validMetrics, stargazers_count: 'many' }),
      apiResponse(validMetrics),
    ];
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url === '/api/auth/me'
          ? apiResponse({
              data: { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
            })
          : url === '/api/tasks'
            ? apiResponse({ data: [] })
            : metricsResponses.shift(),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await user.click(await screen.findByRole('link', { name: 'Analytics' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'GitHub API returned data in an unexpected format.',
    );

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByText('dshanmugapriyan/PulseWorks-AI')).toBeInTheDocument();
    });
    expect(
      fetchMock.mock.calls.filter(([url]) => url === 'https://api.github.com/repos/dshanmugapriyan/PulseWorks-AI'),
    ).toHaveLength(2);
  });
});
