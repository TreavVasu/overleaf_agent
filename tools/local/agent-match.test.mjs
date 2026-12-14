import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ObjectId } from 'mongodb'
import {
  LocalAccounts,
  loginEmail,
} from '../../services/web/app/src/Features/Authentication/LocalAccounts.mjs'
import {
  compare,
  cosine,
  countTechTerms,
  latexToText,
  similarityLabel,
} from '../../services/web/app/src/Features/Agent/MatchReport.mjs'
import {
  destination,
  embeddingRequest,
} from '../../services/web/app/src/Features/Agent/AgentProvider.mjs'

test('tech terms match aliases as whole words, not inside other words', () => {
  const terms = countTechTerms(
    'Built REST APIs in Golang and Node.js on k8s with C++ and C#. ' +
      'Used PySpark, CI/CD and R&D budgets. Rest of the team; javascripting; ' +
      'Spring 2024 swift delivery. Go services.'
  )
  const found = Object.fromEntries([...terms].map(([k, v]) => [k, v.count]))
  assert.equal(found.Go, 2)
  assert.equal(found['Node.js'], 1)
  assert.equal(found.Kubernetes, 1)
  assert.equal(found['C++'], 1)
  assert.equal(found['C#'], 1)
  assert.equal(found.Spark, 1)
  assert.equal(found['CI/CD'], 1)
  assert.equal(found['REST APIs'], 1)
  assert.equal(found.APIs, undefined)
  assert.equal(found.R, undefined)
  assert.equal(found.JavaScript, undefined)
  assert.equal(found.Spring, undefined)
  assert.equal(found.Swift, undefined)
})

test('the longest term claims its words', () => {
  const terms = countTechTerms('GitHub Actions and Azure OpenAI, then Git and Azure.')
  const found = Object.fromEntries([...terms].map(([k, v]) => [k, v.count]))
  assert.deepEqual(found, { 'GitHub Actions': 1, 'Azure OpenAI': 1, Git: 1, Azure: 1 })
})

test('the overlap report lists matched, missing and extra terms', () => {
  const job =
    'Senior engineer: Python, Kubernetes and Kafka. Python for pipelines. ' +
    'Experience with Terraform and observability. Healthcare domain knowledge.'
  const resume = 'Python and Kafka in healthcare. Docker, React. Kafka streams.'
  const report = compare(job, resume)
  assert.deepEqual(
    report.tech.matched.map(t => [t.term, t.job, t.resume]),
    [
      ['Python', 2, 1],
      ['Kafka', 1, 2],
    ]
  )
  assert.deepEqual(
    report.tech.missing.map(t => t.term),
    ['Kubernetes', 'Observability', 'Terraform']
  )
  assert.deepEqual(
    report.tech.extra.map(t => t.term),
    ['Docker', 'React']
  )
  assert.equal(report.tech.coverage, 40)
  assert.equal(report.tech.weightedCoverage, 50)
  assert.ok(report.keywords.matched.some(k => k.term === 'healthcare'))
  assert.ok(report.keywords.missing.some(k => k.term === 'domain'))
})

test('LaTeX becomes readable text without commands or links', () => {
  const text = latexToText(String.raw`\documentclass{article}
\usepackage{hyperref}
\begin{document}
\vspace{-8pt}
\section{Experience} % hidden comment
\resumeItem{Built \textbf{FastAPI} services \& cut costs by 40\%}
\faPhone\ +91 555
\href{https://github.com/x}{\textbf{GitHub profile}} \\
\end{document}`)
  assert.ok(text.includes('Experience'))
  assert.ok(text.includes('Built FastAPI services & cut costs by 40%'))
  assert.ok(text.includes('GitHub profile'))
  assert.ok(!text.includes('\\'), 'no backslashes left')
  for (const hidden of ['hidden', 'https', 'vspace', 'textbf', '8pt', 'hyperref']) {
    assert.ok(!text.includes(hidden), hidden)
  }
})

