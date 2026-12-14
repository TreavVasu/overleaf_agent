import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  backupConfig,
  backupNow,
  restoreBackup,
  storageClient,
} from './backup.mjs'
import { environments, root, site } from './environment.mjs'
import { openStorage } from './storage.mjs'
import { hasTex } from './tex.mjs'

const services = {
  chat: 3010,
  clsi: 3013,
  docstore: 3016,
  'document-updater': 3003,
  filestore: 3009,
  'history-v1': 3100,
  notifications: 3042,
  'project-history': 3054,
  'real-time': 3026,
  web: 3000,
  webpack: 3808,
}
const web = join(root, 'services/web')
// A deployment builds the frontend once (see the Dockerfile) and serves it
// with a small static server and proxy in place of the Webpack dev server.
const prebuilt = process.env.OVERLEAF_PREBUILT_ASSETS === 'true'
const commands = {
  webpack: prebuilt
    ? [join(root, 'tools/local/front.mjs')]
    : [
        createRequire(join(web, 'package.json')).resolve(
          'webpack-cli/bin/cli.js'
        ),
        'serve',
        '--config',
        'webpack.config.dev.js',
      ],
  web: ['app.mjs'],
  notifications: ['app.ts'],
}

async function checkPort(port) {
  const probe = createServer()
  probe.listen(port, '127.0.0.1')
  try {
    await once(probe, 'listening')
  } catch (err) {
    if (err.code === 'EADDRINUSE')
      throw new Error(
        `Local port ${port} is already in use. Stop the other process before starting Overleaf.`
      )
    throw err
  }
  await new Promise(resolve => probe.close(resolve))
}

// Use the services' normal flush endpoints while their dependencies are up.
// Unprocessed edits are also included in the final SQLite checkpoint.
async function flushProjects(client) {
  const signal = AbortSignal.timeout(10000)
  for (const [prefix, port] of [
    ['DocsIn', services['document-updater']],
    ['ProjectHistory:Ops', services['project-history']],
  ]) {
    for (const key of await client.keys(`${prefix}:{*}`)) {
      const projectId = /\{([a-f0-9]{24})\}$/.exec(key)?.[1]
      if (!projectId) continue
      const response = await fetch(
        `http://127.0.0.1:${port}/project/${projectId}/flush`,
        {
          method: 'POST',
          signal,
          redirect: 'error',
        }
      )
      await response.body?.cancel()
      if (!response.ok)
        throw new Error(`${prefix} flush returned ${response.status}`)
    }
  }
}

async function stopChildren(children) {
  for (const { child } of children) child.kill('SIGTERM')
  const timeout = setTimeout(() => {
    for (const { child } of children) {
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    }
  }, 8000)
  await Promise.all(children.map(({ done }) => done))
  clearTimeout(timeout)
}

async function ready(name, port, signal) {
  const url =
    `http://127.0.0.1:${port}` +
    (name === 'webpack' ? '/manifest.json' : '/status')
  const deadline = Date.now() + 180000
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        redirect: 'manual',
      })
      if (response.ok) {
        if (name === 'webpack') {
          const manifest = await response.json()
          if (!manifest.entrypoints?.['main-style']?.assets?.css?.length) {
            throw new Error('Webpack failed to build the editor stylesheet.')
          }
        } else {
          await response.text()
        }
        return
      }
      await response.body.cancel()
    } catch (err) {
      if (err.cause?.code !== 'ECONNREFUSED' && err.name !== 'TimeoutError')
        throw err
    }
    await delay(300, null, { signal })
  }
  throw new Error(`Timed out waiting for ${name} on port ${port}`)
}

let runBackup

