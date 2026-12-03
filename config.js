// Supabase → Project Settings → API.
// The anon (public) key is designed to be shipped in a browser; it's safe here
// because setup.sql enables RLS on the raw tables and only exposes two functions.
// NEVER put the service_role key in this file.
export const SUPABASE_URL = "https://xteulmmhsbbvyqiskapp.supabase.co";
export const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh0ZXVsbW1oc2JidnlxaXNrYXBwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMyODY3MTgsImV4cCI6MjEwODg2MjcxOH0.Ym3jBoTCCuYbwHJ3Ns1TcckQkrFV7webN9UgWtpfjM0";
