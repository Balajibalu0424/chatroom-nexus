'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, ArrowRight, CircleHelp, Clock3, FolderOpen, Laptop, LogOut, Monitor, Radio, RefreshCw, Search, ShieldCheck, Star, Terminal, Wifi } from 'lucide-react'
import { remoteDevicePath, type RemoteOverview } from '@/lib/admin-remote'
import styles from './remote.module.css'

const connectionLabels = { online: 'Agent online', offline: 'Agent offline', unknown: 'Status unknown', unconfigured: 'Setup needed' }

export function RemoteDashboard({ username }: { username: string }) {
  const [overview, setOverview] = useState<RemoteOverview | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [favorites, setFavorites] = useState<string[]>([])
  const [help, setHelp] = useState(false)
  const [revision, setRevision] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`remote:favorites:${username}`) ?? '[]')
      if (Array.isArray(saved)) setFavorites(saved.filter(id => typeof id === 'string'))
    } catch { /* Storage can be unavailable in private browsing. */ }
  }, [username])

  useEffect(() => {
    let disposed = false
    let busy = false
    let controller: AbortController | undefined
    async function refresh() {
      if (busy || document.visibilityState === 'hidden') return
      busy = true
      setLoading(true)
      controller = new AbortController()
      const timeout = setTimeout(() => controller?.abort(), 15_000)
      try {
        const response = await fetch('/api/admin/overview', { cache: 'no-store', signal: controller.signal })
        if (response.status === 401) { window.location.assign('/admin/login'); return }
        if (!response.ok) throw new Error('Unable to refresh devices')
        const data: RemoteOverview = await response.json()
        if (!disposed) { setOverview(data); setError('') }
      } catch {
        if (!disposed) setError('Unable to refresh devices. Last reported statuses may be out of date.')
      } finally { clearTimeout(timeout); busy = false; if (!disposed) setLoading(false) }
    }
    void refresh()
    const interval = setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { disposed = true; controller?.abort(); clearInterval(interval); document.removeEventListener('visibilitychange', refresh) }
  }, [revision])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === '/' && !(event.target instanceof HTMLElement && event.target.closest('input,textarea,[contenteditable="true"]'))) {
        event.preventDefault(); searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function toggleFavorite(id: string) {
    const next = favorites.includes(id) ? favorites.filter(value => value !== id) : [...favorites, id]
    setFavorites(next)
    try { localStorage.setItem(`remote:favorites:${username}`, JSON.stringify(next)) } catch { /* Optional preference. */ }
  }

  const devices = (overview?.devices ?? []).filter(device =>
    `${device.label} ${device.platform}`.toLowerCase().includes(query.toLowerCase()) &&
    (filter === 'all' || (filter === 'favorites' ? favorites.includes(device.id) : device.connection === 'online'))
  ).sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)))
  const online = overview?.devices.filter(device => device.connection === 'online').length ?? 0

  return <main className={styles.app}>
    <div className={styles.dashboard}>
      <header className={styles.topbar}>
        <Link href="/admin" className={styles.brand}><span className={styles.brandMark}><Monitor size={19} /></span> chatroom <span className={styles.brandTag}>REMOTE</span></Link>
        <nav className={styles.topActions} aria-label="Admin navigation">
          <Link href="/" className={styles.quietLink}><ArrowDownLeft size={15} /> Chatrooms</Link>
          <span className={styles.user}><span className={styles.avatar}>{username.slice(0, 1).toUpperCase()}</span>{username}</span>
          <form action="/api/admin/logout" method="post"><button className={styles.iconButton} title="Sign out" aria-label="Sign out"><LogOut size={17} /></button></form>
        </nav>
      </header>
      <section className={styles.hero}>
        <div><p className={styles.eyebrow}><span className={styles.dot} /> YOUR PERSONAL CONTROL ROOM</p>
          <h1>Your desk.<br /><span>Anywhere.</span></h1>
          <p className={styles.heroDescription}>A familiar screen, wherever you are. Reach your computers,<br className={styles.desktopOnly} /> move files, and pick up where you left off.</p>
          <div className={styles.heroMeta}><ShieldCheck size={16} /> Private admin access <span>/</span> Powered by MeshCentral</div>
        </div>
        <div className={styles.heroArt} aria-hidden="true"><div className={styles.orbit} /><div className={styles.artScreen}><div className={styles.screenBar}><i /><i /><i /></div><Monitor size={48} strokeWidth={1} /><span>YOUR WORKSPACE</span><div className={styles.artLines}><i /><i /><i /></div></div><div className={styles.artChip}><Radio size={17} /> Within reach</div></div>
      </section>
      <section className={styles.metrics} aria-label="Remote access summary">
        <div><Monitor size={18} /><span>Registered devices</span><strong>{overview?.devices.length ?? '--'}</strong></div>
        <div><Wifi size={18} /><span>Agents online{error ? ' (last check)' : ''}</span><strong>{overview ? online : '--'}</strong></div>
        <div><ShieldCheck size={18} /><span>Gateway</span><strong className={styles.metricText}>{!overview ? 'Checking' : error ? 'Check failed' : overview.gateway === 'ready' ? 'Connected' : overview.gateway === 'unconfigured' ? 'Setup needed' : 'Unavailable'}</strong></div>
      </section>
      {error && <div className={styles.notice} role="alert">{error} <button onClick={() => setRevision(value => value + 1)}>Try again</button></div>}
      {overview && overview.gateway !== 'ready' && <div className={styles.notice}>Live status is unavailable. You can still try a session if your device is configured. <button onClick={() => setHelp(true)}>Connection help</button></div>}
      <div className={styles.contentGrid}>
        <section aria-labelledby="devices-heading">
          <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>01 / WORKSPACES</p><h2 id="devices-heading">Your devices</h2></div><button className={styles.iconButton} aria-label="Refresh device status" title="Refresh status" disabled={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw size={18} className={loading ? styles.spinning : ''} /></button></div>
          <div className={styles.filters}><label className={styles.search}><Search size={16} /><input ref={searchRef} placeholder="Find a device..." aria-label="Search devices" value={query} onChange={event => setQuery(event.target.value)} /><kbd>/</kbd></label>
            <div className={styles.filterTabs} role="group" aria-label="Filter devices">{[['all', 'All'], ['online', 'Online'], ['favorites', 'Favourites']].map(([id, label]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div>
          </div>
          <div className={styles.deviceGrid} aria-busy={loading}>
            {!overview && loading ? <div className={styles.empty}><RefreshCw className={styles.spinning} /><h3>Finding your devices</h3><p>Checking the gateway and device catalog.</p></div> : devices.length === 0 ? <div className={styles.empty}><Monitor /><h3>{overview?.devices.length ? 'No matching devices' : 'No devices available'}</h3><p>{overview?.devices.length ? 'Try another name or clear your filters.' : 'Check connection help to get your first computer ready.'}</p>{overview?.devices.length ? <button className={styles.secondaryButton} onClick={() => { setQuery(''); setFilter('all') }}>Clear filters</button> : <button className={styles.secondaryButton} onClick={() => setHelp(true)}>Connection help</button>}</div> : devices.map(device => <article key={device.id} className={styles.deviceCard}>
              <div className={styles.cardTop}><span className={styles.deviceIcon}>{/laptop/i.test(device.label) ? <Laptop size={28} strokeWidth={1.5} /> : <Monitor size={28} strokeWidth={1.5} />}</span><button className={styles.iconButton} aria-label={`${favorites.includes(device.id) ? 'Unfavourite' : 'Favourite'} ${device.label}`} aria-pressed={favorites.includes(device.id)} onClick={() => toggleFavorite(device.id)}><Star size={17} fill={favorites.includes(device.id) ? 'currentColor' : 'none'} /></button></div>
              <h3>{device.label}</h3><p className={styles.platform}>{device.platform} <span>/ Personal device</span></p>
              <div className={styles.deviceStatus} data-status={error ? 'unknown' : device.connection}><span />{error ? 'Status needs refresh' : connectionLabels[device.connection]}</div>
              {device.configured ? <><Link prefetch={false} className={styles.primaryButton} href={remoteDevicePath(device.id)}>Open desktop <ArrowUpRight size={17} /></Link><div className={styles.cardActions}><Link prefetch={false} href={remoteDevicePath(device.id, 'terminal')}><Terminal size={15} /> Terminal</Link><Link prefetch={false} href={remoteDevicePath(device.id, 'files')}><FolderOpen size={15} /> Files</Link></div></> : <button className={styles.secondaryButton} onClick={() => setHelp(true)}>Finish device setup <ArrowRight size={16} /></button>}
            </article>)}
          </div>
          <p className={styles.caption}>{overview ? `Last checked ${new Date(overview.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Refreshes every 30 seconds while visible.` : 'Device status comes from your MeshCentral gateway.'}</p>
        </section>
        <aside className={styles.sidePanel}>
          <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>02 / ACTIVITY</p><h2>Recent launches</h2></div><Clock3 size={18} /></div>
          <p className={styles.caption}>Launch requests, not confirmed connections.</p>
          {!overview ? <p className={styles.caption}>Loading activity...</p> : !overview.auditAvailable ? <div className={styles.notice}>Launch history is unavailable. Check audit storage in connection help.</div> : !overview.activity.length ? <div className={styles.activityEmpty}><Clock3 size={28} /><p>A fresh start.</p><span>Your remote launches will appear here.</span></div> : <ol className={styles.activity}>{overview.activity.map(item => <li key={item.id}><span className={styles.activityDot} /><div><strong>{item.deviceLabel}</strong><span>{item.action.replace('launch_', '')} requested</span></div><time dateTime={item.createdAt} title={new Date(item.createdAt).toLocaleString()}>{new Date(item.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}<br />{new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></li>)}</ol>}
          <div className={styles.helpCard}><CircleHelp size={22} /><h3>Make yourself at home.</h3><p>Fullscreen for focus. Files for the handoff. A terminal when you need to go deeper.</p><button className={styles.quietLink} aria-expanded={help} onClick={() => setHelp(!help)}>Connection help <ArrowUpRight size={15} /></button></div>
        </aside>
      </div>
      {help && <section className={styles.helpPanel} aria-label="Connection help"><div className={styles.sectionHeading}><h2>Get connected</h2><button className={styles.secondaryButton} onClick={() => setHelp(false)}>Close help</button></div><div className={styles.helpGrid}><div><strong>1. Keep your computer ready</strong><p>Power it on, connect it to the internet, and make sure the MeshAgent service is running. A sleeping or offline computer cannot accept a desktop session.</p></div><div><strong>2. Check the gateway</strong><p>The MeshCentral integration account needs access to this device. Login tokens and framing must be enabled. An unknown status can mean the gateway is unreachable or the account cannot see the device.</p></div><div><strong>3. Check session and history access</strong><p>If embedding is blocked, open a fresh session in a new tab from the workspace. If history is unavailable, check the server database connection and the admin audit table.</p></div></div></section>}
      <footer className={styles.footer}><span><ShieldCheck size={14} /> Your devices. Your access.</span><span>Remote workspace / MeshCentral</span></footer>
    </div>
  </main>
}
