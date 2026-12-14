import { mkdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { texPath } from './tex.mjs'

export const root = resolve(import.meta.dirname, '../..')
// The address people open. A deployment sets its public HTTPS URL.
export const site = siteUrl(process.env.OVERLEAF_SITE_URL)

function siteUrl(value) {
  if (!value) return 'http://127.0.0.1:3808'
  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error(
      'OVERLEAF_SITE_URL must be an origin such as https://overleaf.example.com'
    )
  }
  return url.origin
}

export function environments(directory, storage) {
  const base = realpathSync(directory)
  function folder(name) {
    const path = join(base, name)
    mkdirSync(path, { recursive: true, mode: 0o700 })
    return path
  }

  // Do not inherit a deployment's database URLs, cloud credentials or
  // container settings. The compiler also needs no application secrets.
  const common = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    LANG: process.env.LANG,
    TMPDIR: process.env.TMPDIR,
    NODE_ENV: 'development',
    NODE_OPTIONS: `--require "${root}/.pnp.cjs" --import "${root}/.pnp.register.mjs" --disable-warning=DEP0040 --disable-warning=DEP0060`,
    LOG_LEVEL: process.env.LOG_LEVEL || 'error',
    LISTEN_ADDRESS: '127.0.0.1',
    GRACEFUL_SHUTDOWN_DELAY_SECONDS: '1',
  }
  const documentStore = { ...common, MONGO_CONNECTION_STRING: storage.uri }
  const shared = {
    ...documentStore,
    REDIS_HOST: common.LISTEN_ADDRESS,
    REDIS_PORT: storage.port,
    WEB_API_USER: 'overleaf',
    WEB_API_PASSWORD: storage.secret('web-api'),
    V1_HISTORY_PASSWORD: storage.secret('history'),
  }
  const sessions = {
    ...shared,
    SESSION_SECRET: storage.secret('sessions'),
    COOKIE_NAME: 'overleaf.local.sid',
  }
  const blobs = {
    OVERLEAF_EDITOR_PROJECT_BLOBS_BUCKET: folder('history/projects'),
    OVERLEAF_EDITOR_BLOBS_BUCKET: folder('history/global'),
  }
  const paths = {
    OVERLEAF_CONFIG: join(import.meta.dirname, 'settings.cjs'),
    UPLOAD_FOLDER: folder('uploads'),
    DUMP_FOLDER: folder('dump'),
  }

  return {
    webpack: {
      ...common,
      // Used by the front server that replaces Webpack in a deployment.
      OVERLEAF_FRONT_HOST: process.env.OVERLEAF_FRONT_HOST || '127.0.0.1',
      NODE_OPTIONS: common.NODE_OPTIONS + ' --max-old-space-size=5120',
      SOURCE_MAPS: process.env.SOURCE_MAPS,
    },
    chat: documentStore,
    notifications: documentStore,
    docstore: {
      ...documentStore,
      BACKEND: 'fs',
      BUCKET_NAME: folder('archives'),
    },
    filestore: {
      ...common,
      ...paths,
      ...blobs,
      BACKEND: 'fs',
      TEMPLATE_FILES_BUCKET_NAME: folder('templates'),
    },
    clsi: {
      ...common,
      ...paths,
      PATH: texPath(),
      REQ_VALIDATION_MODE: 'enforce',
      CLSI_SERVER_ID: 'local',
      CLSI_COMPILES_PATH: folder('compiles'),
      CLSI_CACHE_PATH: folder('cache'),
      CLSI_OUTPUT_PATH: folder('output'),
      CLSI_UPLOAD_PATH: paths.UPLOAD_FOLDER,
      DOWNLOAD_HOST: 'http://127.0.0.1:3013',
    },
    'document-updater': {
      ...shared,
      CONTINUOUS_BACKGROUND_FLUSH: 'true',
    },
    'project-history': {
      ...shared,
      UPLOAD_FOLDER: paths.UPLOAD_FOLDER,
    },
    'history-v1': {
      ...shared,
      ...blobs,
      // Avoid the upstream development profile's Postgres and backup stores.
      NODE_ENV: 'production',
      PERSISTOR_BACKEND: 'fs',
      // Filestore reads history blobs by their nested object keys. A flat
      // filesystem layout works for history alone but breaks compile inputs.
      NODE_CONFIG: JSON.stringify({
        persistor: { useSubdirectories: true },
        useDeleteObjects: 'false',
      }),
      OVERLEAF_EDITOR_CHUNKS_BUCKET: folder('history/chunks'),
      OVERLEAF_EDITOR_ZIPS_BUCKET: folder('history/zips'),
      STAGING_PASSWORD: shared.V1_HISTORY_PASSWORD,
      OT_JWT_AUTH_KEY: storage.secret('jwt'),
      OT_JWT_AUTH_ALG: 'HS256',
      HISTORY_REDIS_HOST: shared.REDIS_HOST,
      HISTORY_REDIS_PORT: shared.REDIS_PORT,
      QUEUES_REDIS_HOST: shared.REDIS_HOST,
      QUEUES_REDIS_PORT: shared.REDIS_PORT,
      PROJECT_HISTORY_HOST: common.LISTEN_ADDRESS,
    },
    'real-time': {
      ...sessions,
      REAL_TIME_ALLOWED_CORS_ORIGINS: site,
      SHUTDOWN_DRAIN_TIME_WINDOW: '1',
      GRACEFUL_RECONNECT_TIMEOUT_MS: '1500',
    },
    web: {
      ...sessions,
      ...paths,
      ...blobs,
      PUBLIC_URL: site,
      OVERLEAF_SECURE_COOKIE: String(site.startsWith('https:')),
      OVERLEAF_LOCAL_USERS_DB: join(base, 'users.sqlite'),
      OVERLEAF_LOCAL_API_KEY_SECRET: storage.secret('local-api-keys'),
      OVERLEAF_LOCAL_AGENT_PROVIDERS:
        process.env.OVERLEAF_LOCAL_AGENT_PROVIDERS,
      // When set, only someone with this token can create the first admin.
      OVERLEAF_SETUP_TOKEN: process.env.OVERLEAF_SETUP_TOKEN,
      ADMIN_PRIVILEGE_AVAILABLE: 'true',
      EMAIL_CONFIRMATION_DISABLED: 'true',
      OT_JWT_AUTH_KEY: storage.secret('jwt'),
      OVERLEAF_INVITE_TOKEN_SECRET: storage.secret('invites'),
      DEVICE_HISTORY_SECRET: storage.secret('device-history'),
    },
  }
}
