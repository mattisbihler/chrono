"use strict";

const SUPABASE_URL = 'https://xpesawqjueokyqqkioxt.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_liHWRDCPl85c0ARDjYrGYg_VQBkyfq-';

window.chronoSupabase = SUPABASE_URL !== 'YOUR_SUPABASE_URL' &&
  SUPABASE_PUBLISHABLE_KEY !== 'YOUR_SUPABASE_PUBLISHABLE_KEY' &&
  window.supabase?.createClient
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
  : null;
