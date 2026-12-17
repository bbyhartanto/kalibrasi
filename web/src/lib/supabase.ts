import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://dxbgvrvwjdrrhqmjwqqk.supabase.co';

export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  'sb_publishable_oVc9PIPFo70SMFTehqAHvQ_DdDMKx6B';

export const N8N_WEBHOOK_BASE =
  import.meta.env.VITE_N8N_WEBHOOK_BASE || 'http://localhost:5678/webhook';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});
