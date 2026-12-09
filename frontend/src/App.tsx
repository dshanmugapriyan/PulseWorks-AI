import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnalyticsPage } from './components/AnalyticsPage';
import { AuthPage, type AuthUser } from './components/AuthPage';
import { Navbar } from './components/Navbar';
import { SettingsPage } from './components/SettingsPage';
import { Sidebar } from './components/Sidebar';
import { SystemBanner } from './components/SystemBanner';
import { TaskCard } from './components/TaskCard';
import { TaskCreationForm } from './components/TaskCreationForm';
import { apiUrl, appEnv } from './config/env';
import { parseApiJson } from './lib/http';
import { SystemBannerEngine } from './lib/systemBannerEngine';
import type { SidebarFilter, TaskItem, WorkspacePage } from './types/task';

function getWorkspacePage(): WorkspacePage {
  const page = window.location.hash.slice(2);
  return page === 'analytics' || page === 'settings' ? page : 'tasks';
}

async function requestTasks(): Promise<TaskItem[]> {
  const response = await fetch(apiUrl('/api/tasks'), { credentials: 'include' });
  const body = await parseApiJson<{ data?: unknown; error?: { message?: string } }>(
    response,
    'Unable to load tasks.',
  );
  if (!response.ok) {
    throw new Error(body.error?.message ?? 'Unable to load tasks.');
  }
  if (!Array.isArray(body.data)) {
    throw new Error('Task API returned data in an unexpected format.');
  }
  return body.data as TaskItem[];
}

