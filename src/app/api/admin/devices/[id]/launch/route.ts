import { NextResponse } from 'next/server'

import { getAdminSessionFromCookieHeader } from '@/lib/admin-auth'
import { createAdminLaunchDescriptor, isAdminLaunchMode } from '@/lib/admin-devices'
import { getClientIp, getUserAgent } from '@/lib/admin-request'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }

interface LaunchRequestBody {
  mode?: string
}

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const session = await getAdminSessionFromCookieHeader(request.headers.get('cookie'))
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  }

  if (request.headers.get('origin') !== new URL(request.url).origin || request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Invalid request origin' }, { status: 403, headers })
  }

  let body: LaunchRequestBody = {}
  try {
    const value = await request.json()
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid body')
    body = value
  } catch {
    body = {}
  }

  const mode = body.mode
  if (typeof mode !== 'string' || !isAdminLaunchMode(mode)) {
    return NextResponse.json({ error: 'Invalid launch mode' }, { status: 400, headers })
  }

  try {
    const descriptor = await createAdminLaunchDescriptor({
      deviceId: params.id,
      mode,
      adminUsername: session.username,
      ipAddress: getClientIp(new Headers(request.headers)),
      userAgent: getUserAgent(new Headers(request.headers)),
    })

    return NextResponse.json({
      url: descriptor.url, mode: descriptor.mode, tokenExpiresAt: descriptor.tokenExpiresAt,
      auditRecorded: descriptor.auditRecorded, sessionExpiresAt: session.expiresAt,
    }, { headers })
  } catch (error) {
    if (error instanceof Error && error.message === 'Device not found') {
      return NextResponse.json({ error: 'Device not found' }, { status: 404, headers })
    }

    console.error('Admin remote launch failed')
    return NextResponse.json({ error: 'Unable to create remote session. Check the device setup and try again.' }, { status: 503, headers })
  }
}
