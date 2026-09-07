import { spawn } from 'node:child_process'
import { scryptSync } from 'node:crypto'

// Only the dedicated local QA server uses this synthetic catalog and test account.
const salt = Buffer.alloc(16, 21)
const hash = ['scrypt', 16384, 8, 1, salt.toString('base64url'), scryptSync('remote-qa-password', salt, 64).toString('base64url')].join('$')
const env = {
  ...process.env,
  ADMIN_USERNAME: 'remote-qa', ADMIN_PASSWORD_SCRYPT_BASE64: Buffer.from(hash).toString('base64'),
  ADMIN_SESSION_SECRET: 'remote-qa-session-secret-only-local',
  ADMIN_DEVICES_JSON_BASE64: Buffer.from(JSON.stringify([
    { id: 'desktop', label: 'Studio desktop', mesh_node_id: 'node//test-desktop', platform: 'windows' },
    { id: 'laptop', label: 'Travel laptop', mesh_node_id: 'node//test-laptop', platform: 'windows' },
  ])).toString('base64'),
  MESHCENTRAL_URL: '', MESHCENTRAL_USERID: '', MESHCENTRAL_LOGIN_TOKEN_KEY: '',
  SUPABASE_SERVICE_ROLE_KEY: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '',
}
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', '3100', '-H', '127.0.0.1'], { env, stdio: 'inherit' })
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal))
child.on('exit', code => process.exit(code ?? 0))
