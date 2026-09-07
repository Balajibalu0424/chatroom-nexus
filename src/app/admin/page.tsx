import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getAdminSessionFromCookieStore } from '@/lib/admin-auth'
import { RemoteDashboard } from '@/components/admin/remote-dashboard'

export const dynamic = 'force-dynamic'

export default async function AdminDashboardPage() {
  const session = await getAdminSessionFromCookieStore(cookies())
  if (!session) redirect('/admin/login')
  return <RemoteDashboard username={session.username} />
}
