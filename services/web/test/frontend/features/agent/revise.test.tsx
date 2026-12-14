import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect } from 'chai'
import fetchMock from 'fetch-mock'
import ReviseForm, { RevisedDoc } from '@/features/agent/revise-form'
import { MatchReportView, MatchResult } from '@/features/agent/match-report'
import type { ApiKeySummary } from '@/features/agent/use-api-keys'

const key: ApiKeySummary = {
  id: 'k1',
  provider: 'OpenRouter',
  sdk: 'OpenAI-compatible',
  hint: '9999',
  validThrough: null,
  expired: false,
  destination: {
    base: 'x',
    model: '',
    embeddingModel: 'google/gemini-embedding-2',
  },
  models: [{ id: 'm', kind: 'chat', model: 'openai/gpt-5' }],
}
const path = '/project/p1/agent/revise'
const sent = () =>
  JSON.parse(fetchMock.callHistory.lastCall(path)?.options.body as string)

describe('Resume follow-ups and revisions', function () {
  beforeEach(function () {
    fetchMock.get('/user/agent-contexts', {
      body: [{ id: 'c1', revision: 4, title: 'Projects' }],
    })
  })
  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('sends a follow-up with earlier requests and updates the document', async function () {
    fetchMock.post(path, {
      body: { _id: 'd1', name: 'Resume.tex', replaced: true },
    })
    let done: [RevisedDoc, string] | undefined
    render(
      <ReviseForm
        projectId="p1"
        docId="d1"
        docName="Resume.tex"
        keys={[key]}
        job={{ title: 'Analyst', description: 'SQL' }}
        earlierRequests={['Make it one page']}
        defaultOutput="replace"
        requestLabel="What should change?"
        requestRequired
        submitLabel="Update resume"
        onDone={(doc, request) => (done = [doc, request])}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Update resume' }))
    await screen.findByText('Tell the agent what to change.')
    fireEvent.change(screen.getByLabelText('What should change?'), {
      target: { value: 'Lead with the RAG platform' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Update resume' }))
    await waitFor(() =>
      expect(done?.[1]).to.equal('Lead with the RAG platform')
    )
    expect(sent()).to.deep.equal({
      keyId: 'k1',
      model: 'openai/gpt-5',
      docId: 'd1',
      output: 'replace',
      request: 'Lead with the RAG platform',
      earlierRequests: ['Make it one page'],
      job: { title: 'Analyst', description: 'SQL' },
      confirmed: [],
      details: '',
      contexts: [],
    })
    // The request box clears for the next follow-up.
    expect(
      (screen.getByLabelText('What should change?') as HTMLTextAreaElement)
        .value
    ).to.equal('')
  })

  it('adds only confirmed missing skills, with required details', async function () {
    fetchMock.post(path, {
      status: 201,
      body: { _id: 'd2', name: 'Resume - revised.tex', replaced: false },
    })
    let done: RevisedDoc | undefined
    render(
      <ReviseForm
        projectId="p1"
        docId="d1"
        docName="Resume.tex"
        keys={[key]}
        job={{ title: '', description: 'Terraform and AWS' }}
        missingTerms={[
          { title: 'Tech terms', terms: ['Terraform', 'AWS', 'Kubernetes'] },
          { title: 'Keywords', terms: ['forecasting', 'healthcare'] },
        ]}
        defaultOutput="new"
        requestLabel="Anything else to change? (optional)"
        requestRequired={false}
        submitLabel="Improve resume"
        onDone={doc => (done = doc)}
      />
    )
    // Select all in one list leaves the other list alone.
    fireEvent.click(screen.getByLabelText('Select all tech terms'))
    expect((screen.getByLabelText('Kubernetes') as HTMLInputElement).checked).to
      .be.true
    expect((screen.getByLabelText('healthcare') as HTMLInputElement).checked).to
      .be.false
    fireEvent.click(screen.getByLabelText('Select all tech terms'))
    fireEvent.click(screen.getByLabelText('Terraform'))
    expect(
      (screen.getByLabelText('Select all tech terms') as HTMLInputElement)
        .indeterminate
    ).to.be.true
    fireEvent.click(screen.getByRole('button', { name: 'Improve resume' }))
    await screen.findByText(
      'Describe where and how you used the skills you ticked.'
    )
    fireEvent.change(screen.getByLabelText('Where and how did you use them?'), {
      target: { value: 'Terraform modules for AKS in 2024' },
    })
    fireEvent.click(screen.getByText('Add facts from your contexts'))
    fireEvent.click(await screen.findByLabelText('Projects'))
    expect(
      (screen.getByLabelText('New document title') as HTMLInputElement).value
    ).to.equal('Resume - revised')
    fireEvent.click(screen.getByRole('button', { name: 'Improve resume' }))
    await waitFor(() => expect(done?._id).to.equal('d2'))
    const body = sent()
    expect(body.confirmed).to.deep.equal(['Terraform'])
    expect(body.details).to.equal('Terraform modules for AKS in 2024')
    expect(body.output).to.equal('new')
    expect(body.title).to.equal('Resume - revised')
    expect(body.job).to.deep.equal({ description: 'Terraform and AWS' })
    expect(body.contexts).to.deep.equal([{ id: 'c1', revision: 4 }])
  })

  it('shows server errors', async function () {
    fetchMock.post(path, {
      status: 502,
      body: {
        error: 'The provider rejected the API key. Check it in Settings.',
      },
    })
    render(
      <ReviseForm
        projectId="p1"
        docId="d1"
        docName="Resume.tex"
        keys={[key]}
        defaultOutput="replace"
        requestLabel="What should change?"
        requestRequired
        submitLabel="Update resume"
        onDone={() => {}}
      />
    )
    fireEvent.change(screen.getByLabelText('What should change?'), {
      target: { value: 'Shorter' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Update resume' }))
    await screen.findByText(
      'The provider rejected the API key. Check it in Settings.'
    )
  })

  it('shows changes since the previous report and offers AI improvement', function () {
    const base: MatchResult = {
      docName: 'Resume.tex',
      jobTitle: 'Analyst',
      tech: {
        coverage: 40,
        weightedCoverage: 40,
        matched: [],
        missing: [],
        extra: [],
      },
      keywords: { coverage: 20, matched: [], missing: [] },
      words: { job: 10, resume: 10 },
      similarity: {
        score: 0.6,
        label: 'Somewhat similar',
        model: 'm',
        dimensions: 3,
        truncated: false,
      },
    }
    const after = {
      ...base,
      tech: { ...base.tech, coverage: 55 },
      similarity: { ...base.similarity!, score: 0.68 },
    }
    let improve = false
    render(
      <MatchReportView
        result={after}
        previous={base}
        onBack={() => {}}
        onImprove={() => (improve = true)}
      />
    )
    screen.getByText('+15 pts vs before')
    screen.getByText('+0.080 vs before')
    screen.getByText('no change')
    fireEvent.click(screen.getByRole('button', { name: 'Improve with AI' }))
    expect(improve).to.be.true
  })
})