export function App() {
  const [bannerEngine] = useState(
    () =>
      new SystemBannerEngine({
        enabled: appEnv.VITE_SYSTEM_BANNER_ENABLED,
        defaultSeverity: appEnv.VITE_SYSTEM_BANNER_DEFAULT_LEVEL,
        dismissible: appEnv.VITE_SYSTEM_BANNER_DISMISSIBLE,
        rotationIntervalMs: appEnv.VITE_SYSTEM_BANNER_POLL_INTERVAL_MS,
      }),
  );
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [taskError, setTaskError] = useState('');
  const [activePage, setActivePage] = useState<WorkspacePage>(getWorkspacePage);
  const [activeFilter, setActiveFilter] = useState<SidebarFilter>('all');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState('');

  const refreshTasks = useCallback(async () => {
    setTasks(await requestTasks());
    setTaskError('');
  }, []);

  const checkSession = useCallback(async () => {
    setAuthLoading(true);
    setAuthError('');
    try {
      const response = await fetch(apiUrl('/api/auth/me'), { credentials: 'include' });
      if (response.status === 401) {
        setUser(null);
        return;
      }
      const body = await parseApiJson<{ data?: AuthUser; error?: { message?: string } }>(
        response,
        'Unable to verify your session.',
      );
      if (!response.ok) {
        throw new Error(body.error?.message ?? 'Unable to verify your session.');
      }
      setUser(body.data ?? null);
    } catch (error: unknown) {
      setAuthError(error instanceof Error ? error.message : 'Unable to verify your session.');
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (!user) {
      setTasks([]);
      setTaskError('');
      return;
    }

    let active = true;
    requestTasks()
      .then((loadedTasks) => {
        if (active) {
          setTasks(loadedTasks);
          setTaskError('');
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setTaskError(error instanceof Error ? error.message : 'Unable to load tasks.');
        }
      });

    return () => {
      active = false;
    };
  }, [user]);

  const counts = useMemo(
    () => ({
      all: tasks.length,
      running: tasks.filter((task) => task.status === 'running').length,
      queued: tasks.filter((task) => task.status === 'queued').length,
      review: tasks.filter((task) => task.status === 'review').length,
      completed: tasks.filter((task) => task.status === 'completed').length,
    }),
    [tasks],
  );

  const visibleTasks = tasks.filter(
    (task) => activeFilter === 'all' || task.status === activeFilter,
  );

  useEffect(() => {
    const handleHashChange = () => setActivePage(getWorkspacePage());
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const navigateTo = (page: WorkspacePage) => {
    window.location.hash = `/${page}`;
    setActivePage(page);
    setMobileSidebarOpen(false);
  };

  const handleCreateTask = (newTask: TaskItem) => {
    setTasks((currentTasks) => [
      newTask,
      ...currentTasks.filter((task) => task.id !== newTask.id),
    ]);
    bannerEngine.pushNotice({
      id: `task-created-${newTask.id}`,
      severity: 'info',
      title: 'Task added to queue',
      message: `${newTask.title} is ready for ${newTask.agentPipeline}.`,
      dismissible: true,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleWorkspaceActivity = useCallback(() => {
    void refreshTasks().catch((error: unknown) => {
      setTaskError(error instanceof Error ? error.message : 'Unable to refresh tasks.');
    });
  }, [refreshTasks]);

  const handleLogout = async () => {
    try {
      const response = await fetch(apiUrl('/api/auth/logout'), { method: 'POST', credentials: 'include' });
      if (!response.ok) throw new Error('Unable to sign out. Please try again.');
      setAuthError('');
      setUser(null);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Unable to sign out.');
    }
  };

  if (authLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center text-sm text-slate-400">
        Checking your session...
      </main>
    );
  }

  if (!user) {
    if (authError) {
      return (
        <main className="flex min-h-screen items-center justify-center px-4">
          <div role="alert" className="max-w-md space-y-4 rounded-xl border border-rose-500/40 bg-rose-950/50 p-5 text-sm text-rose-200">
            <p>{authError}</p>
            <button
              type="button"
              onClick={() => void checkSession()}
              className="rounded-lg border border-rose-400/40 bg-rose-900/50 px-3 py-1.5 text-xs font-medium text-rose-100 transition hover:bg-rose-900"
            >
              Retry
            </button>
          </div>
        </main>
      );
    }
    return <AuthPage onAuthenticated={setUser} />;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <SystemBanner engine={bannerEngine} />
      <Navbar
        onOpenSidebar={() => setMobileSidebarOpen(true)}
        onOpenCreateModal={() => setCreateModalOpen(true)}
        showCreateTaskButton={activePage === 'tasks'}
        user={user}
        onLogout={handleLogout}
        onWorkspaceActivity={handleWorkspaceActivity}
      />

      <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-7xl">
        <Sidebar
          activePage={activePage}
          onSelectPage={navigateTo}
          activeFilter={activeFilter}
          onSelectFilter={setActiveFilter}
          counts={counts}
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
        />

        <main className="min-w-0 flex-1 px-4 py-8 sm:px-6 lg:px-10">
          {activePage === 'tasks' && (
            <>
              <div className="mb-6">
                <p className="text-sm font-medium text-cyan-400">Workspace</p>
                <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
                  AI tasks
                </h1>
                <p className="mt-2 text-sm text-slate-400">
                  Create and keep track of your AI tasks.
                </p>
              </div>

              <section aria-label="Task list">
                {taskError && (
                  <p role="alert" className="mb-4 text-sm text-rose-300">
                    {taskError}
                  </p>
                )}
                {visibleTasks.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 px-6 py-12 text-center">
                    <h2 className="font-medium text-white">No tasks here yet</h2>
                    <p className="mt-1 text-sm text-slate-400">
                      Create a task to get started.
                    </p>
                    <button
                      type="button"
                      onClick={() => setCreateModalOpen(true)}
                      className="mt-4 rounded-lg bg-cyan-400 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300"
                    >
                      Create task
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2">
                    {visibleTasks.map((task) => (
                      <TaskCard key={task.id} task={task} />
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
          {activePage === 'analytics' && <AnalyticsPage tasks={tasks} />}
          {activePage === 'settings' && <SettingsPage />}
        </main>
      </div>

      <TaskCreationForm
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreateTask={handleCreateTask}
      />
    </div>
  );
}

export default App;
