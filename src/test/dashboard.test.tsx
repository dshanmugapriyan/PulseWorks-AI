import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { SystemBannerEngine } from '../lib/systemBannerEngine';

vi.mock('socket.io-client', () => ({
  io: () => ({ on: vi.fn(), disconnect: vi.fn(), emit: vi.fn() }),
}));

describe('SystemBannerEngine', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('sorts notices by severity and supports dismissal and restore', () => {
    const engine = new SystemBannerEngine({
      initialNotices: [
        {
          id: 'n-info',
          severity: 'info',
          title: 'Info Notice',
          message: 'General update',
          dismissible: true,
          updatedAt: new Date().toISOString(),
        },
        {
          id: 'n-incident',
          severity: 'incident',
          title: 'Incident Notice',
          message: 'Active incident',
          dismissible: false,
          updatedAt: new Date().toISOString(),
        },
      ],
    });

    expect(engine.getActiveNotice()?.id).toBe('n-incident');
    engine.dismissNotice('n-incident');
    // Non-dismissible incident remains visible
    expect(engine.getActiveNotice()?.id).toBe('n-incident');

    engine.dismissNotice('n-info');
    expect(engine.getVisibleNotices().map((n) => n.id)).toEqual(['n-incident']);
    engine.restoreDismissed();
    expect(engine.getVisibleNotices().length).toBe(2);
  });
});

describe('PulseWorks AI Dashboard', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
        }),
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the authenticated dashboard shell', async () => {
    render(<App />);

    expect(await screen.findByRole('region', { name: /system status banner/i })).toBeInTheDocument();
    expect(await screen.findByText('PulseWorks AI')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: /task status filters/i })).toBeInTheDocument();
    expect(screen.getByText('Synthesize multi-region telemetry digest')).toBeInTheDocument();
  });

  it('opens the live activity panel and its team chat tab', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: /open activity and chat/i }));
    expect(screen.getByRole('region', { name: /workspace activity and chat/i })).toBeInTheDocument();
    expect(screen.getByText('Workspace activity will appear here.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /team chat/i }));
    expect(screen.getByRole('log', { name: /team chat messages/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Chat message')).toBeInTheDocument();
  });

  it('requests and displays an AI-generated task summary', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url === '/api/auth/me'
          ? {
              ok: true,
              json: async () => ({
                data: { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
              }),
            }
          : {
              ok: true,
              json: async () => ({ data: { summary: 'Combines regional latency data and flags anomalies.' } }),
            },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await user.click(await screen.findByRole('button', { name: 'Summarize task Synthesize multi-region telemetry digest' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Combines regional latency data and flags anomalies.',
    );
    const [url, options] = fetchMock.mock.calls.find(([calledUrl]) => calledUrl === '/api/ai/summarize-task') as [
      string,
      RequestInit,
    ];
    expect(url).toBe('/api/ai/summarize-task');
    expect(options.method).toBe('POST');
    expect(options.credentials).toBe('include');
    expect(JSON.parse(options.body as string)).toEqual({
      title: 'Synthesize multi-region telemetry digest',
      description: 'Aggregate hourly inference latency traces across us-east and eu-central workers and emit anomaly scores.',
    });
  });

  it('registers a member and enters the workspace after receiving a session', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url === '/api/auth/me'
          ? { status: 401, ok: false, json: async () => ({}) }
          : {
              status: 201,
              ok: true,
              json: async () => ({
                data: { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
              }),
            },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await user.click(await screen.findByRole('button', { name: /create an account/i }));
    await user.type(screen.getByLabelText('Name'), 'Taylor User');
    await user.type(screen.getByLabelText('Email'), 'taylor@example.com');
    await user.type(screen.getByLabelText(/Password/), 'a long test password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Taylor User')).toBeInTheDocument();
    expect(screen.getByText('member')).toBeInTheDocument();
    const [, options] = fetchMock.mock.calls.find(([url]) => url === '/api/auth/register') as [
      string,
      RequestInit,
    ];
    expect(options.credentials).toBe('include');
    expect(JSON.parse(options.body as string)).not.toHaveProperty('role');
  });

  it('filters tasks using the sidebar status navigation', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole('button', { name: /queued/i }));

    expect(screen.getByText('Generate SDK migration codemod for v2 endpoints')).toBeInTheDocument();
    expect(screen.queryByText('Synthesize multi-region telemetry digest')).not.toBeInTheDocument();
  });

  it('validates tasks and uploads image attachments before dispatching', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url === '/api/auth/me'
          ? {
              ok: true,
              json: async () => ({
                data: { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
              }),
            }
          : {
              ok: true,
              json: async () => ({
                data: { attachmentUrl: 'https://res.cloudinary.com/demo/image/upload/task.png' },
              }),
            },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await user.click(await screen.findByRole('button', { name: /new task/i }));
    const dialog = screen.getByRole('dialog');

    // Submit empty form -> should block with Zod validation errors
    await user.click(within(dialog).getByRole('button', { name: /dispatch task/i }));
    expect(within(dialog).getByRole('alert')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/Task title must be at least 3 characters/i).length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getByLabelText(/task title/i)).toHaveAttribute('aria-invalid', 'true');

    // Fill valid fields
    await user.type(within(dialog).getByLabelText(/task title/i), 'Deploy telemetry trace collector');
    await user.type(
      within(dialog).getByLabelText(/objective & instructions/i),
      'Deploy streaming OpenTelemetry collector across inference nodes.',
    );

    const tagInput = within(dialog).getByLabelText(/routing tags/i);
    await user.type(tagInput, 'otel-trace{Enter}');

    const attachmentInput = within(dialog).getByLabelText(/image attachment/i);
    await user.upload(
      attachmentInput,
      new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'too-large.png', { type: 'image/png' }),
    );
    expect(within(dialog).getByText(/Image attachments must be 5 MB or smaller/i)).toBeInTheDocument();

    await user.upload(
      attachmentInput,
      new File(['image'], 'reference.png', { type: 'image/png' }),
    );
    await user.click(within(dialog).getByRole('button', { name: /dispatch task/i }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Deploy telemetry trace collector')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view attachment/i })).toHaveAttribute(
      'href',
      'https://res.cloudinary.com/demo/image/upload/task.png',
    );
    const [url, options] = fetchMock.mock.calls.find(([calledUrl]) => calledUrl === '/api/tasks') as [
      string,
      RequestInit,
    ];
    expect(url).toBe('/api/tasks');
    expect(options.method).toBe('POST');
    expect((options.body as FormData).get('attachment')).toBeInstanceOf(File);
    expect(
      within(screen.getByRole('region', { name: /system status banner/i })).getByText(
        'Task added to queue',
      ),
    ).toBeInTheDocument();
  });
});

