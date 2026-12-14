import assert from 'node:assert/strict'
import { fork, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { MongoClient } from 'mongodb'
import { root, site } from './environment.mjs'
import { openStorage } from './storage.mjs'
import { texPath } from './tex.mjs'

async function withInstance(directory, run) {
  const child = fork(join(import.meta.dirname, 'cli.mjs'), {
    cwd: root,
    execArgv: [],
    detached: true,
    env: { ...process.env, OVERLEAF_LOCAL_DATA: directory },
  })
  const done = once(child, 'close')
  try {
    // Do not send any test requests to an existing local instance.
    const [message] = await Promise.race([once(child, 'message'), done])
    assert.equal(message, 'ready', 'Local instance failed to start')
    await run()
  } finally {
    // Send the same process-group signal a terminal sends on Ctrl+C.
    if (child.exitCode === null && !child.signalCode)
      process.kill(-child.pid, 'SIGINT')
    const [code] = await done
    assert.equal(code, 0, 'Local instance did not exit cleanly')
  }
}

async function submitCredentials(page, username, password, destination) {
  const form = page.locator('form:has(input[type=password])')
  await form.locator('input[name=email]').fill(username)
  await form.locator('input[name=password]').fill(password)
  await form.locator('button[type=submit]').click()
  await page.waitForURL(site + destination)
}

async function post(page, path, data) {
  const token = await page
    .locator('meta[name=ol-csrfToken]')
    .getAttribute('content')
  return page.request.post(site + path, {
    data,
    headers: { 'X-CSRF-Token': token, Accept: 'application/json' },
    maxRedirects: 0,
  })
}

const initialPassword = randomUUID() + 'Aa1!'
const changedPassword = randomUUID() + 'Ab2!'
const legacyPassword = randomUUID() + 'Ab3!'

// Model an earlier local installation in the temporary data directory.
async function seedPreviousLogin(directory) {
  const bcrypt = createRequire(join(root, 'services/web/package.json'))(
    'bcrypt'
  )
  const storage = await openStorage(directory)
  const client = new MongoClient(storage.uri)
  try {
    await client.connect()
    const users = client.db().collection('users')
    assert.equal(
      await users.countDocuments({ hashedPassword: { $exists: true } }),
      0
    )
    const email = 'existing@example.com'
    await users.insertOne({
      email,
      emails: [{ email }],
      analyticsId: randomUUID(),
      holdingAccount: false,
      must_reconfirm: true,
      hashedPassword: await bcrypt.hash(legacyPassword, 12),
    })
  } finally {
    await client.close()
    await storage.close()
  }
}

async function checkAccounts(page) {
  const password = randomUUID() + 'Aa1!'
  await page.goto(site + '/login')
  await page.getByRole('link', { name: 'Create the first account' }).click()
  const invalid = await post(page, '/launchpad/register_admin', {
    email: 'editor',
    password: 'short',
  })
  assert.equal(invalid.status(), 400)
  await submitCredentials(page, 'Editor', password, '/login')
  assert.equal(await page.locator('a[href="/user/password/reset"]').count(), 0)
  const duplicateAdmin = await post(page, '/launchpad/register_admin', {
    email: 'another',
    password,
  })
  assert.equal(duplicateAdmin.status(), 403)
  await submitCredentials(page, 'editor', password, '/project')
  await page.goto(site + '/admin/register')
  const long = await post(page, '/admin/register', {
    email: 'writer',
    password: '£'.repeat(37),
  })
  assert.equal(long.status(), 400)
  await submitCredentials(
    page,
    'writer',
    initialPassword,
    '/admin/register?created=1'
  )
  const duplicate = await post(page, '/admin/register', {
    email: 'WRITER',
    password,
  })
  assert.equal(duplicate.status(), 409)

  const member = await browser.newPage()
  await member.goto(site + '/login')
  const wrong = await post(member, '/login', { email: 'writer', password })
  assert.equal(wrong.status(), 401)
  await submitCredentials(member, 'WRITER', initialPassword, '/project')
  const forbidden = await post(member, '/admin/register', {
    email: 'another',
    password,
  })
  assert.equal(forbidden.status(), 302)
  assert.match(forbidden.headers().location, /^\/restricted/)
  await member.goto(site + '/user/settings')
  assert.equal(await member.locator('#email-input').inputValue(), 'writer')
  await member.getByRole('heading', { name: 'API keys' }).waitFor()
  assert.equal(
    await member.locator('meta[name=ol-hasPassword]').getAttribute('content'),
    ''
  )
  const changed = await post(member, '/user/password/update', {
    currentPassword: initialPassword,
    newPassword1: changedPassword,
    newPassword2: changedPassword,
  })
  assert.equal(changed.status(), 200)
  assert.equal((await changed.json()).message.type, 'success')
  const renamed = await post(member, '/user/settings', { email: 'writer-two' })
  assert.equal(renamed.status(), 200)
  await member.close()
  console.log(
    'Verified local usernames, administrator access and password changes.'
  )
}

async function checkLoginAfterRestart() {
  const page = await browser.newPage()
  await page.goto(site + '/login')
  const oldName = await post(page, '/login', {
    email: 'writer',
    password: changedPassword,
  })
  assert.equal(oldName.status(), 401)
  const old = await post(page, '/login', {
    email: 'writer-two',
    password: initialPassword,
  })
  assert.equal(old.status(), 401)
  await submitCredentials(page, 'writer-two', changedPassword, '/project')
  assert.deepEqual(
    await (await page.request.get(site + '/user/api-keys')).json(),
    []
  )
  await page.close()
  const migrated = await browser.newPage()
  await migrated.goto(site + '/login')
  await submitCredentials(
    migrated,
    'existing@example.com',
    legacyPassword,
    '/project'
  )
  await migrated.close()
  console.log('Verified updated and migrated credentials after restart.')
}

async function checkAgent(page) {
  const secret = randomUUID()
  await page.locator('#ide-rail-tabs-tab-agent').click()
  await page.getByRole('button', { name: 'Add API key' }).click()
  const settings = page.getByRole('dialog')
  await settings.getByLabel('Provider', { exact: true }).fill('Example')
  await settings.getByLabel('SDK compatibility').selectOption('Anthropic')
  const input = settings.getByLabel('API key', { exact: true })
  await input.fill(secret)
  await settings.getByRole('button', { name: 'Save API key' }).click()
  await settings.getByText('API key saved.').waitFor()
  assert.equal(await input.inputValue(), '')
  const list = await page.request.get(site + '/user/api-keys')
  assert.equal(list.status(), 200)
  assert.ok(!(await list.text()).includes(secret))
  const [key] = await list.json()
  assert.equal(key.sdk, 'Anthropic')
  assert.equal(key.hint, secret.slice(-4))
  await settings.getByRole('button', { name: /close dialog/i }).click()
  const select = page.locator('#agent-api')
  const start = page.getByRole('button', { name: 'Start Agent' })
  await start.waitFor()
  assert.ok(await start.isDisabled())
  await select.selectOption(key.id)
  await start.click()
  const modal = page.getByRole('dialog', { name: 'Agent' })
  await modal.waitFor()
  assert.equal(await modal.locator('.modal-body').innerHTML(), '')
  await modal.getByRole('button', { name: /close dialog/i }).click()
  await modal.waitFor({ state: 'hidden' })
  await page.locator('#ide-rail-tabs-tab-file-tree').click()
  console.log(
    'Saved a test API key, selected it in the sidebar and closed the empty agent dialog.'
  )
}

async function createProject(page) {
  await page.goto(site + '/project')
  await page
    .getByText(/^(new project|create a new project)$/i)
    .first()
    .click()
  await page
    .getByText(/^blank project$/i)
    .first()
    .click()
  await page.locator('.modal input').first().fill('Local smoke test')
  await page
    .locator('.modal button')
    .getByText(/^create$/i)
    .first()
    .click()
  await page.locator('.cm-content').first().waitFor()
  await page.waitForSelector('canvas')
  return page.url()
}

async function edit(page, other, line, text) {
  const editor = page.locator('.cm-content').first()
  await editor.locator('.cm-line').filter({ hasText: line }).first().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText(text)
  await other.waitForFunction(
    text => document.querySelector('.cm-content')?.innerText.includes(text),
    text
  )
}

async function checkPdf(page, project, result, firstEdit) {
  const pdf = result.outputFiles.find(file => file.path === 'output.pdf')
  assert.ok(pdf?.build)
  const download = await page.request.get(site + pdf.url)
  assert.equal(download.status(), 200)
  const bytes = await download.body()
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
  if (
    spawnSync('synctex', ['help'], { env: { PATH: texPath() } }).error?.code ===
    'ENOENT'
  ) {
    console.warn('Skipping source navigation because synctex is missing.')
    return bytes
  }
  const params = { editorId: randomUUID(), buildId: pdf.build }
  const line =
    (await page.locator('.cm-content').first().innerText())
      .split('\n')
      .findIndex(line => line.includes(firstEdit)) + 1
  assert.ok(line > 0)
  const forward = await page.request.get(project + '/sync/code', {
    params: { ...params, file: 'main.tex', line, column: 1 },
  })
  assert.equal(forward.status(), 200)
  const [position] = (await forward.json()).pdf
  assert.ok(position?.page)
  const back = await page.request.get(project + '/sync/pdf', {
    params: { ...params, page: position.page, h: position.h, v: position.v },
  })
  assert.equal(back.status(), 200)
  assert.ok(
    (await back.json()).code.some(item => item.file.endsWith('main.tex'))
  )
  console.log(
    'Downloaded the PDF and navigated between source and PDF in both directions.'
  )
  return bytes
}

async function uploadPdf(page, project, buffer) {
  await page
    .locator('.file-tree-toolbar-action-button')
    .filter({ hasText: /upload/i })
    .first()
    .click()
  const input = page
    .locator('.uppy-Dashboard input[type=file]:not([webkitdirectory])')
    .first()
  await input.waitFor({ state: 'attached' })
  const uploaded = page.waitForResponse(
    r =>
      r.url().startsWith(project + '/upload') && r.request().method() === 'POST'
  )
  await input.setInputFiles({
    name: 'saved.pdf',
    mimeType: 'application/pdf',
    buffer,
  })
  const upload = await uploaded
  assert.equal(upload.status(), 200, await upload.text())
  const result = await upload.json()
  assert.ok(result.success && result.entity_id)
  return project + '/file/' + result.entity_id
}

const directory = await mkdtemp(join(tmpdir(), 'overleaf-smoke-'))
let browser
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const context = await browser.newContext({
    viewport: { width: 1470, height: 950 },
  })
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === site ? route.continue() : route.abort()
  })
  let project, pdfBytes, fileUrl
  const firstEdit = 'Live editing works.'
  const lastEdit = 'Shared edits survive a restart.'
  await withInstance(directory, async () => {
    const page = await context.newPage()
    await checkAccounts(page)
    project = await createProject(page)
    await checkAgent(page)
    console.log('Created a local admin, a project and its first PDF.')
    const other = await context.newPage()
    await other.goto(project)
    await other.locator('.cm-content').first().waitFor()
    await edit(page, other, 'section{Introduction}', firstEdit)
    const compiled = page.waitForResponse(
      r => r.url().includes('/compile') && r.request().method() === 'POST'
    )
    await page.getByText('Recompile', { exact: true }).first().click()
    const result = await (await compiled).json()
    assert.equal(result.status, 'success')
    pdfBytes = await checkPdf(page, project, result, firstEdit)
    fileUrl = await uploadPdf(page, project, pdfBytes)
    await edit(
      page,
      other,
      firstEdit,
      '\\includegraphics[width=40mm]{saved.pdf}'
    )
    await edit(page, other, firstEdit, lastEdit)
    console.log(
      'Both tabs received the edits. Stopping with both editors open.'
    )
  })
  for (const tab of context.pages()) await tab.close()
  await seedPreviousLogin(directory)
  await withInstance(directory, async () => {
    await checkLoginAfterRestart()
    const page = await context.newPage()
    const compiled = page.waitForResponse(
      r => r.url().includes('/compile') && r.request().method() === 'POST'
    )
    await page.goto(project)
    await page
      .locator('.cm-content')
      .first()
      .getByText(lastEdit)
      .first()
      .waitFor()
    assert.equal((await (await compiled).json()).status, 'success')
    await page.waitForSelector('canvas')
    const [savedKey] = await (
      await page.request.get(site + '/user/api-keys')
    ).json()
    const check = await post(
      page,
      '/user/api-keys/' + savedKey.id + '/check',
      {}
    )
    assert.equal((await check.json()).status, 'ready')
    const savedFile = await page.request.get(fileUrl)
    assert.equal(savedFile.status(), 200)
    assert.ok((await savedFile.body()).equals(pdfBytes))
    console.log(
      'Recovered the uploaded PDF byte for byte and compiled it into the document.'
    )
    await page
      .locator('button[aria-label*="History" i],a[aria-label*="History" i]')
      .first()
      .click()
    await page.getByText('All history', { exact: true }).first().waitFor()
    await page.getByText('main.tex', { exact: true }).first().waitFor()
    const history = await fetch(
      'http://127.0.0.1:3054' + new URL(project).pathname + '/updates'
    )
    assert.equal(history.status, 200)
    assert.ok(
      (await history.json()).updates.some(update =>
        update.pathnames.includes('main.tex')
      )
    )
    console.log(
      'Restored the session, latest edit, PDF and history after restart.'
    )
  })
} finally {
  await browser?.close()
  await rm(directory, { recursive: true, force: true })
}
