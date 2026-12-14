import { spawn } from 'node:child_process'

// Explicit overrides take precedence over .env.local. No live services in chat QA.
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:3199', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'local-chat-qa-only',
  SUPABASE_SERVICE_ROLE_KEY: '', GIPHY_API_KEY: '',
  VAPID_PRIVATE_KEY: '', NEXT_PUBLIC_VAPID_PUBLIC_KEY: '',
}
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', '3200', '-H', '127.0.0.1'], { env, stdio: 'inherit' })
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal))
child.on('exit', code => process.exit(code ?? 0))
