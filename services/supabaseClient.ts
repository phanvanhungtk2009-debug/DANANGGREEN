import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL?.trim();
const key = process.env.SUPABASE_SECRET_KEY?.trim();
if (Boolean(url) !== Boolean(key)) {
  throw new Error('Set SUPABASE_URL and SUPABASE_SECRET_KEY together on the server.');
}
if (url && (!key || (!key.startsWith('sb_secret_') && !key.startsWith('eyJ')))) {
  throw new Error('SUPABASE_SECRET_KEY must be a server-side secret key.');
}

export const supabase = url && key ? createClient(url, key, {
  auth: { autoRefreshToken: false, persistSession: false },
}) : null;
