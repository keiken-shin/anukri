/** What a chat found out and which pages it has read (`core/work.rs`). */
import { useEffect } from 'react';
import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { spans } from '@/utils/docs';

export interface WorkNote {
  id: string;
  run_id: string | null;
  text: string;
  made_by: 'model' | 'you';
  created_at: string;
}

export interface WorkRead {
  name: string;
  unit: 'page' | 'part' | 'file' | 'link';
  numbers: number[];
  total: number;
}

export interface Work {
  notes: WorkNote[];
  reads: WorkRead[];
}

/** A step of the plan. */
export interface Task {
  id: string;
  session_id: string;
  idx: number;
  text: string;
  status: 'todo' | 'doing' | 'done' | 'dropped';
  created_at: string;
  updated_at: string;
}

const NOTHING: Work = { notes: [], reads: [] };
const NO_TASKS: Task[] = [];

/** Of the chat on the screen. The chat page and the overview beside it show the same. */
export const useWorkStore = create<{ chat?: string; work: Work; tasks: Task[] }>(() => ({ work: NOTHING, tasks: NO_TASKS }));

/** Goes up with every reading and every change, so an older answer never lands on a newer one. */
let turn = 0;

export async function readWork(sessionId: string) {
  const mine = ++turn;
  const [work, tasks] = await Promise.all([invoke<Work>('get_work', { sessionId }), invoke<Task[]>('get_tasks', { sessionId })]);
  if (mine === turn) useWorkStore.setState({ chat: sessionId, work, tasks });
}

/** For the chat page: read it again whenever `key` changes. */
export function useReadWork(sessionId: string | undefined, key: string) {
  useEffect(() => {
    if (sessionId) readWork(sessionId).catch((e) => console.error('Could not read the work notes:', e));
  }, [sessionId, key]);
}

export const useWork = (sessionId: string | undefined) => useWorkStore((s) => (sessionId && s.chat === sessionId ? s.work : NOTHING));
export const useTasks = (sessionId: string | undefined) => useWorkStore((s) => (sessionId && s.chat === sessionId ? s.tasks : NO_TASKS));

/** Shows the new plan at once, and puts the old one back if it cannot be written. */
export async function saveTasks(sessionId: string, next: Task[]) {
  const before = useWorkStore.getState().tasks;
  const show = (tasks: Task[]) => useWorkStore.getState().chat === sessionId && useWorkStore.setState({ tasks });
  turn++;
  show(next);
  try {
    show(await invoke<Task[]>('set_tasks', { sessionId, tasks: next.map((t) => ({ text: t.text, status: t.status })) }));
  } catch (e) {
    show(before);
    throw e;
  }
}

/** How much of the opened documents was read. Null when none was. */
export function readSoFar(reads: WorkRead[]): { read: number; total: number; unit: string } | null {
  const docs = reads.filter((r) => r.unit === 'page' || r.unit === 'part');
  const total = docs.reduce((n, r) => n + r.total, 0);
  if (!total) return null;
  return { read: docs.reduce((n, r) => n + r.numbers.length, 0), total, unit: docs.every((r) => r.unit === 'part') ? 'parts' : 'pages' };
}

/** "188 of 240 pages", over every document that was opened. */
export function pagesRead(reads: WorkRead[]): string | null {
  const r = readSoFar(reads);
  return r && `${r.read === r.total ? 'all' : `${r.read} of`} ${r.total} ${r.unit}`;
}

/** 1, 2, 3, 7 as "1-3, 7". */
export const ranges = (numbers: number[]) => spans(numbers).map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');

export function readLine(r: WorkRead): string {
  if (r.unit === 'file' || r.unit === 'link') return r.name;
  return `${r.name}: ${r.numbers.length >= r.total ? `all ${r.total} ${r.unit}s` : `${r.unit}s ${ranges(r.numbers)} of ${r.total}`}`;
}

export function workAsMarkdown(work: Work, title: string): string {
  const reads = work.reads.map((r) => `- ${readLine(r)}`).join('\n');
  const notes = work.notes.map((n) => n.text.split('\n').map((l) => `- ${l.replace(/^[-*]\s+/, '')}`).join('\n')).join('\n');
  return [`# Work notes: ${title}`, reads && `## Read\n\n${reads}`, notes && `## Findings\n\n${notes}`].filter(Boolean).join('\n\n') + '\n';
}
