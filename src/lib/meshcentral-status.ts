import { createHash } from 'node:crypto'
import WebSocket from 'ws'
import { buildMeshCentralControlUrl } from '@/lib/meshcentral'
import type { AdminDevice } from '@/lib/types'
import type { RemoteDevice } from '@/lib/admin-remote'

interface MeshNode { _id: string; conn?: number }
interface MeshSnapshot {
  gateway: 'ready' | 'unavailable' | 'unconfigured'
  nodes: MeshNode[]
  checkedAt: string
}

export function parseMeshNodes(value: unknown): MeshNode[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid node inventory')
  const nodes: MeshNode[] = []
  for (const group of Object.values(value)) {
    if (!Array.isArray(group)) throw new Error('Invalid node group')
    for (const node of group) {
      if (!node || typeof node._id !== 'string') throw new Error('Invalid node')
      nodes.push({ _id: node._id, conn: typeof node.conn === 'number' ? node.conn : 0 })
    }
  }
  return nodes
}

export function deviceConnection(device: AdminDevice, snapshot: MeshSnapshot): RemoteDevice {
  const configured = Boolean(device.mesh_node_id.trim()) && !/^REPLACE_WITH_/i.test(device.mesh_node_id)
  // The catalog supports both full node/domain/id identifiers and MeshCentral's short IDs.
  const node = snapshot.nodes.find(node => node._id === device.mesh_node_id || node._id.split('/')[2] === device.mesh_node_id)
  return {
    id: device.id, label: device.label, platform: device.platform, configured,
    connection: !configured ? 'unconfigured' : snapshot.gateway !== 'ready' || !node ? 'unknown' : (node.conn! & 1) !== 0 ? 'online' : 'offline',
  }
}

export function readMeshNodes(url: string, timeoutMs = 6000): Promise<MeshNode[]> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { handshakeTimeout: timeoutMs, maxPayload: 2 * 1024 * 1024, followRedirects: false })
    let settled = false
    const finish = (nodes?: MeshNode[]) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      // Terminate the short-lived observer, including failed handshakes.
      socket.terminate()
      if (nodes) resolve(nodes)
      else reject(new Error('MeshCentral status unavailable'))
    }
    const timer = setTimeout(() => finish(), timeoutMs)
    socket.on('error', () => finish())
    socket.on('close', () => finish())
    socket.on('open', () => socket.send(JSON.stringify({ action: 'nodes', responseid: 'portal-status' })))
    socket.on('message', raw => {
      try {
        const message = JSON.parse(raw.toString())
        if (message.action === 'close') return finish()
        if (message.action !== 'nodes' || message.responseid !== 'portal-status') return
        if (message.result && message.result !== 'ok') return finish()
        finish(parseMeshNodes(message.nodes))
      } catch { finish() }
    })
  })
}

let cached: { key: string; until: number; value: Promise<MeshSnapshot> } | undefined

export async function getMeshSnapshot(): Promise<MeshSnapshot> {
  const baseUrl = process.env.MESHCENTRAL_URL
  const userId = process.env.MESHCENTRAL_USERID
  const keyHex = process.env.MESHCENTRAL_LOGIN_TOKEN_KEY
  if (!baseUrl || !userId || !keyHex) return { gateway: 'unconfigured', nodes: [], checkedAt: new Date().toISOString() }
  const key = createHash('sha256').update(JSON.stringify([baseUrl, userId, keyHex])).digest('hex')
  if (cached?.key === key && cached.until > Date.now()) return cached.value
  const value = (async (): Promise<MeshSnapshot> => {
    try {
      const nodes = await readMeshNodes(buildMeshCentralControlUrl(baseUrl, userId, keyHex))
      return { gateway: 'ready', nodes, checkedAt: new Date().toISOString() }
    } catch {
      // Never log a WebSocket error: it can contain the authentication URL.
      return { gateway: 'unavailable', nodes: [], checkedAt: new Date().toISOString() }
    }
  })()
  cached = { key, until: Date.now() + 20_000, value }
  return value
}
