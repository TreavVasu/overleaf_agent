import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect } from 'chai'
import fetchMock from 'fetch-mock'
import { AgentControls } from '@/features/agent/agent-panel'
import ApiKeySettings from '@/features/agent/api-key-settings'
import ResumeDraftForm from '@/features/agent/resume-draft-form'
import UserContexts from '@/features/agent/user-contexts'

const path = '/user/api-keys'
const saved = {
  id: 'key-id',
  provider: 'Example',
  sdk: 'OpenAI-compatible',
  hint: '1234',
  expired: false,
  validThrough: null,
}

describe('Local API keys and agent', function () {
  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('saves a masked key, clears the input and refreshes the picker', async function () {
    let added = false
    fetchMock.get(path, () => ({ body: added ? [saved] : [] }))
    fetchMock.post(path, () => {
      added = true
      return { status: 201, body: { id: saved.id } }
    })
    render(
      <>
        <ApiKeySettings />
        <AgentControls />
      </>
    )
    await screen.findByRole('button', { name: 'Add API key' })
    const input = screen.getByLabelText('API key') as HTMLInputElement
    expect(input.type).to.equal('password')
    fireEvent.change(screen.getByLabelText('Provider'), {
      target: { value: saved.provider },
    })
    fireEvent.change(input, { target: { value: 'test-secret-1234' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save API key' }))
    await screen.findByText('API key saved.')
    expect(input.value).to.equal('')
    await screen.findByRole('option', { name: /Example.*1234/ })
    expect(screen.queryByText(/test-secret/)).to.equal(null)
    fetchMock.delete(path + '/' + saved.id, () => {
      added = false
      return 204
    })
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm removal' }))
    await screen.findByRole('button', { name: 'Add API key' })
  })

  it('requires a selection, excludes expired keys and opens an empty closable dialog', async function () {
    fetchMock.get(path, {
      body: [saved, { ...saved, id: 'old', expired: true }],
    })
    fetchMock.post(path + '/key-id/check', { body: { status: 'ready' } })
    render(<AgentControls />)
    const select = await screen.findByLabelText('API')
    const start = screen.getByRole('button', {
      name: 'Start Agent',
    }) as HTMLButtonElement
    expect(start.disabled).to.equal(true)
    expect(
      (screen.getByRole('option', { name: /expired/ }) as HTMLOptionElement)
        .disabled
    ).to.equal(true)
    fireEvent.change(select, { target: { value: saved.id } })
    fireEvent.click(start)
    const dialog = await screen.findByRole('dialog', { name: 'Agent' })
    expect(dialog.querySelector('.modal-body')?.childElementCount).to.equal(0)
    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).to.equal(null))
  })

  it('rechecks the selected key before opening the dialog', async function () {
    fetchMock.get(path, { body: [saved] })
    fetchMock.post(path + '/key-id/check', { body: { status: 'expired' } })
    render(<AgentControls />)
    fireEvent.change(await screen.findByLabelText('API'), {
      target: { value: saved.id },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Start Agent' }))
    await screen.findByText('This API key has expired.')
    expect(screen.queryByRole('dialog')).to.equal(null)
  })

  describe('resume drafting', function () {
    const contextsPath = '/user/agent-contexts'
    const key = {
      ...saved,
      destination: { base: 'https://example.com', model: 'gpt-test' },
    }
    const templates = [
      { id: 'tpl-main', path: 'main.tex' },
      { id: 'tpl-cv', path: 'cv/resume.tex' },
    ]

    it('sends checked contexts, the job, template and title', async function () {
      fetchMock.get(contextsPath, {
        body: [
          { id: 'c1', revision: 2, title: 'Projects' },
          { id: 'c2', revision: 1, title: 'Education' },
        ],
      })
      fetchMock.post('/project/p1/agent/resume', {
        status: 201,
        body: { _id: 'new-doc', name: 'Resume - Analyst.tex' },
      })
      let created: any
      render(
        <ResumeDraftForm
          projectId="p1"
          apiKey={key}
          templates={templates}
          defaultTemplateId="tpl-cv"
          onCreated={doc => (created = doc)}
          onCancel={() => {}}
        />
      )
      fireEvent.click(await screen.findByLabelText('Projects'))
      fireEvent.change(screen.getByLabelText('Job title'), {
        target: { value: 'Analyst' },
      })
      fireEvent.change(screen.getByLabelText('Job description'), {
        target: { value: 'SQL and Python' },
      })
      fireEvent.change(screen.getByLabelText('Message'), {
        target: { value: 'One page' },
      })
      expect(
        (screen.getByLabelText('New document title') as HTMLInputElement).value
      ).to.equal('Resume - Analyst')
      fireEvent.click(screen.getByRole('button', { name: 'Draft resume' }))
      await waitFor(() => expect(created?._id).to.equal('new-doc'))
      const body = JSON.parse(
        fetchMock.callHistory.lastCall('/project/p1/agent/resume')?.options
          .body as string
      )
      expect(body).to.deep.equal({
        keyId: key.id,
        model: 'gpt-test',
        templateId: 'tpl-cv',
        title: 'Resume - Analyst',
        contexts: [{ id: 'c1', revision: 2 }],
        job: { title: 'Analyst', description: 'SQL and Python' },
        message: 'One page',
      })
    })

    it('omits the job when unchecked and shows server errors', async function () {
      fetchMock.get(contextsPath, {
        body: [{ id: 'c1', revision: 1, title: 'Work history' }],
      })
      fetchMock.post('/project/p1/agent/resume', {
        status: 409,
        body: { error: 'A selected context changed.' },
      })
      render(
        <ResumeDraftForm
          projectId="p1"
          apiKey={key}
          templates={templates}
          onCreated={() => {}}
          onCancel={() => {}}
        />
      )
      fireEvent.click(screen.getByRole('button', { name: 'Draft resume' }))
      await screen.findByText(
        'Select a context or tell the agent about yourself.'
      )
      fireEvent.click(await screen.findByLabelText('Work history'))
      fireEvent.click(screen.getByLabelText('Include job description'))
      fireEvent.click(screen.getByRole('button', { name: 'Draft resume' }))
      await screen.findByText('A selected context changed.')
      const body = JSON.parse(
        fetchMock.callHistory.lastCall('/project/p1/agent/resume')?.options
          .body as string
      )
      expect(body.job).to.equal(undefined)
      expect(body.templateId).to.equal('tpl-main')
      expect(body.title).to.equal('Resume')
    })
  })

  describe('user contexts', function () {
    const contextsPath = '/user/agent-contexts'

    it('adds, edits and removes a context', async function () {
      let list: any[] = []
      fetchMock.get(contextsPath, () => ({ body: list }))
      fetchMock.post(contextsPath, () => {
        list = [{ id: 'c1', revision: 1, title: 'Education' }]
        return { status: 201, body: { id: 'c1' } }
      })
      fetchMock.get(contextsPath + '/c1', {
        body: { id: 'c1', revision: 1, title: 'Education', text: 'GPA 3.9' },
      })
      fetchMock.put(contextsPath + '/c1', () => {
        list = [{ id: 'c1', revision: 2, title: 'Education & GPA' }]
        return 204
      })
      fetchMock.delete(contextsPath + '/c1', () => {
        list = []
        return 204
      })
      render(<UserContexts />)
      await screen.findByText(/No contexts yet/)
      fireEvent.click(screen.getByRole('button', { name: 'Add context' }))
      fireEvent.change(screen.getByLabelText('Title'), {
        target: { value: 'Education' },
      })
      fireEvent.change(screen.getByLabelText('Details'), {
        target: { value: 'GPA 3.9' },
      })
      fireEvent.click(
        within(screen.getByRole('group')).getByRole('button', {
          name: 'Add context',
        })
      )
      await screen.findByText('Context added.')
      fireEvent.click(
        await screen.findByRole('button', { name: 'Edit Education' })
      )
      const title = await screen.findByLabelText('Title')
      expect(
        (screen.getByLabelText('Details') as HTMLTextAreaElement).value
      ).to.equal('GPA 3.9')
      fireEvent.change(title, { target: { value: 'Education & GPA' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save context' }))
      await screen.findByText('Context saved.')
      const put = JSON.parse(
        fetchMock.callHistory.lastCall(contextsPath + '/c1', { method: 'PUT' })
          ?.options.body as string
      )
      expect(put).to.deep.equal({
        title: 'Education & GPA',
        text: 'GPA 3.9',
        revision: 1,
      })
      fireEvent.click(
        await screen.findByRole('button', { name: 'Remove Education & GPA' })
      )
      fireEvent.click(screen.getByRole('button', { name: 'Confirm removal' }))
      await screen.findByText('Context removed.')
      const del = JSON.parse(
        fetchMock.callHistory.lastCall(contextsPath + '/c1', {
          method: 'DELETE',
        })?.options.body as string
      )
      expect(del).to.deep.equal({ revision: 2 })
    })

    it('hides itself when contexts are unavailable', async function () {
      fetchMock.get(contextsPath, 404)
      const { container } = render(<UserContexts />)
      await waitFor(() => expect(container.innerHTML).to.equal(''))
    })
  })
})
