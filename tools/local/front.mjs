// Serves a prebuilt frontend in place of the Webpack dev server: the built
// files from services/web/public, Socket.IO to real-time and everything else
// to web. It uses no dependencies so the deployed image needs no dev server.
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { connect } from 'node:net'
import { extname, join, normalize, sep } from 'node:path'

const types = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.pdf': 'application/pdf',
}

// Hop-by-hop headers belong to one connection and are never forwarded.
const hopHeaders = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

function forwardHeaders(req) {
  const headers = {}
  const extra = (req.headers.connection || '')
    .split(',')
    .map(name => name.trim().toLowerCase())
  for (const [name, value] of Object.entries(req.headers)) {
    if (!hopHeaders.has(name) && !extra.includes(name)) headers[name] = value
  }
  const client = req.socket.remoteAddress
  headers['x-forwarded-for'] = req.headers['x-forwarded-for']
    ? `${req.headers['x-forwarded-for']}, ${client}`
    : client
  // A load balancer in front (Cloud Run, an HTTPS proxy) says the scheme.
  headers['x-forwarded-proto'] =
    req.headers['x-forwarded-proto'] ||
    (req.socket.encrypted ? 'https' : 'http')
  headers['x-forwarded-host'] =
    req.headers['x-forwarded-host'] || req.headers.host
  return headers
}

// The file under public/ that answers a path, or null to ask web instead.
export async function findAsset(publicDir, pathname) {
  let path
  try {
    path = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (path.includes('\0')) return null
  const relative = normalize(path).replace(/^([/\\])+/, '')
  // Hidden files and anything outside public/ are never served.
  if (!relative || relative.split(sep).some(part => part.startsWith('.')))
    return null
  const file = join(publicDir, relative)
  if (!file.startsWith(publicDir + sep)) return null
  try {
    const info = await stat(file)
    return info.isFile() ? { file, info } : null
  } catch {
    return null
  }
}

async function serveAsset(req, res, asset) {
  const { file } = asset
  let { info } = asset
  const type = types[extname(file).toLowerCase()] || 'application/octet-stream'
  let body = file
  let encoding
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    try {
      const gz = await stat(file + '.gz')
      if (gz.isFile()) {
        body = file + '.gz'
        info = gz
        encoding = 'gzip'
      }
    } catch {}
  }
  // The development build keeps file names, so clients revalidate.
  const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}${encoding ? '-gz' : ''}"`
  const headers = {
    'content-type': type,
    'cache-control': 'no-cache',
    etag,
    'last-modified': info.mtime.toUTCString(),
    vary: 'Accept-Encoding',
    'x-content-type-options': 'nosniff',
  }
  if (encoding) headers['content-encoding'] = encoding
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers)
    return res.end()
  }
  headers['content-length'] = info.size
  res.writeHead(200, headers)
  if (req.method === 'HEAD') return res.end()
  const stream = createReadStream(body)
  stream.on('error', () => res.destroy())
  stream.pipe(res)
}

function proxy(req, res, port) {
  const upstream = request(
    {
      host: '127.0.0.1',
      port,
      method: req.method,
      path: req.url,
      headers: forwardHeaders(req),
    },
    response => {
      res.writeHead(
        response.statusCode,
        response.statusMessage,
        response.headers
      )
      response.pipe(res)
    }
  )
  upstream.on('error', () => {
    if (res.headersSent) return res.destroy()
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Overleaf is starting or restarting. Try again in a moment.')
  })
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy()
  })
  req.pipe(upstream)
}

// WebSocket upgrades go over a raw TCP connection after the request line.
function proxyUpgrade(req, socket, head, port) {
  const upstream = connect(port, '127.0.0.1', () => {
    const headers = forwardHeaders(req)
    headers.connection = 'Upgrade'
    headers.upgrade = req.headers.upgrade
    let text = `${req.method} ${req.url} HTTP/1.1\r\n`
    for (const [name, value] of Object.entries(headers)) {
      for (const one of [value].flat()) text += `${name}: ${one}\r\n`
    }
    upstream.write(text + '\r\n')
    if (head?.length) upstream.write(head)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
  // Either side closing ends the whole tunnel.
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
  upstream.on('close', () => socket.destroy())
  socket.on('close', () => upstream.destroy())
}

export function createFrontServer({ publicDir, webPort, realTimePort }) {
  const isSocket = url => url === '/socket.io' || url.startsWith('/socket.io/')
  const server = createServer(async (req, res) => {
    const pathname = (req.url || '/').split('?')[0]
    if (isSocket(pathname)) return proxy(req, res, realTimePort)
    if (req.method === 'GET' || req.method === 'HEAD') {
      const asset = await findAsset(publicDir, pathname)
      if (asset) return serveAsset(req, res, asset)
    }
    proxy(req, res, webPort)
  })
  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '/').split('?')[0]
    if (!isSocket(pathname)) return socket.destroy()
    proxyUpgrade(req, socket, head, realTimePort)
  })
  // Long editor sessions keep their sockets open.
  server.headersTimeout = 60000
  server.requestTimeout = 0
  return server
}

if (import.meta.main) {
  const server = createFrontServer({
    publicDir: join(import.meta.dirname, '../../services/web/public'),
    webPort: 3000,
    realTimePort: 3026,
  })
  const host = process.env.OVERLEAF_FRONT_HOST || '127.0.0.1'
  server.listen(3808, host)
  function stop() {
    server.close()
    server.closeAllConnections()
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}
