/** The model's draft tools (`core/tools/drafts.rs`). */
export const DRAFT_TOOLS = ['write_draft', 'edit_draft'];

/** The draft id in a draft tool's result: its first field, so a trimmed preview of it still carries the id. */
export function draftIdIn(result: string): string | null {
  return result.match(/"draft_id"\s*:\s*"([^"]+)"/)?.[1] ?? null;
}

/** One version a run wrote. */
export interface DraftWrite {
  draftId: string;
  version: number;
  change: string;
}

/**
 * The draft versions one answer wrote, from its `write_draft` and `edit_draft`
 * calls. A call whose result is an error wrote nothing, so it gets no card.
 */
export function draftWrites(events: { type: string; calls?: any[]; results?: any[] }[]): DraftWrite[] {
  const out: DraftWrite[] = [];
  for (const ev of events) {
    if (ev.type !== 'tool_call') continue;
    for (const call of ev.calls ?? []) {
      if (!DRAFT_TOOLS.includes(call?.function?.name)) continue;
      const result = ev.results?.find((r: any) => r.tool_call_id === call.id) ?? (ev.calls!.length === 1 ? ev.results?.[0] : undefined);
      let parsed: any;
      try {
        parsed = JSON.parse(String(result?.content ?? ''));
      } catch {
        continue;
      }
      if (!parsed?.draft_id || parsed.error) continue;
      let args = call.function.arguments;
      try {
        if (typeof args === 'string') args = JSON.parse(args);
      } catch {
        args = {};
      }
      out.push({ draftId: parsed.draft_id, version: Number(parsed.version), change: String(args?.change ?? '') });
    }
  }
  return out;
}
