import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config.js';

let cachedServiceClient: SupabaseClient | null = null;

export function getOptionalSupabaseClient(): SupabaseClient | null {
  if (cachedServiceClient) return cachedServiceClient;
  if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY) return null;
  cachedServiceClient = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedServiceClient;
}