// Lightweight server-side env loader: if GOOGLE_CLOUD_VISION_API_KEY
// is missing at runtime (e.g., when running in an environment where
// .env.local isn't automatically loaded), try to hydrate from the
// local .env.local file for development convenience.
function loadEnvLocalIfMissing() {
  // Only execute on the server
  if (typeof window !== 'undefined') return;
  if (process.env.GOOGLE_CLOUD_VISION_API_KEY) return;
  try {
    const fs = require('fs');
    const path = require('path');
    const envLocalPath = path.resolve(process.cwd(), '.env.local');
    if (fs.existsSync(envLocalPath)) {
      const content = fs.readFileSync(envLocalPath, { encoding: 'utf8' });
      content.split(/\r?\n/).forEach((line: string) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return;
        const idx = trimmed.indexOf('=');
        if (idx <= 0) return;
        const key = trimmed.substring(0, idx).trim();
        const val = trimmed.substring(idx + 1).trim();
        if (key && typeof process.env[key] === 'undefined') {
          process.env[key] = val;
        }
      });
    }
  } catch {
    // Do not fail startup if env loading fails; fall back to existing behavior
  }
}

export function validateEnv() {
  loadEnvLocalIfMissing();
  const requiredEnvVars = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_ANON_KEY',
    // Note: code uses NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY in getSupabaseAdmin
    'NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY',
    'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_STRIPE_BUTTON_ID',
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'NEXT_PUBLIC_APP_URL',
    // Parsing requirement
    'GOOGLE_CLOUD_VISION_API_KEY'
  ];

  // AI features
  requiredEnvVars.push('OPENAI_API_KEY');

  for (const envVar of requiredEnvVars) {
    if (!process.env[envVar]) {
      throw new Error(`Missing required environment variable: ${envVar}`);
    }
  }

  // Dev-time check: if running locally, optionally validate Vision API key by
  // exercising a lightweight endpoint. This is non-blocking and only runs when
  // RUN_VISION_KEY_CHECK is truthy in dev environments.
  if (process.env.RUN_VISION_KEY_CHECK === 'true' && process.env.NODE_ENV !== 'production') {
    (async () => {
      try {
        const apiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;
        if (!apiKey) return;
        const res = await fetch('https://vision.googleapis.com/v1/images:annotate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-goog-api-key': apiKey },
          body: JSON.stringify({ requests: [{ image: { content: '' }, features: [{ type: 'TEXT_DETECTION' }] }] })
        });
        // don't throw on failure — just warn
        if (!res.ok) {
          console.warn('[Env] Vision API key check failed during dev-time validation');
        }
      } catch (err) {
        console.warn('[Env] Vision API key validation encountered an error:', err);
      }
    })();
  }
} 