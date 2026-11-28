import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, isSupabaseConfigured } from './env';

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(env.supabaseUrl, env.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export class EdgeFunctionError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export async function invokeEdgeFunction<T>(
  name: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    body?: unknown;
  } = {},
): Promise<T> {
  if (!supabase) {
    throw new EdgeFunctionError(
      'NOT_CONFIGURED',
      'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to activate backend actions.',
      503,
    );
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const headers: Record<string, string> = {
    apikey: env.supabaseAnonKey,
    'Content-Type': 'application/json',
  };

  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  const method = options.method ?? 'POST';
  const res = await fetch(`${env.supabaseUrl}/functions/v1/${name}`, {
    method,
    headers,
    body: method !== 'GET' && options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const payload = await res.json().catch(() => ({}));

  if (!res.ok) {
    const errObj = payload?.error;
    throw new EdgeFunctionError(
      errObj?.code || 'EDGE_FUNCTION_ERROR',
      errObj?.message || `Edge Function ${name} failed with status ${res.status}`,
      res.status,
      errObj,
    );
  }

  return payload as T;
}
