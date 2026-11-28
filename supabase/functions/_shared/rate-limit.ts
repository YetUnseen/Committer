import { getServiceClient } from './supabase.ts';

export async function enforceRateLimit(key: string, maxRequests: number, windowSeconds: number): Promise<boolean> {
  const db = getServiceClient();
  const { data, error } = await db.rpc('check_rate_limit', {
    p_key: key,
    p_max_requests: maxRequests,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    // Fail closed on unexpected rate-limiter DB error
    return false;
  }

  return Boolean(data);
}
