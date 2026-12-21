// Supabase client shared by the play and create pages.
// The deploy workflow and dev/server.mjs replace these placeholders. Use only the
// publishable (anon) key here, never a service_role or secret key.

const SUPABASE_URL = 'YOUR_SUPABASE_URL';
const SUPABASE_PUBLISHABLE_KEY = 'YOUR_SUPABASE_PUBLISHABLE_KEY';

export const isConfigured = SUPABASE_URL.startsWith('https://') && !SUPABASE_PUBLISHABLE_KEY.startsWith('YOUR_');

// Null until the placeholders are filled in, and when the script of the Supabase library did not load.
export const supabase = isConfigured && globalThis.supabase
  ? globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
  : null;
