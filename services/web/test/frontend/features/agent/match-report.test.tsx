import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect } from 'chai'
import fetchMock from 'fetch-mock'
import {
  MatchReportForm,
  MatchReportView,
  MatchResult,
  reportText,
} from '@/features/agent/match-report'
import ModelPicker from '@/features/agent/model-picker'
import KeyModels from '@/features/agent/key-models'
import { saveDraftJob } from '@/features/agent/job-store'
import ResumeDraftForm from '@/features/agent/resume-draft-form'
import type { ApiKeySummary } from '@/features/agent/use-api-keys'

const openai: ApiKeySummary = {
  id: 'k-openai',
  provider: 'OpenAI',
  sdk: 'OpenAI-compatible',
  hint: '1234',
  validThrough: null,
  expired: false,
  destination: {
    base: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    embeddingModel: 'text-embedding-3-small',
  },
  models: [
    { id: 'm1', kind: 'embedding', model: 'text-embedding-3-large' },
    { id: 'm2', kind: 'chat', model: 'gpt-5' },
  ],
}
const anthropic: ApiKeySummary = {
  ...openai,
  id: 'k-claude',
  provider: 'Anthropic',
  sdk: 'Anthropic',
  destination: { base: 'x', model: 'claude', embeddingModel: null },
  models: [],
}
const docs = [
  { id: 'doc-a', path: 'main.tex' },
  { id: 'doc-b', path: 'Resume - Analyst.tex' },
]
const result: MatchResult = {
  docName: 'Resume - Analyst.tex',
  jobTitle: 'Analyst',
  tech: {
    coverage: 50,
    weightedCoverage: 60,
    matched: [{ term: 'Python', category: 'Languages', job: 3, resume: 2 }],
    missing: [{ term: 'Kubernetes', category: 'DevOps', job: 1, resume: 0 }],
    extra: [{ term: 'React', category: 'Frameworks', job: 0, resume: 1 }],
  },
  keywords: {
    coverage: 25,
    matched: [{ term: 'healthcare', job: 2, resume: 1 }],
    missing: [{ term: 'forecasting', job: 2, resume: 0 }],
  },
  words: { job: 300, resume: 450 },
  similarity: {
    score: 0.7123,
    label: 'Similar',
    model: 'text-embedding-3-large',
    dimensions: 3072,
    truncated: false,
  },
}

