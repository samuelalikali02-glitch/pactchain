
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.REACT_APP_SUPABASE_URL;
const supabaseKey = process.env.REACT_APP_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    'Supabase URL or publishable key is missing. Check your app/.env file.'
  );
}

export const supabase = createClient(
  supabaseUrl,
  supabaseKey
);