test('cosine similarity and labels', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1)
  assert.equal(cosine([1, 0], [0, 1]), 0)
  assert.ok(Math.abs(cosine([1, 2, 3], [2, 4, 6]) - 1) < 1e-12)
  assert.equal(cosine([0, 0], [1, 1]), 0)
  assert.equal(similarityLabel(0.82), 'Very similar')
  assert.equal(similarityLabel(0.3), 'Low similarity')
})

test('embedding requests per SDK, and none for Anthropic', () => {
  const credential = sdk => ({
    provider: sdk === 'Google Gemini' ? 'Gemini' : sdk === 'Anthropic' ? 'Anthropic' : 'OpenAI',
    sdk,
    secret: Buffer.from('key-123'),
  })
  const openai = embeddingRequest(credential('OpenAI-compatible'), 'text-embedding-3-small', ['a', 'b'])
  assert.equal(openai.url, 'https://api.openai.com/v1/embeddings')
  assert.deepEqual(openai.body, { model: 'text-embedding-3-small', input: ['a', 'b'] })
  assert.deepEqual(
    openai.extract({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] }),
    [[1], [2]]
  )
  const gemini = embeddingRequest(credential('Google Gemini'), 'gemini-embedding-001', ['a'])
  assert.match(gemini.url, /models\/gemini-embedding-001:batchEmbedContents$/)
  assert.equal(gemini.headers['x-goog-api-key'], 'key-123')
  assert.deepEqual(gemini.extract({ embeddings: [{ values: [0.5] }] }), [[0.5]])
  assert.throws(() => embeddingRequest(credential('Anthropic'), 'x', ['a']), /no embeddings API/)
  assert.equal(
    destination({ provider: 'OpenRouter', sdk: 'OpenAI-compatible' }).embeddingModel,
    'google/gemini-embedding-2'
  )
  const router = embeddingRequest(
    { provider: 'OpenRouter', sdk: 'OpenAI-compatible', secret: Buffer.from('k') },
    'google/gemini-embedding-2',
    ['a', 'b']
  )
  assert.equal(router.url, 'https://openrouter.ai/api/v1/embeddings')
  assert.deepEqual(router.body, { model: 'google/gemini-embedding-2', input: ['a', 'b'] })
})

const bcrypt = createRequire(
  new URL('../../services/web/package.json', import.meta.url)
)('bcrypt')

test('saved model IDs are per key and owner, deduplicated and removed with the key', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-models-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const accounts = new LocalAccounts(
    join(dir, 'users.sqlite'),
    randomBytes(32).toString('base64url')
  )
  t.after(() => accounts.close())
  const user = { _id: new ObjectId(), email: loginEmail('writer') }
  const other = { _id: new ObjectId(), email: loginEmail('reader') }
  const hash = await bcrypt.hash('example-password', 4)
  accounts.savePassword(user, hash)
  accounts.savePassword(other, hash)
  const key = accounts.apiKeys.add(user._id, {
    provider: 'OpenAI',
    sdk: 'OpenAI-compatible',
    apiKey: 'sk-test-123456789',
  })
  const { models } = accounts
  const first = models.add(user._id, key, 'embedding', 'text-embedding-3-small')
  assert.ok(first)
  models.add(user._id, key, 'chat', 'gpt-4.1-mini')
  assert.equal(models.add(user._id, key, 'embedding', 'text-embedding-3-small'), first)
  assert.equal(models.add(other._id, key, 'chat', 'stolen'), null)
  const saved = models.byKey(user._id)[key]
  assert.deepEqual(saved.map(m => [m.kind, m.model]).sort(), [
    ['chat', 'gpt-4.1-mini'],
    ['embedding', 'text-embedding-3-small'],
  ])
  assert.deepEqual(models.byKey(other._id), {})
  assert.equal(models.remove(other._id, key, first), false)
  assert.equal(models.remove(user._id, key, first), true)
  for (let i = 0; i < 25; i++) models.add(user._id, key, 'chat', 'model-' + i)
  assert.equal(models.byKey(user._id)[key].length, 20)
  accounts.apiKeys.remove(user._id, key)
  assert.deepEqual(models.byKey(user._id), {})
})
