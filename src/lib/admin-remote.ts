export type RemoteMode = 'desktop' | 'terminal' | 'files'
export type DeviceConnection = 'online' | 'offline' | 'unknown' | 'unconfigured'

export interface RemoteDevice {
  id: string
  label: string
  platform: string
  configured: boolean
  connection: DeviceConnection
}

export interface RemoteActivity {
  id: string
  action: string
  deviceLabel: string
  createdAt: string
}

export interface RemoteOverview {
  devices: RemoteDevice[]
  gateway: 'ready' | 'unavailable' | 'unconfigured'
  checkedAt: string
  activity: RemoteActivity[]
  auditAvailable: boolean
}

export const REMOTE_MODES: { id: RemoteMode; label: string; description: string }[] = [
  { id: 'desktop', label: 'Desktop', description: 'See and control your screen' },
  { id: 'terminal', label: 'Terminal', description: 'Open a remote command line' },
  { id: 'files', label: 'Files', description: 'Browse and transfer files' },
]

export function safeAdminReturnPath(value: string | null): string {
  if (!value || !/^\/admin(?:\/|\?|$)/.test(value) || /[\\\r\n]/.test(value)) return '/admin'
  return value
}

export function remoteDevicePath(id: string, mode: RemoteMode = 'desktop'): string {
  return `/admin/devices/${encodeURIComponent(id)}?mode=${mode}`
}
