const fs = require('node:fs')
const path = require('node:path')

function withAdminShortcut(config) {
  const next = structuredClone(config)
  const domainsKey = Object.keys(next).find(key => key.toLowerCase() === 'domains')
  const domain = next[domainsKey]?.['']
  if (!domain || typeof domain !== 'object' || Array.isArray(domain)) {
    throw new Error('Expected an existing MeshCentral default domain')
  }
  const redirectsKey = Object.keys(domain).find(key => key.toLowerCase() === 'redirects') || 'redirects'
  const redirects = domain[redirectsKey] ?? {}
  if (typeof redirects !== 'object' || Array.isArray(redirects)) {
    throw new Error('Expected a redirects object')
  }
  for (const name of ['admin', 'admin/']) {
    const existing = Object.keys(redirects).find(key => key.toLowerCase() === name)
    if (existing && redirects[existing] !== '/') {
      throw new Error('An admin shortcut already exists with a different destination')
    }
    redirects[existing || name] = '/'
  }
  domain[redirectsKey] = redirects
  return next
}

function main() {
  const file = path.resolve('/opt/meshcentral/meshcentral-data/config.json')
  const original = fs.readFileSync(file, 'utf8')
  const config = JSON.parse(original)
  const next = withAdminShortcut(config)
  if (JSON.stringify(config) === JSON.stringify(next)) {
    console.log('Admin shortcut is already configured; no restart needed.')
    return
  }
  if (!process.argv.includes('--apply')) {
    console.log('Dry run passed: only the /admin and /admin/ shortcuts will be added. Use --apply to save.')
    return
  }

  const stamp = new Date().toISOString().replace(/[^0-9]/g, '')
  const backup = `${file}.before-admin-${stamp}`
  const temporary = `${file}.admin-${stamp}.tmp`
  const stat = fs.statSync(file)
  // Keep credentials on the server and restrict the backup before writing any bytes.
  fs.writeFileSync(backup, original, { flag: 'wx', mode: 0o600 })
  try {
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    fs.chownSync(temporary, stat.uid, stat.gid)
    fs.chmodSync(temporary, stat.mode & 0o777)
    fs.renameSync(temporary, file)
  } catch (error) {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary)
    throw error
  }
  console.log(`Admin shortcuts saved. Backup: ${backup}. Restart MeshCentral to apply.`)
}

module.exports = { withAdminShortcut }
if (require.main === module || process.argv[1] === '-') main()
