'use client';
import type { AiTask } from './prompts';

import { apiUrl } from '../env';
import { cloudEnabled } from '../store/config';

let enabled: Promise<boolean> | null = null;
export function aiEnabled(): Promise<boolean> {
  const url = apiUrl('/api/ai');
  if (!url) return Promise.resolve(false);
  enabled ??= fetch(url)
    .then((r) => r.json())
    .then((d: { enabled?: boolean }) => Boolean(d.enabled))
    .catch(() => false);
  return enabled;
}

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
