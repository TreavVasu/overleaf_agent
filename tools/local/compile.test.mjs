import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { environments, root } from './environment.mjs'
import { hasTex } from './tex.mjs'

test('recompiles an unchanged document after a recoverable TeX error', async t => {
  if (!hasTex()) return t.skip('Requires latexmk and pdflatex')

  const directory = await mkdtemp(join(tmpdir(), 'overleaf-recompile-'))
  const cwd = process.cwd()
  const env = process.env
  t.after(async () => {
    process.chdir(cwd)
    process.env = env
    await rm(directory, { recursive: true, force: true })
  })

  // Load the real compiler with the same settings as the local launcher.
  process.env = environments(directory, { secret: () => 'unused' }).clsi
  process.chdir(join(root, 'services/clsi'))
  const { default: CompileManager } =
    await import('../../services/clsi/app/js/CompileManager.js')
  const { default: RequestParser } =
    await import('../../services/clsi/app/js/RequestParser.js')
  const path = 'subfolder/main.tex'
  const document = String.raw`\documentclass{article}
\begin{document}
Text before a recoverable error. \undefinedCommand
\end{document}`

  async function compile(syncType, resources, stopOnFirstError = false) {
    const request = await RequestParser.promises.parse({
      compile: {
        rootResourcePath: path,
        resources,
        options: { syncType, syncState: 'test', stopOnFirstError },
      },
    })
    request.project_id = 'test-project'
    const { outputFiles } = await CompileManager.promises.doCompileWithLock(
      request,
      {},
      {}
    )
    const build = join(process.env.CLSI_COMPILES_PATH, request.project_id)
    if (!outputFiles.some(file => file.path === 'output.log')) {
      assert.fail(await readFile(join(build, 'output.stdout'), 'utf8'))
    }
    const log = await readFile(join(build, 'output.log'), 'utf8')
    return { pdf: outputFiles.find(file => file.path === 'output.pdf'), log }
  }

  const first = await compile('full', [{ path, content: document }])
  assert.ok(first.pdf?.size > 0)
  assert.match(first.log, /Undefined control sequence/)
  const again = await compile('incremental', [])
  assert.ok(again.pdf?.size > 0)
  assert.notEqual(again.pdf.build, first.pdf.build)
  assert.match(again.log, /Undefined control sequence/)

  const stopped = await compile('incremental', [], true)
  assert.equal(stopped.pdf, undefined)
  assert.match(stopped.log, /Undefined control sequence/)

  const fixed = await compile('incremental', [
    { path, content: document.replace('\\undefinedCommand', 'Corrected.') },
  ])
  assert.ok(fixed.pdf?.size > 0)
  assert.doesNotMatch(fixed.log, /Undefined control sequence/)
  const cleanRepeat = await compile('incremental', [])
  assert.ok(cleanRepeat.pdf?.size > 0)
  assert.notEqual(cleanRepeat.pdf.build, fixed.pdf.build)
  assert.doesNotMatch(cleanRepeat.log, /Undefined control sequence/)
})
