import { NextResponse } from 'next/server'
import { getAdminSessionFromCookieHeader } from '@/lib/admin-auth'

export const dynamic = 'force-dynamic'
export async function GET(request: Request) {
  const session = await getAdminSessionFromCookieHeader(request.headers.get('cookie'))
  return NextResponse.json(session ? { expiresAt: session.expiresAt } : { error: 'Unauthorized' }, {
    status: session ? 200 : 401, headers: { 'Cache-Control': 'private, no-store' },
  })
}
