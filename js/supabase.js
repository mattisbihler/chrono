"use strict";

// Supabase client shared by the play and create pages, exposed as window.chronoSupabase
// (null until the placeholders below are configured).
// The deploy workflow and dev/server.mjs replace these placeholders. Use only the
// publishable (anon) key here, never a service_role or secret key.
(() => {
  const SUPABASE_URL = 'YOUR_SUPABASE_URL';
  const SUPABASE_PUBLISHABLE_KEY = 'YOUR_SUPABASE_PUBLISHABLE_KEY';

  const isConfigured =
    SUPABASE_URL.startsWith('https://') &&
    Boolean(SUPABASE_PUBLISHABLE_KEY) &&
    !SUPABASE_PUBLISHABLE_KEY.startsWith('YOUR_');

  window.chronoSupabase = isConfigured && window.supabase?.createClient
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    : null;
})();
