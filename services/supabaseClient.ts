import { createClient } from '@supabase/supabase-js';

const usePreviewDatabase = Boolean(process.env.VERCEL) && process.env.VERCEL_ENV !== 'production';
const url = (usePreviewDatabase ? process.env.DNG_PREVIEW_SUPABASE_URL : process.env.SUPABASE_URL)?.trim();
const key = (usePreviewDatabase ? process.env.DNG_PREVIEW_SUPABASE_SECRET_KEY : process.env.SUPABASE_SECRET_KEY)?.trim();
if (Boolean(url) !== Boolean(key)) {
  throw new Error(usePreviewDatabase
    ? 'Set DNG_PREVIEW_SUPABASE_URL and DNG_PREVIEW_SUPABASE_SECRET_KEY together.'
    : 'Set SUPABASE_URL and SUPABASE_SECRET_KEY together on the server.');
}
if (url && (!key || (!key.startsWith('sb_secret_') && !key.startsWith('eyJ')))) {
  throw new Error('Use a server-side Supabase secret key.');
}

export const supabase = url && key ? createClient(url, key, {
  auth: { autoRefreshToken: false, persistSession: false },
}) : null;
