import { useState, type FormEvent } from 'react';
import { FileText, MessageCircle } from 'lucide-react';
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
  const [question, setQuestion] = useState('');
  const [questionState, setQuestionState] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'success'; answer: string; sources: Array<{ id: number; chunk: number; excerpt: string }> }
    | { status: 'error'; message: string }
  >({ status: 'idle' });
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

  const askQuestion = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedQuestion = question.trim();
    if (trimmedQuestion.length < 3) {
      setQuestionState({
        status: 'error',
        message: 'Enter at least 3 characters to ask a question.',
      });
      return;
    }
    setQuestionState({ status: 'loading' });
    try {
      const response = await fetch(apiUrl('/api/ai/ask-attachment'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: task.id, question: trimmedQuestion }),
      });
      const body = await parseApiJson<{
        data?: { answer?: string; sources?: Array<{ id: number; chunk: number; excerpt: string }> };
        error?: { message?: string };
      }>(response, 'Unable to answer this question.');
      if (!response.ok) {
        throw new Error(body.error?.message ?? 'Unable to answer this question.');
      }
      if (
        typeof body.data?.answer !== 'string' ||
        !body.data.answer.trim() ||
        !Array.isArray(body.data.sources)
      ) {
        throw new Error('The AI service returned an invalid answer.');
      }
      setQuestionState({ status: 'success', answer: body.data.answer, sources: body.data.sources });
    } catch (error) {
      setQuestionState({
        status: 'error',
        message: error instanceof Error ? error.message : 'Unable to answer this question.',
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
        <div className="mt-3">
          <a
            href={task.attachmentUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 text-xs text-cyan-300 hover:text-cyan-200"
          >
            {task.attachmentKind === 'document' ? (
              <FileText aria-hidden="true" className="h-5 w-5" />
            ) : (
              <img
                src={task.attachmentUrl}
                alt=""
                className="h-10 w-10 rounded-md border border-slate-700 object-cover"
              />
            )}
            {task.attachmentName || 'View attachment'}
          </a>
          {task.attachmentKind === 'document' && (
            <section aria-label={`Questions about ${task.attachmentName || 'attachment'}`} className="mt-3">
              <form onSubmit={askQuestion} className="flex flex-col gap-2 sm:flex-row">
                <label htmlFor={`attachment-question-${task.id}`} className="sr-only">
                  Ask a question about {task.attachmentName || 'this document'}
                </label>
                <input
                  id={`attachment-question-${task.id}`}
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  minLength={3}
                  maxLength={1000}
                  required
                  placeholder="Ask a question about this document..."
                  className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={questionState.status === 'loading'}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-500/30 px-3 py-2 text-xs font-medium text-cyan-300 hover:bg-cyan-500/10 disabled:cursor-wait disabled:opacity-60"
                >
                  <MessageCircle aria-hidden="true" className="h-4 w-4" />
                  {questionState.status === 'loading' ? 'Searching...' : 'Ask'}
                </button>
              </form>
              {questionState.status === 'success' && (
                <div role="status" className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <p className="whitespace-pre-wrap text-sm leading-6 text-slate-200">{questionState.answer}</p>
                  {questionState.sources.length > 0 && (
                    <ul aria-label="Answer sources" className="mt-2 space-y-1 text-xs text-slate-500">
                      {questionState.sources.map((source) => (
                        <li key={source.id}>
                          Source {source.id} · document section {source.chunk}: {source.excerpt}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {questionState.status === 'error' && (
                <p role="alert" className="mt-2 text-sm text-rose-300">
                  {questionState.message}
                </p>
              )}
            </section>
          )}
        </div>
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
