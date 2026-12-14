import Settings from '@overleaf/settings'

if (Settings.clsi?.dockerRunner) {
  throw new Error('This checkout only supports trusted local compiles.')
}

export { default } from './LocalCommandRunner.js'
