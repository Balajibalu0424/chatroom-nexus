'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ArrowLeft, ArrowUpRight, Check, CircleHelp, Expand, Focus, FolderOpen, Loader2, Monitor, Play, RefreshCw, ShieldCheck, Square, Terminal, X } from 'lucide-react'
import { REMOTE_MODES, remoteDevicePath, type RemoteDevice, type RemoteMode } from '@/lib/admin-remote'
import styles from './remote.module.css'

type ViewerState = 'idle' | 'launching' | 'loading' | 'loaded' | 'error' | 'ended' | 'expired'
type PendingAction = { kind: 'mode'; mode: RemoteMode } | { kind: 'reconnect' | 'end' | 'external' | 'back' }
const icons = { desktop: Monitor, terminal: Terminal, files: FolderOpen }

export function RemoteWorkspace({ device, initialMode, sessionExpiresAt }: {
  device: RemoteDevice; initialMode: RemoteMode; sessionExpiresAt: number
}) {
  const router = useRouter()
  const [mode, setMode] = useState(initialMode)
  const [state, setState] = useState<ViewerState>('idle')
  const [url, setUrl] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [auditRecorded, setAuditRecorded] = useState<boolean | null>(null)
  const [slow, setSlow] = useState(false)
  const [focus, setFocus] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [help, setHelp] = useState(false)
  const [online, setOnline] = useState(true)
  const [now, setNow] = useState(0)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const requestRef = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const remaining = Math.max(0, sessionExpiresAt - now)
  const ModeIcon = icons[mode]
  const busy = state === 'launching'

  function clearViewer() {
    generation.current += 1
    requestRef.current?.abort()
    setUrl(null)
    setStartedAt(null)
    setSlow(false)
  }

  useEffect(() => {
    let disposed = false
    function expire() {
      clearViewer(); setState('expired'); setPending(null)
      setMessage('Your admin session ended. Sign in again to start a new remote session.')
    }
    function tick() {
      const time = Date.now(); setNow(time)
      if (time >= sessionExpiresAt) expire()
    }
    tick()
    const timer = setInterval(tick, 1000)
    let checking = false
    let authController: AbortController | undefined
    async function checkAuth() {
      if (document.visibilityState === 'hidden' || checking) return
      if (Date.now() >= sessionExpiresAt) { expire(); return }
      checking = true
      authController = new AbortController()
      const timeout = setTimeout(() => authController?.abort(), 8000)
      try {
        const response = await fetch('/api/admin/session', { cache: 'no-store', signal: authController.signal })
        if (!disposed && response.status === 401) expire()
      } catch { /* The local expiration still applies when the network is unavailable. */ }
      finally { checking = false; clearTimeout(timeout) }
    }
    const authTimer = setInterval(checkAuth, 60_000)
    document.addEventListener('visibilitychange', checkAuth)
    window.addEventListener('focus', checkAuth)
    function network() {
      setOnline(navigator.onLine)
      if (!navigator.onLine) {
        clearViewer(); setState('ended')
        setMessage('You are offline. Reconnect to the internet, then start a fresh session.')
      }
    }
    network()
    window.addEventListener('online', network); window.addEventListener('offline', network)
    return () => {
      disposed = true; generation.current += 1; requestRef.current?.abort(); authController?.abort()
      clearInterval(timer); clearInterval(authTimer)
      document.removeEventListener('visibilitychange', checkAuth); window.removeEventListener('focus', checkAuth)
      window.removeEventListener('online', network); window.removeEventListener('offline', network)
    }
  }, [sessionExpiresAt])

  useEffect(() => {
    if (state !== 'loading') return
    const timer = setTimeout(() => setSlow(true), 15_000)
    return () => clearTimeout(timer)
  }, [state])

  useEffect(() => {
    if (!url) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [url])

  useEffect(() => {
    const update = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else if (workspaceRef.current?.requestFullscreen) await workspaceRef.current.requestFullscreen()
      else { setFocus(true); setMessage('Fullscreen is unavailable in this browser. Focus mode is enabled.') }
    } catch { setMessage('Fullscreen could not start. You can use focus mode instead.') }
  }

  async function launch(external = false) {
    if (busy || !online || state === 'expired' || Date.now() >= sessionExpiresAt) return
    let popup: Window | null = null
    if (external) {
      popup = window.open('about:blank', '_blank')
      if (!popup) { setMessage('Your browser blocked the new tab. Allow popups for this site and try again.'); return }
      popup.opener = null
    }
    clearViewer()
    const current = generation.current
    const controller = new AbortController()
    requestRef.current = controller
    setState('launching'); setMessage(''); setAuditRecorded(null)
    const timeout = setTimeout(() => controller.abort(), 15_000)
    try {
      const response = await fetch(`/api/admin/devices/${encodeURIComponent(device.id)}/launch`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }), cache: 'no-store', signal: controller.signal,
      })
      const data = await response.json()
      if (current !== generation.current) { popup?.close(); return }
      if (response.status === 401) {
        popup?.close(); setState('expired'); setMessage('Your admin session ended. Sign in again to continue.'); return
      }
      if (!response.ok) throw new Error(data.error || 'Unable to start the remote session.')
      if (Date.now() >= sessionExpiresAt || Date.now() >= Date.parse(data.tokenExpiresAt)) throw new Error('The launch link expired. Please try again.')
      setAuditRecorded(data.auditRecorded === true)
      if (popup) {
        popup.location.replace(data.url)
        setState('ended'); setMessage('Session opened in a new tab. Close that tab to end its remote connection. It is managed separately by MeshCentral.')
      } else {
        setUrl(data.url); setState('loading'); setStartedAt(Date.now())
      }
    } catch (error) {
      popup?.close()
      if (current !== generation.current) return
      setState('error')
      setMessage(controller.signal.aborted ? 'The session request timed out. Check your connection and try again.' : error instanceof Error ? error.message : 'Unable to start the remote session.')
    } finally { clearTimeout(timeout) }
  }

  function perform(action: PendingAction) {
    setPending(null)
    if (action.kind === 'mode') {
      clearViewer(); setState('idle'); setMode(action.mode); setMessage(''); setAuditRecorded(null)
      window.history.replaceState(null, '', remoteDevicePath(device.id, action.mode))
    } else if (action.kind === 'back') {
      clearViewer(); router.push('/admin')
    } else if (action.kind === 'end') {
      clearViewer(); setState('ended'); setMessage('Viewer closed. Your computer stays on. Any sessions in other tabs remain open.')
    } else void launch(action.kind === 'external')
  }

  function requestAction(action: PendingAction) {
    if (url) setPending(action)
    else perform(action)
  }

  const elapsed = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0
  const stateLabels: Record<ViewerState, string> = {
    idle: 'Ready to launch', launching: 'Preparing session', loading: 'Loading viewer', loaded: 'Viewer loaded',
    error: 'Launch failed', ended: 'Viewer closed', expired: 'Sign-in required',
  }

  return <main className={styles.app}>
    <div ref={workspaceRef} className={`${styles.workspace} ${focus ? styles.focusMode : ''}`}>
      <header className={styles.workspaceHeader}>
        <Link href="/admin" className={styles.quietLink} onClick={event => {
          if (url) { event.preventDefault(); setPending({ kind: 'back' }) }
        }}><ArrowLeft size={17} /> All devices</Link>
        <div className={styles.workspaceIdentity}><span className={styles.deviceIcon}><ModeIcon size={23} /></span><div><p className={styles.eyebrow}>REMOTE WORKSPACE</p><h1>{device.label}</h1></div></div>
        <span className={styles.badge}><ShieldCheck size={14} /> Admin access</span>
      </header>
      <div className={styles.toolbar}>
        <div className={styles.modeTabs} role="group" aria-label="Session mode">{REMOTE_MODES.map(item => {
          const Icon = icons[item.id]
          return <button key={item.id} aria-pressed={mode === item.id} disabled={busy || state === 'expired'} onClick={() => mode !== item.id && requestAction({ kind: 'mode', mode: item.id })}><Icon size={16} />{item.label}</button>
        })}</div>
        <div className={styles.tools}>
          <button className={styles.iconButton} aria-label="Focus remote screen" title="Focus remote screen" disabled={!url} onClick={() => iframeRef.current?.focus()}><Focus size={17} /></button>
          <button className={styles.iconButton} aria-label="Toggle focus mode" title="Toggle focus mode" aria-pressed={focus} onClick={() => setFocus(!focus)}><Monitor size={17} /></button>
          <button className={styles.iconButton} aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} title="Fullscreen" onClick={toggleFullscreen}><Expand size={17} /></button>
          <button className={styles.iconButton} aria-label="Reconnect session" title="Reconnect with a fresh session" disabled={busy || !device.configured || !online || state === 'expired'} onClick={() => requestAction({ kind: 'reconnect' })}><RefreshCw size={17} /></button>
          <button className={styles.iconButton} aria-label="Open session in new tab" title="Open in a new tab" disabled={busy || !device.configured || !online || state === 'expired'} onClick={() => requestAction({ kind: 'external' })}><ArrowUpRight size={18} /></button>
          <button className={styles.iconButton} aria-label="Session help" title="Session help" aria-expanded={help} onClick={() => setHelp(!help)}><CircleHelp size={17} /></button>
          <button className={styles.endButton} disabled={!url && !busy} onClick={() => requestAction({ kind: 'end' })}><Square size={13} /> End session</button>
        </div>
      </div>
      <div className={styles.statusbar} role="status"><span><i className={styles.statusDot} data-active={state === 'loaded'} />{stateLabels[state]}</span><span>{!online ? 'Browser offline' : startedAt ? `Viewer open ${Math.floor(elapsed / 60).toString().padStart(2, '0')}:${(elapsed % 60).toString().padStart(2, '0')}` : 'Choose a mode and start when ready'}</span></div>
      {message && <div className={styles.notice} role={state === 'error' ? 'alert' : 'status'}>{message}</div>}
      {auditRecorded === false && <div className={styles.notice} role="alert">The session was launched, but its audit record could not be saved. Launch history may be incomplete.</div>}
      {now > 0 && remaining > 0 && remaining < 300_000 && <div className={styles.notice}>Admin access expires in {Math.ceil(remaining / 60_000)} minute(s). Finish your work; this embedded viewer will close when access expires.</div>}
      {slow && <div className={styles.notice}>The viewer is taking longer than expected. Check session help, reconnect, or try opening it in a new tab.</div>}
      <section className={styles.viewer} aria-label={`${device.label} remote workspace`}>
        {url ? <>
          {state === 'loading' && <div className={styles.loadingOverlay}><Loader2 className={styles.spinning} size={25} /><span>Opening your {mode} viewer...</span></div>}
          <iframe ref={iframeRef} key={url} src={url} title={`${device.label} ${mode} viewer`} referrerPolicy="no-referrer" allow="clipboard-read; clipboard-write; fullscreen" allowFullScreen onLoad={() => { setState('loaded'); setSlow(false) }} onError={() => { clearViewer(); setState('error'); setMessage('The viewer could not load. Reconnect or try a new tab.') }} />
        </> : <div className={styles.launchScreen}>
          <div className={styles.launchIcon}><ModeIcon size={42} strokeWidth={1.3} /></div>
          <p className={styles.eyebrow}>{device.platform} / {mode}</p>
          <h2>{state === 'expired' ? 'Sign in to reconnect.' : busy ? 'Getting your workspace ready.' : device.configured ? 'Your computer, a click away.' : 'This device needs setup.'}</h2>
          <p>{state === 'expired' ? 'Your remote viewer has been closed.' : device.configured ? REMOTE_MODES.find(item => item.id === mode)?.description + '. Your computer must be awake and connected to the internet.' : 'Assign this device its MeshCentral node ID before starting a session.'}</p>
          {state === 'expired' ? <Link className={styles.primaryButton} href={`/admin/login?next=${encodeURIComponent(remoteDevicePath(device.id, mode))}`}>Sign in again <ArrowUpRight size={17} /></Link> : <button className={styles.primaryButton} disabled={busy || !device.configured || !online} onClick={() => void launch()}>{busy ? <Loader2 className={styles.spinning} size={17} /> : <Play size={17} />} {busy ? 'Preparing...' : 'Start session'}</button>}
          <span className={styles.caption}>An explicit launch opens a fresh, short-lived access link.</span>
        </div>}
      </section>
      <footer className={styles.workspaceFooter}><span><ShieldCheck size={13} /> {auditRecorded === true ? 'Launch recorded' : 'Private remote access'}</span><span>Device connection and remote controls are shown inside MeshCentral.</span></footer>
      {help && <section className={styles.helpPanel} aria-label="Session help panel"><div className={styles.sectionHeading}><h2>Session essentials</h2><button className={styles.iconButton} aria-label="Close session help" onClick={() => setHelp(false)}><X size={18} /></button></div><div className={styles.helpGrid}>
        <div><strong>Connect inside the viewer</strong><p>Use MeshCentral&apos;s Connect control after the viewer loads. A loaded viewer does not confirm a desktop connection. Screen selection, quality, clipboard, and special keys live in the remote toolbar.</p></div>
        <div><strong>Blank screen or login page?</strong><p>Check that your computer and MeshAgent are online. Reconnect for a fresh link. If your browser blocks embedded login, use Open session in new tab. Keep file transfers open until they finish.</p></div>
        <div><strong>Finish deliberately</strong><p>End session removes this viewer and closes its browser connection. It does not power off the computer or sign out other MeshCentral tabs. Close those tabs separately. Escape exits browser fullscreen.</p></div>
      </div></section>}
      <Dialog.Root open={pending !== null} onOpenChange={open => !open && setPending(null)}>
        <Dialog.Portal container={workspaceRef.current}>
          <Dialog.Overlay className={styles.dialogOverlay} />
          <Dialog.Content className={styles.confirmation}>
            <Dialog.Title>Close the current viewer?</Dialog.Title>
            <Dialog.Description>Changing modes, reconnecting, or ending the session closes this viewer. Finish any file transfers or unsaved work first. Your computer stays on.</Dialog.Description>
            <div className={styles.dialogActions}><Dialog.Close asChild><button className={styles.secondaryButton}>Keep working</button></Dialog.Close><button className={styles.primaryButton} onClick={() => pending && perform(pending)}><Check size={16} /> Continue</button></div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  </main>
}
