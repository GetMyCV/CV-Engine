'use client';
import type { AiTask } from './prompts';

import { apiUrl } from '../env';
import { cloudEnabled } from '../store/config';

/** What the API said when asked: whether it can run, and which model answers. */
export type AiInfo = { enabled: boolean; provider: 'anthropic' | 'workers-ai' | 'none'; label: string };

const OFF: AiInfo = { enabled: false, provider: 'none', label: 'AI' };

let info: Promise<AiInfo> | null = null;

/**
 * Asked once per page. The label matters: a deployment running on
 * Cloudflare's own models must not have its work credited to Claude.
 */
export function aiInfo(): Promise<AiInfo> {
  const url = apiUrl('/api/ai');
  if (!url) return Promise.resolve(OFF);
  info ??= fetch(url)
    .then((r) => r.json())
    .then((d: Partial<AiInfo>) => ({
      enabled: Boolean(d.enabled),
      provider: d.provider ?? (d.enabled ? 'anthropic' : 'none'),
      label: d.label || (d.enabled ? 'Claude' : 'AI'),
    }))
    .catch(() => OFF);
  return info;
}

export const aiEnabled = (): Promise<boolean> => aiInfo().then((i) => i.enabled);

/**
 * The signed-in administrator's Supabase session.
 *
 * The API holds a paid key, so it will not spend anything for a caller it
 * cannot identify. The token is the one Supabase already issued to this
 * browser; the API hands it back to Supabase to check before doing any work.
 */
async function sessionToken(): Promise<string | null> {
  if (!cloudEnabled) return null;
  try {
    const { supabase } = await import('../store/supabase');
    const { data } = await supabase().auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function runAi(task: AiTask, input: Record<string, string>): Promise<string> {
  const url = apiUrl('/api/ai');
  if (!url) throw new Error('AI is not available on this site.');
  // Send the session when there is one and let the API decide. The Worker
  // holding the shared key refuses without it; a local server running on the
  // developer's own key has nobody to authenticate and does not ask. Deciding
  // here instead would lock local and self-hosted copies out of their own AI.
  const token = await sessionToken();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ task, input }),
  });
  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!res.ok || !data.text) throw new Error(data.error === 'not-configured' ? 'AI is not configured on this server.' : data.error || 'AI request failed');
  return data.text;
}
