import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { join, resolve } from 'node:path'

const local = resolve(import.meta.dirname, '../../.overleaf-local')
const version = 'v2026.12.04'
const platform =
  process.platform === 'darwin'
    ? 'darwin'
    : process.arch === 'arm64'
      ? 'linux-arm64'
      : 'linux-x86_64'
const checksums = {
  darwin: 'c6b2be2473875aca88d46377b02747ec894e74622179c47c5211841be5be6e73',
  'linux-arm64':
    '7e86d7474410d6f412d2ad22484b422916eac71443c295bda30a176009fdb4e9',
  'linux-x86_64':
    '4623bb08cc7f7e591005d057f926d88b037bc8693222eb577140122a5a6058ea',
}
const bin = {
  darwin: 'universal-darwin',
  'linux-arm64': 'aarch64-linux',
  'linux-x86_64': 'x86_64-linux',
}

const systemPath = [process.env.PATH, '/Library/TeX/texbin'].join(':')
const portableBin = join(local, 'TinyTeX/bin', bin[platform])

export function texPath() {
  return existsSync(portableBin) ? portableBin + ':' + systemPath : systemPath
}

export function hasTex(path = texPath()) {
  const opts = { env: { ...process.env, PATH: path }, stdio: 'ignore' }
  return (
    spawnSync('latexmk', ['-v'], opts).status === 0 &&
    spawnSync('pdflatex', ['--version'], opts).status === 0
  )
}

async function installTinyTex() {
  if (
    !['darwin', 'linux'].includes(process.platform) ||
    !['x64', 'arm64'].includes(process.arch)
  ) {
    throw new Error('Install TeX Live with latexmk and pdflatex on PATH.')
  }

  mkdirSync(local, { recursive: true, mode: 0o700 })
  const temp = mkdtempSync(join(local, 'install-'))
  try {
    const archive = join(temp, 'tex.tar.xz')
    const target = join(temp, 'tex')
    const url = `https://github.com/rstudio/tinytex-releases/releases/download/${version}/TinyTeX-${platform}-${version}.tar.xz`
    console.log(`Installing portable TinyTeX ${version} under ${local}`)
    execFileSync('curl', ['-fL', '--retry', '2', '-o', archive, url], {
      stdio: 'inherit',
    })
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(archive)) hash.update(chunk)
    if (hash.digest('hex') !== checksums[platform]) {
      throw new Error('TinyTeX checksum mismatch. Archive rejected.')
    }
    mkdirSync(target)
    execFileSync('tar', ['-xJf', archive, '--strip-components=1', '-C', target])
    if (!hasTex(join(target, 'bin', bin[platform]) + ':' + process.env.PATH)) {
      throw new Error(
        'TinyTeX verification failed. Check that Perl is installed.'
      )
    }
    renameSync(target, join(local, 'TinyTeX'))
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

if (import.meta.main && process.env.OVERLEAF_SKIP_TEX !== '1') {
  if (!hasTex()) await installTinyTex()
  // Only modify our own TeX distribution. A system TeX installation stays
  // under the control of the user's package manager.
  if (existsSync(portableBin) && !existsSync(join(portableBin, 'synctex'))) {
    const result = spawnSync(
      join(portableBin, 'tlmgr'),
      [
        '--repository',
        'https://mirror.ctan.org/systems/texlive/tlnet',
        'install',
        'synctex',
      ],
      {
        env: { ...process.env, PATH: texPath() },
        stdio: 'inherit',
        timeout: 120000,
      }
    )
    if (result.status !== 0) {
      console.warn(
        'SyncTeX could not be installed. PDF navigation is unavailable. Run npm run local:setup to retry.'
      )
    }
  }
}
