import { useState } from 'react';
import { apiUrl } from '../config/env';
import { parseApiJson } from '../lib/http';
import type { TaskItem, TaskPriority, TaskStatus } from '../types/task';

interface TaskCardProps {
  task: TaskItem;
}

const STATUS_STYLES: Record<TaskStatus, string> = {
  queued: 'bg-slate-800 text-slate-300',
  running: 'bg-cyan-500/10 text-cyan-300',
  review: 'bg-violet-500/10 text-violet-300',
  completed: 'bg-emerald-500/10 text-emerald-300',
};

const PRIORITY_STYLES: Record<TaskPriority, string> = {
  low: 'text-slate-400',
  medium: 'text-sky-300',
  high: 'text-amber-300',
  critical: 'text-rose-300',
};

export function TaskCard({ task }: TaskCardProps) {
  const [summaryState, setSummaryState] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'success'; summary: string }
    | { status: 'error'; message: string }
  >({ status: 'idle' });

  const summarizeTask = async () => {
    setSummaryState({ status: 'loading' });
    try {
      const response = await fetch(apiUrl('/api/ai/summarize-task'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: task.title, description: task.description }),
      });
      const body = await parseApiJson<{ data?: { summary?: string }; error?: { message?: string } }>(
        response,
        'Unable to summarize this task.',
      );
      if (!response.ok) {
        throw new Error(body.error?.message ?? 'Unable to summarize this task.');
      }
      if (typeof body.data?.summary !== 'string' || !body.data.summary.trim()) {
        throw new Error('The AI service returned an empty summary.');
      }
      setSummaryState({ status: 'success', summary: body.data.summary });
    } catch (error) {
      setSummaryState({
        status: 'error',
        message: error instanceof Error ? error.message : 'Unable to summarize this task.',
      });
    }
  };

  return (
    <article
      aria-label={`Task ${task.id}: ${task.title}`}
      className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 transition hover:border-slate-700"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-mono text-xs text-slate-500">{task.id}</p>
          <h2 className="mt-2 font-medium leading-6 text-white">{task.title}</h2>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium capitalize ${STATUS_STYLES[task.status]}`}>
          {task.status === 'review' ? 'In review' : task.status}
        </span>
      </div>
      <p className="mt-2 line-clamp-2 text-sm leading-6 text-slate-400">{task.description}</p>
      <div className="mt-3">
        <button
          type="button"
          onClick={summarizeTask}
          disabled={summaryState.status === 'loading'}
          aria-label={`Summarize task ${task.title}`}
          className="rounded-md border border-cyan-500/30 px-3 py-1.5 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/10 disabled:cursor-wait disabled:opacity-60"
        >
          {summaryState.status === 'loading' ? 'Summarizing…' : 'AI summary'}
        </button>
        {summaryState.status === 'success' && (
          <p role="status" className="mt-2 text-sm leading-6 text-slate-300">
            {summaryState.summary}
          </p>
        )}
        {summaryState.status === 'error' && (
          <p role="alert" className="mt-2 text-sm text-rose-300">
            {summaryState.message}
          </p>
        )}
      </div>
      {task.attachmentUrl && (
        <a
          href={task.attachmentUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex items-center gap-2 text-xs text-cyan-300 hover:text-cyan-200"
        >
          <img
            src={task.attachmentUrl}
            alt=""
            className="h-10 w-10 rounded-md border border-slate-700 object-cover"
          />
          View attachment
        </a>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-800 pt-3 text-xs">
        <span className={`font-medium capitalize ${PRIORITY_STYLES[task.priority]}`}>
          {task.priority} priority
        </span>
        <span className="text-slate-500">{task.agentPipeline}</span>
        <span className="text-slate-500">{task.dueDate}</span>
      </div>
    </article>
  );
}
