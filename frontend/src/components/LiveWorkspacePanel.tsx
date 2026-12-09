import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bell, MessageCircle, Send, X } from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import { appEnv } from '../config/env';
import type { AuthUser } from './AuthPage';

interface WorkspaceActivity {
  id: string;
  type: string;
  message: string;
  actor: { id: string; name: string };
  createdAt: string;
}

interface WorkspaceMessage {
  id: string;
  text: string;
  actor: { id: string; name: string };
  createdAt: string;
}

interface WorkspaceHistory {
  activities: WorkspaceActivity[];
  messages: WorkspaceMessage[];
}

type PanelTab = 'activity' | 'chat';

interface LiveWorkspacePanelProps {
  user: AuthUser;
  onWorkspaceActivity: () => void;
}

function formatTime(date: string) {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(
    new Date(date),
  );
}

export function LiveWorkspacePanel({ user, onWorkspaceActivity }: LiveWorkspacePanelProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<PanelTab>('activity');
  const [connected, setConnected] = useState(false);
  const [activities, setActivities] = useState<WorkspaceActivity[]>([]);
  const [messages, setMessages] = useState<WorkspaceMessage[]>([]);
  const [unread, setUnread] = useState(0);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const socketRef = useRef<Socket | null>(null);
  const panelStateRef = useRef({ open, tab });
  panelStateRef.current = { open, tab };

  useEffect(() => {
    const socket = io(appEnv.VITE_API_BASE_URL || undefined, {
      path: '/api/socket.io',
      withCredentials: true,
    });
    socketRef.current = socket;
    socket.on('connect', () => {
      setConnected(true);
      setError('');
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (connectError: Error) => {
      setConnected(false);
      setError(connectError.message === 'UNAUTHENTICATED' ? 'Your session has expired.' : 'Unable to connect to live updates.');
    });
    socket.on('workspace:history', (history: WorkspaceHistory) => {
      setActivities(history.activities);
      setMessages(history.messages);
    });
    socket.on('activity:new', (activity: WorkspaceActivity) => {
      setActivities((current) => [activity, ...current].slice(0, 50));
      onWorkspaceActivity();
      if (!panelStateRef.current.open || panelStateRef.current.tab !== 'activity') {
        setUnread((count) => count + 1);
      }
    });
    socket.on('chat:new', (message: WorkspaceMessage) => {
      setMessages((current) => [...current, message].slice(-100));
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [onWorkspaceActivity, user.id]);

  const togglePanel = () => {
    setOpen((current) => !current);
    setUnread(0);
  };

  const selectTab = (nextTab: PanelTab) => {
    setTab(nextTab);
    if (nextTab === 'activity') setUnread(0);
  };

  const sendMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !connected) return;
    setError('');
    socketRef.current?.emit(
      'chat:send',
      { text },
      (response: { ok: boolean; error?: { message: string } }) => {
        if (!response.ok) {
          setError(response.error?.message ?? 'Unable to send your message.');
          return;
        }
        setDraft('');
      },
    );
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={togglePanel}
        aria-label="Open activity and chat"
        aria-expanded={open}
        className="relative rounded-lg p-2 text-slate-400 transition hover:bg-slate-900 hover:text-white"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan-400 px-1 text-[10px] font-bold text-slate-950">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <section
          aria-label="Workspace activity and chat"
          className="absolute right-0 top-full z-50 mt-3 flex max-h-[min(34rem,calc(100vh-6rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl shadow-black/50"
        >
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <div>
              <h2 className="font-semibold text-white">Workspace updates</h2>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
                <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                {connected ? 'Live' : 'Connecting'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close activity and chat"
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 border-b border-slate-800 p-1">
            <button
              type="button"
              onClick={() => selectTab('activity')}
              aria-pressed={tab === 'activity'}
              className={`flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm ${tab === 'activity' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'}`}
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              Activity
              {unread > 0 && <span className="rounded-full bg-cyan-400 px-1.5 text-xs text-slate-950">{unread}</span>}
            </button>
            <button
              type="button"
              onClick={() => selectTab('chat')}
              aria-pressed={tab === 'chat'}
              className={`flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm ${tab === 'chat' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'}`}
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Team chat
            </button>
          </div>

          {error && <p role="alert" className="border-b border-rose-500/30 bg-rose-950/40 px-4 py-2 text-xs text-rose-200">{error}</p>}

          {tab === 'activity' ? (
            <div className="min-h-40 flex-1 overflow-y-auto p-4">
              {activities.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">Workspace activity will appear here.</p>
              ) : (
                <ol aria-label="Recent workspace activity" className="space-y-4">
                  {activities.map((activity) => (
                    <li key={activity.id} className="flex gap-3">
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-cyan-400" />
                      <p className="min-w-0 flex-1 text-sm text-slate-300">
                        <span className="font-medium text-white">{activity.actor.name}</span> {activity.message}
                        <time className="mt-1 block text-xs text-slate-500" dateTime={activity.createdAt}>
                          {formatTime(activity.createdAt)}
                        </time>
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ) : (
            <>
              <div role="log" aria-label="Team chat messages" className="min-h-40 flex-1 space-y-3 overflow-y-auto p-4">
                {messages.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">Start a conversation with your workspace.</p>
                ) : (
                  messages.map((message) => (
                    <article key={message.id} className="rounded-lg bg-slate-950/70 px-3 py-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className={`text-xs font-medium ${message.actor.id === user.id ? 'text-cyan-300' : 'text-slate-300'}`}>
                          {message.actor.id === user.id ? 'You' : message.actor.name}
                        </p>
                        <time className="text-[10px] text-slate-500" dateTime={message.createdAt}>
                          {formatTime(message.createdAt)}
                        </time>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-200">{message.text}</p>
                    </article>
                  ))
                )}
              </div>
              <form onSubmit={sendMessage} className="flex gap-2 border-t border-slate-800 p-3">
                <input
                  aria-label="Chat message"
                  maxLength={1000}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Message your workspace..."
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none placeholder:text-slate-500 focus:border-cyan-400"
                />
                <button
                  type="submit"
                  disabled={!connected || !draft.trim()}
                  aria-label="Send message"
                  className="rounded-lg bg-cyan-400 p-2 text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            </>
          )}
        </section>
      )}
    </div>
  );
}
