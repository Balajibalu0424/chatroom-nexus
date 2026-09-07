import Link from 'next/link'
import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { getAdminSessionFromCookieStore } from '@/lib/admin-auth'
import { getAdminDeviceById, isPlaceholderMeshNodeId, normalizeAdminLaunchMode } from '@/lib/admin-devices'
import { RemoteWorkspace } from '@/components/admin/remote-workspace'

export const dynamic = 'force-dynamic'

export default async function AdminDevicePage({ params, searchParams }: {
  params: { id: string }; searchParams?: { mode?: string }
}) {
  const session = await getAdminSessionFromCookieStore(cookies())
  if (!session) redirect('/admin/login')
  let device
  try { device = await getAdminDeviceById(params.id) } catch {
    return <main className="mx-auto max-w-xl p-10"><h1 className="text-2xl font-semibold">Device catalog unavailable</h1>
      <p className="my-4">The device list could not be loaded. Return to the dashboard and try again.</p><Link href="/admin" className="underline">Back to devices</Link></main>
  }
  if (!device) notFound()
  return <RemoteWorkspace key={device.id} device={{
    id: device.id, label: device.label, platform: device.platform,
    configured: !isPlaceholderMeshNodeId(device.mesh_node_id), connection: 'unknown',
  }} initialMode={normalizeAdminLaunchMode(searchParams?.mode)} sessionExpiresAt={session.expiresAt} />
}
