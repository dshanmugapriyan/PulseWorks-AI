import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { TaskCard } from '../components/TaskCard';
import { INITIAL_TASKS } from '../data/initialTasks';
import { SystemBannerEngine } from '../lib/systemBannerEngine';

const socketMockState = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => void>(),
}));

vi.mock('socket.io-client', () => ({
  io: () => ({
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      socketMockState.handlers.set(event, handler);
    }),
    disconnect: vi.fn(),
    emit: vi.fn(),
  }),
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
    socketMockState.handlers.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => Promise.resolve({
        ok: true,
        json: async () => ({
          data: url === '/api/tasks'
            ? INITIAL_TASKS
            : { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
        }),
      })),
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
          : url === '/api/tasks'
            ? { ok: true, json: async () => ({ data: INITIAL_TASKS }) }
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

  it('asks questions about an attached document and displays cited sources', async () => {
    const user = userEvent.setup();
    const task = INITIAL_TASKS[0];
    if (!task) throw new Error('Expected a seeded task for this test.');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          answer: 'The policy requires approval. [Source 1]',
          sources: [{ id: 1, chunk: 3, excerpt: 'Critical changes need review.' }],
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <TaskCard
        task={{
          ...task,
          attachmentUrl: 'https://res.cloudinary.com/demo/raw/upload/policy.pdf',
          attachmentName: 'policy.pdf',
          attachmentKind: 'document',
        }}
      />,
    );

    await user.type(screen.getByLabelText('Ask a question about policy.pdf'), 'What requires approval?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));

    expect(await screen.findByRole('status')).toHaveTextContent('The policy requires approval.');
    expect(screen.getByText(/document section 3: Critical changes need review/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/ai/ask-attachment', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      body: JSON.stringify({ taskId: task.id, question: 'What requires approval?' }),
    }));
  });

  it('validates short attachment questions and surfaces API errors clearly', async () => {
    const user = userEvent.setup();
    const task = INITIAL_TASKS[0];
    if (!task) throw new Error('Expected a seeded task for this test.');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        error: { message: 'Document search is unavailable.' },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <TaskCard
        task={{
          ...task,
          attachmentUrl: 'https://res.cloudinary.com/demo/raw/upload/policy.pdf',
          attachmentName: 'policy.pdf',
          attachmentKind: 'document',
        }}
      />,
    );

    await user.type(screen.getByLabelText('Ask a question about policy.pdf'), '   ');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter at least 3 characters to ask a question.');
    expect(fetchMock).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('Ask a question about policy.pdf'));
    await user.type(screen.getByLabelText('Ask a question about policy.pdf'), 'What is the policy?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Document search is unavailable.');
  });

  it('registers a member and enters the workspace after receiving a session', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url === '/api/auth/me'
          ? { status: 401, ok: false, json: async () => ({}) }
          : url === '/api/tasks'
            ? { status: 200, ok: true, json: async () => ({ data: [] }) }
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

  it('refreshes tasks when another workspace session creates one', async () => {
    const sharedTask = {
      ...INITIAL_TASKS[0],
      id: 'shared-task-id',
      title: 'Task created in another session',
    };
    let taskListRequests = 0;
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/auth/me') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
          }),
        });
      }
      if (url === '/api/tasks') {
        taskListRequests += 1;
        return Promise.resolve({
          ok: true,
          json: async () => ({ data: taskListRequests === 1 ? [] : [sharedTask] }),
        });
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await screen.findByText('No tasks here yet');
    await waitFor(() => expect(socketMockState.handlers.has('activity:new')).toBe(true));
    act(() => {
      socketMockState.handlers.get('activity:new')?.({});
    });

    expect(await screen.findByText('Task created in another session')).toBeInTheDocument();
    expect(taskListRequests).toBe(2);
  });

  it('validates tasks and uploads image attachments before dispatching', async () => {
    const user = userEvent.setup();
    const createdTask = {
      id: 'created-task-id',
      title: 'Deploy telemetry trace collector',
      description: 'Deploy streaming OpenTelemetry collector across inference nodes.',
      priority: 'medium',
      status: 'queued',
      category: 'automation',
      agentPipeline: 'Orchestrator',
      maxTokens: 32768,
      dueDate: '2026-12-07',
      attachmentUrl: 'https://res.cloudinary.com/demo/image/upload/task.png',
      tags: ['otel-trace'],
      requireHumanApproval: false,
      progress: 0,
      createdAt: '2026-12-07T00:00:00.000Z',
    };
    const fetchMock = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/auth/me') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
          }),
        });
      }
      if (url === '/api/tasks' && options?.method === 'POST') {
        return Promise.resolve({ ok: true, json: async () => ({ data: createdTask }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ data: [] }) });
    });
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

    const attachmentInput = within(dialog).getByLabelText(/attachment/i);
    await user.upload(
      attachmentInput,
      new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'too-large.png', { type: 'image/png' }),
    );
    expect(within(dialog).getByText(/Attachments must be 5 MB or smaller/i)).toBeInTheDocument();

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
    const [url, options] = fetchMock.mock.calls.find(
      ([calledUrl, requestOptions]) => calledUrl === '/api/tasks' && requestOptions?.method === 'POST',
    ) as [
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

  it('shows a clear API error and allows retry when the backend returns an empty 500 response', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/auth/me') {
        attempts += 1;
        if (attempts === 1) {
          return Promise.resolve(new Response('', { status: 500 }));
        }
        return Promise.resolve(
          new Response(JSON.stringify({ data: null }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Unable to reach the PulseWorks API \(HTTP 500\)/i,
    );

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'PulseWorks AI' })).toBeInTheDocument();
  });

  it('persists tasks without attachments and uses the API task ID', async () => {
    const user = userEvent.setup();
    const persistedTask = {
      id: 'database-task-id',
      title: 'Persist this task',
      description: 'Store the task so other workspace sessions can see it.',
      priority: 'medium',
      status: 'queued',
      category: 'automation',
      agentPipeline: 'Orchestrator',
      maxTokens: 32768,
      dueDate: '2026-12-07',
      tags: ['shared'],
      requireHumanApproval: false,
      progress: 0,
      createdAt: '2026-12-07T00:00:00.000Z',
    };
    const fetchMock = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/auth/me') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: { id: 'member-1', name: 'Taylor User', email: 'taylor@example.com', role: 'member' },
          }),
        });
      }
      if (url === '/api/tasks' && options?.method === 'POST') {
        return Promise.resolve({ ok: true, json: async () => ({ data: persistedTask }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ data: [] }) });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await user.click(await screen.findByRole('button', { name: /new task/i }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/task title/i), persistedTask.title);
    await user.type(within(dialog).getByLabelText(/objective & instructions/i), persistedTask.description);
    await user.type(within(dialog).getByLabelText(/routing tags/i), 'shared{Enter}');
    await user.click(within(dialog).getByRole('button', { name: /dispatch task/i }));

    expect(await screen.findByRole('article', { name: `Task ${persistedTask.id}: ${persistedTask.title}` }))
      .toBeInTheDocument();
    const [, options] = fetchMock.mock.calls.find(
      ([url, requestOptions]) => url === '/api/tasks' && requestOptions?.method === 'POST',
    ) as [string, RequestInit];
    expect(options.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse(options.body as string)).toMatchObject({
      title: persistedTask.title,
      description: persistedTask.description,
      tags: ['shared'],
    });
  });
});