async function run() {
  const directory = resolve(
    process.env.OVERLEAF_LOCAL_DATA || join(root, '.overleaf-local/data')
  )
  const controller = new AbortController()
  const { signal } = controller
  const children = new Map()
  let storage, interval, saving
  let backupTimer, backingUp, lastDigest
  let started = false
  function stop() {
    controller.abort()
  }
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, stop)
  if (process.send) {
    process.on('disconnect', stop)
    process.channel.unref()
  }

  try {
    // CLSI also opens two local load reporting sockets.
    await Promise.all([...Object.values(services), 3048, 3049].map(checkPort))
    if (
      process.env.SANDBOXED_COMPILES === 'true' ||
      process.env.DOCKER_RUNNER === 'true'
    ) {
      throw new Error('This checkout only supports trusted local compiles.')
    }
    console.warn(
      'Trusted projects only. LaTeX runs on your computer without sandboxing.'
    )
    if (!hasTex())
      console.warn(
        'No latexmk or pdflatex. Run npm run local:setup for PDF compilation.'
      )
    const backup = backupConfig()
    const backupClient = backup && storageClient(backup.bucket)
    if (
      backup?.restore === 'auto' &&
      !existsSync(join(directory, 'state.sqlite'))
    ) {
      // A failed restore stops here: starting empty would later replace the
      // good backups with empty ones.
      console.log(`Looking for a backup in ${backup.bucket}…`)
      const name = await restoreBackup({
        directory,
        config: backup,
        client: backupClient,
      })
      console.log(name ? `Restored ${name}` : 'No backup yet. Starting fresh.')
    }
    console.log(`Starting local Overleaf with data in ${directory}`)
    storage = await openStorage(directory, err => controller.abort(err))
    runBackup = () => {
      if (!backup) return
      backingUp ??= backupNow({
        directory,
        storage,
        config: backup,
        client: backupClient,
        lastDigest,
      })
        .then(result => {
          lastDigest = result.digest
          if (!result.skipped)
            console.log(
              `Backed up to ${backup.bucket}/${result.name} (${(result.size / 1048576).toFixed(1)} MB)`
            )
        })
        .catch(err => console.warn('Backup failed:', err.message))
        .finally(() => {
          backingUp = undefined
        })
      return backingUp
    }
    const env = environments(directory, storage)
    interval = setInterval(() => {
      if (saving) return
      saving = storage
        .checkpoint()
        .catch(err => controller.abort(err))
        .finally(() => {
          saving = undefined
        })
    }, 1000)

    for (const name of Object.keys(services)) {
      signal.throwIfAborted()
      const child = spawn(process.execPath, commands[name] || ['app.js'], {
        cwd: name === 'webpack' ? web : join(root, 'services', name),
        env: env[name],
        stdio: ['ignore', 'inherit', 'inherit'],
        // Let the parent coordinate Ctrl+C and checkpoint after writers exit.
        detached: true,
      })
      child.once('error', err => controller.abort(err))
      const done = new Promise(resolve => {
        child.once('close', (code, reason) => {
          children.delete(name)
          controller.abort(
            new Error(`${name} stopped unexpectedly (${reason || code})`)
          )
          resolve()
        })
      })
      children.set(name, { child, done })
    }

    await Promise.all(
      Object.entries(services).map(([name, port]) => ready(name, port, signal))
    )
    signal.throwIfAborted()
    started = true
    console.log(
      `\nOverleaf is ready at ${site}/launchpad` +
        (process.env.OVERLEAF_SETUP_TOKEN
          ? '?token=<your OVERLEAF_SETUP_TOKEN>'
          : '') +
        '\nPress Ctrl+C to save and stop.\n'
    )
    process.send?.('ready')
    if (backup?.intervalMinutes > 0) {
      backupTimer = setInterval(runBackup, backup.intervalMinutes * 60000)
      backupTimer.unref()
    }
    if (!signal.aborted) await once(signal, 'abort')
    signal.throwIfAborted()
  } catch (err) {
    if (!signal.aborted || signal.reason.name !== 'AbortError')
      throw signal.reason || err
  } finally {
    stop()
    if (children.size) console.log('Stopping Overleaf and saving local data…')
    if (started && signal.reason.name === 'AbortError') {
      // Stop edit traffic first. Web still reads the Webpack manifest while
      // documents and history are being flushed.
      await stopChildren([children.get('real-time')].filter(Boolean))
      try {
        await flushProjects(storage.client)
      } catch (err) {
        console.warn(
          'Could not flush all projects. Saving the remaining queues in SQLite.',
          err
        )
      }
    }
    await stopChildren([...children.values()])
    clearInterval(interval)
    clearInterval(backupTimer)
    await saving
    // Every service has stopped, so this last backup is consistent.
    if (started && runBackup) {
      await backingUp
      console.log('Saving a final backup…')
      await runBackup()
    }
    await storage?.close()
  }
}

await run()
