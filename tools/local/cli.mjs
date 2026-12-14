import { fork } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'

// Keep the native document engine out of the terminal's process group.
// Otherwise Ctrl+C kills it before the services can flush pending edits.
const child = fork(new URL('./start.mjs', import.meta.url), {
  cwd: resolve(import.meta.dirname, '../..'),
  execArgv: ['--require', './.pnp.cjs', '--import', './.pnp.register.mjs'],
  detached: true,
})
function stop() {
  child.kill('SIGTERM')
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop)
if (process.send) {
  child.on('message', message => process.send(message))
  process.on('disconnect', stop)
  process.channel.unref()
}
const [code] = await once(child, 'close')
process.exitCode = code ?? 1
