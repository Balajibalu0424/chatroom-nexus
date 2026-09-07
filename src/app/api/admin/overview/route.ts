import { NextResponse } from 'next/server'
import { getAdminSessionFromCookieHeader } from '@/lib/admin-auth'
import { listAdminDevices } from '@/lib/admin-devices'
import { deviceConnection, getMeshSnapshot } from '@/lib/meshcentral-status'
import { getSupabaseAdminClient } from '@/lib/supabase-admin'
import type { RemoteActivity } from '@/lib/admin-remote'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }

export async function GET(request: Request) {
  const session = await getAdminSessionFromCookieHeader(request.headers.get('cookie'))
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  try {
    const [devices, snapshot, history] = await Promise.all([
      listAdminDevices(), getMeshSnapshot(),
      (async () => {
        try {
          const { data, error } = await getSupabaseAdminClient().from('admin_audit_logs')
            .select('id, action, device_id, metadata, created_at').eq('admin_username', session.username)
            .in('action', ['launch_desktop', 'launch_terminal', 'launch_files'])
            .order('created_at', { ascending: false }).limit(12).abortSignal(AbortSignal.timeout(5000))
          if (error) throw error
          return data
        } catch { return null }
      })(),
    ])
    const activity: RemoteActivity[] = (history ?? []).map(row => ({
      id: row.id, action: row.action, createdAt: row.created_at,
      deviceLabel: devices.find(device => device.id === (row.device_id ?? row.metadata?.catalog_device_id))?.label ?? 'Previously registered device',
    }))
    return NextResponse.json({
      devices: devices.map(device => deviceConnection(device, snapshot)), gateway: snapshot.gateway,
      checkedAt: snapshot.checkedAt, activity, auditAvailable: history !== null,
    }, { headers })
  } catch {
    return NextResponse.json({ error: 'Device catalog is temporarily unavailable. Try refreshing.' }, { status: 503, headers })
  }
}