describe('Match report', function () {
  beforeEach(function () {
    localStorage.clear()
  })
  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('reuses the drafted job and sends embedding settings', async function () {
    saveDraftJob('p1', 'doc-b', {
      title: 'Analyst',
      description: 'SQL, Python',
    })
    fetchMock.post('/project/p1/agent/match', { body: result })
    let received: MatchResult | undefined
    render(
      <MatchReportForm
        projectId="p1"
        docs={docs}
        defaultDocId="doc-b"
        keys={[anthropic, openai]}
        onResult={r => (received = r)}
      />
    )
    await screen.findByText('From when this resume was drafted')
    expect(
      (screen.getByLabelText('Job description') as HTMLTextAreaElement).value
    ).to.equal('SQL, Python')
    // Anthropic can't embed, so the OpenAI key is chosen.
    expect(
      (screen.getByLabelText('Embeddings API') as HTMLSelectElement).value
    ).to.equal('k-openai')
    expect(
      (
        screen.getByRole('option', {
          name: /Anthropic.*no embeddings/,
        }) as HTMLOptionElement
      ).disabled
    ).to.be.true
    expect(
      (screen.getByLabelText('Embedding model') as HTMLSelectElement).value
    ).to.equal('text-embedding-3-large')
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    await waitFor(() => expect(received?.docName).to.equal(result.docName))
    const body = JSON.parse(
      fetchMock.callHistory.lastCall('/project/p1/agent/match')?.options
        .body as string
    )
    expect(body).to.deep.equal({
      docId: 'doc-b',
      job: { title: 'Analyst', description: 'SQL, Python' },
      embedding: { keyId: 'k-openai', model: 'text-embedding-3-large' },
    })
  })

  it('runs an overlap-only report and shows server errors', async function () {
    fetchMock.post('/project/p1/agent/match', {
      status: 400,
      body: { error: 'This document has too little text to compare.' },
    })
    render(
      <MatchReportForm
        projectId="p1"
        docs={docs}
        keys={[openai]}
        onResult={() => {}}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    await screen.findByText('Paste the job description.')
    fireEvent.change(screen.getByLabelText('Job description'), {
      target: { value: 'Needs Go' },
    })
    fireEvent.change(screen.getByLabelText('Embeddings API'), {
      target: { value: '' },
    })
    expect(screen.queryByLabelText('Embedding model')).to.equal(null)
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    await screen.findByText('This document has too little text to compare.')
    const body = JSON.parse(
      fetchMock.callHistory.lastCall('/project/p1/agent/match')?.options
        .body as string
    )
    expect(body).to.deep.equal({
      docId: 'doc-a',
      job: { description: 'Needs Go' },
    })
  })

  it('asks for a restart when the server lacks the report route', async function () {
    fetchMock.post('/project/p1/agent/match', 404)
    render(
      <MatchReportForm
        projectId="p1"
        docs={docs}
        keys={[]}
        onResult={() => {}}
      />
    )
    fireEvent.change(screen.getByLabelText('Job description'), {
      target: { value: 'Needs Go' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    await screen.findByText(/Restart Overleaf/)
  })

  it('shows scores, terms by category and keywords', function () {
    render(<MatchReportView result={result} onBack={() => {}} />)
    screen.getByText('0.712')
    screen.getByText('50%')
    screen.getByText('25%')
    screen.getByText(/1 of 2 job tech terms/)
    const row = screen.getByRole('row', { name: /Languages/ })
    within(
      within(row).getByRole('list', { name: 'Languages in both' })
    ).getByText('Python')
    within(screen.getByRole('list', { name: 'DevOps missing' })).getByText(
      'Kubernetes'
    )
    within(screen.getByRole('list', { name: 'Only in resume' })).getByText(
      'React'
    )
    within(screen.getByRole('list', { name: 'Keywords missing' })).getByText(
      'forecasting'
    )
    const text = reportText(result)
    expect(text).to.contain('Embedding similarity: 0.712')
    expect(text).to.contain('Tech terms missing from resume: Kubernetes')
  })

  it('picks saved models first and allows another model ID', function () {
    let value = ''
    const { rerender } = render(
      <ModelPicker
        id="m"
        label="Model"
        apiKey={openai}
        kind="chat"
        value={value}
        onChange={v => (value = v)}
      />
    )
    expect(value).to.equal('gpt-5')
    expect(screen.getAllByRole('option').map(o => o.textContent)).to.deep.equal(
      ['gpt-5', 'gpt-4.1-mini', 'Other model…']
    )
    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: '__other__' },
    })
    rerender(
      <ModelPicker
        id="m"
        label="Model"
        apiKey={openai}
        kind="chat"
        value=""
        onChange={v => (value = v)}
      />
    )
    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'my-model' },
    })
    expect(value).to.equal('my-model')
  })

  it('uses saved chat models in the drafting form', async function () {
    fetchMock.get('/user/agent-contexts', { body: [] })
    render(
      <ResumeDraftForm
        projectId="p1"
        apiKey={openai}
        templates={docs}
        onCreated={() => {}}
        onCancel={() => {}}
      />
    )
    await waitFor(() =>
      expect(
        (screen.getByLabelText('Model') as HTMLSelectElement).value
      ).to.equal('gpt-5')
    )
  })

  it('adds and removes saved models for a key', async function () {
    fetchMock.post('/user/api-keys/k-openai/models', {
      status: 201,
      body: { id: 'm3' },
    })
    fetchMock.delete('/user/api-keys/k-openai/models/m1', 204)
    render(<KeyModels apiKey={openai} />)
    fireEvent.change(screen.getByLabelText('Model type for OpenAI ••••1234'), {
      target: { value: 'embedding' },
    })
    fireEvent.change(screen.getByLabelText('Model ID for OpenAI ••••1234'), {
      target: { value: 'text-embedding-ada-002' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save model' }))
    await waitFor(
      () =>
        expect(fetchMock.callHistory.called('/user/api-keys/k-openai/models'))
          .to.be.true
    )
    expect(
      JSON.parse(
        fetchMock.callHistory.lastCall('/user/api-keys/k-openai/models')
          ?.options.body as string
      )
    ).to.deep.equal({ kind: 'embedding', model: 'text-embedding-ada-002' })
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove text-embedding-3-large' })
    )
    await waitFor(
      () =>
        expect(
          fetchMock.callHistory.called('/user/api-keys/k-openai/models/m1')
        ).to.be.true
    )
  })
})
