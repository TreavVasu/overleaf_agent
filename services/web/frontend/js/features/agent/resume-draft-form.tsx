import { FormEvent, useEffect, useRef, useState } from 'react'
import { postJSON } from '@/infrastructure/fetch-json'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormCheckbox from '@/shared/components/ol/ol-form-checkbox'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import type { ApiKeySummary } from './use-api-keys'
import { errorMessage, useAgentContexts } from './use-agent-contexts'
import ContextPicker from './context-picker'
import ModelPicker, { defaultModel } from './model-picker'
import { saveDraftJob } from './job-store'

export type TemplateOption = { id: string; path: string }
export type DraftedDoc = { _id: string; name: string }

type Props = {
  projectId: string
  apiKey: ApiKeySummary
  templates: TemplateOption[]
  defaultTemplateId?: string
  onBusyChange?: (busy: boolean) => void
  onCreated: (doc: DraftedDoc) => void
  onCancel: () => void
}

export default function ResumeDraftForm({
  projectId,
  apiKey,
  templates,
  defaultTemplateId,
  onBusyChange,
  onCreated,
  onCancel,
}: Props) {
  const { contexts, failed, refresh } = useAgentContexts()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [templateId, setTemplateId] = useState(
    defaultTemplateId && templates.some(t => t.id === defaultTemplateId)
      ? defaultTemplateId
      : (templates[0]?.id ?? '')
  )
  const [useJob, setUseJob] = useState(true)
  const [jobTitle, setJobTitle] = useState('')
  const [jobText, setJobText] = useState('')
  const [title, setTitle] = useState('')
  const [titleEdited, setTitleEdited] = useState(false)
  const [message, setMessage] = useState('')
  const [model, setModel] = useState(() => defaultModel(apiKey, 'chat'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController>()

  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange])

  // Suggest a document title from the job until the user types their own.
  const suggestedTitle =
    'Resume' + (useJob && jobTitle.trim() ? ' - ' + jobTitle.trim() : '')
  const docTitle = titleEdited ? title : suggestedTitle

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const chosen = (contexts ?? []).filter(context => selected.has(context.id))
    if (!templateId) return setError('Choose a .tex template.')
    if (!docTitle.trim()) return setError('Enter a title for the new document.')
    if (!model.trim()) return setError('Enter a model ID.')
    if (!chosen.length && !message.trim()) {
      return setError('Select a context or tell the agent about yourself.')
    }
    if (useJob && (!jobTitle.trim() || !jobText.trim())) {
      return setError(
        'Enter the job title and description, or clear “Include job description”.'
      )
    }
    setError('')
    setBusy(true)
    controller.current = new AbortController()
    try {
      const doc = await postJSON<DraftedDoc>(
        '/project/' + projectId + '/agent/resume',
        {
          signal: controller.current.signal,
          body: {
            keyId: apiKey.id,
            model: model.trim(),
            templateId,
            title: docTitle.trim(),
            contexts: chosen.map(({ id, revision }) => ({ id, revision })),
            job: useJob
              ? { title: jobTitle.trim(), description: jobText.trim() }
              : undefined,
            message: message.trim(),
          },
        }
      )
      if (useJob) {
        saveDraftJob(projectId, doc._id, {
          title: jobTitle.trim(),
          description: jobText.trim(),
        })
      }
      onCreated(doc)
    } catch (err) {
      if (controller.current?.signal.aborted) return
      setError(
        errorMessage(err, 'Could not draft the resume. Please try again.')
      )
      refresh()
    } finally {
      if (!controller.current?.signal.aborted) setBusy(false)
    }
  }

  function cancel() {
    controller.current?.abort()
    setBusy(false)
    onCancel()
  }

  return (
    <form className="agent-draft-form" onSubmit={submit} noValidate>
      <fieldset disabled={busy} className="d-flex flex-column gap-3">
        {!apiKey.destination && (
          <p role="alert" className="text-danger mb-0">
            The agent can’t send requests with this provider and SDK. Save a key
            for a supported provider in Settings.
          </p>
        )}

        <div>
          <OLFormLabel htmlFor="agent-template">Template</OLFormLabel>
          {templates.length ? (
            <OLFormSelect
              id="agent-template"
              value={templateId}
              onChange={event => setTemplateId(event.target.value)}
            >
              {templates.map(template => (
                <option key={template.id} value={template.id}>
                  {template.path}
                </option>
              ))}
            </OLFormSelect>
          ) : (
            <p className="mb-0 small">
              Add a .tex file with a resume layout to this project to use it as
              a template.
            </p>
          )}
        </div>

        <ContextPicker
          contexts={contexts}
          failed={failed}
          refresh={refresh}
          selected={selected}
          setSelected={setSelected}
        />

        <fieldset>
          <OLFormCheckbox
            id="agent-use-job"
            label="Include job description"
            checked={useJob}
            onChange={event => setUseJob(event.target.checked)}
          />
          <div className="d-flex flex-column gap-2 mt-2">
            <div>
              <OLFormLabel htmlFor="agent-job-title">Job title</OLFormLabel>
              <OLFormControl
                id="agent-job-title"
                value={jobTitle}
                disabled={!useJob}
                maxLength={180}
                placeholder="e.g. Junior Data Analyst at Example Co."
                onChange={event => setJobTitle(event.target.value)}
              />
            </div>
            <div>
              <OLFormLabel htmlFor="agent-job-text">
                Job description
              </OLFormLabel>
              <OLFormControl
                id="agent-job-text"
                as="textarea"
                rows={6}
                value={jobText}
                disabled={!useJob}
                maxLength={40000}
                placeholder="Paste the job description"
                onChange={event => setJobText(event.target.value)}
              />
            </div>
          </div>
        </fieldset>

        <div>
          <OLFormLabel htmlFor="agent-message">Message</OLFormLabel>
          <OLFormControl
            id="agent-message"
            as="textarea"
            rows={3}
            value={message}
            maxLength={10000}
            placeholder="What should the agent focus on? e.g. Keep it to one page and highlight my Python projects."
            onChange={event => setMessage(event.target.value)}
          />
        </div>

        <div className="row g-2">
          <div className="col-sm-7">
            <OLFormLabel htmlFor="agent-doc-title">
              New document title
            </OLFormLabel>
            <OLFormControl
              id="agent-doc-title"
              value={docTitle}
              maxLength={110}
              onChange={event => {
                setTitleEdited(true)
                setTitle(event.target.value)
              }}
            />
          </div>
          <div className="col-sm-5">
            <ModelPicker
              id="agent-model"
              label="Model"
              apiKey={apiKey}
              kind="chat"
              value={model}
              onChange={setModel}
            />
          </div>
        </div>
      </fieldset>

      {error && (
        <p role="alert" className="text-danger mt-3 mb-0">
          {error}
        </p>
      )}
      {busy && (
        <p role="status" className="mt-3 mb-0 small">
          Drafting your resume. This can take up to two minutes…
        </p>
      )}

      <div className="d-flex justify-content-end gap-2 mt-3">
        <OLButton variant="secondary" onClick={cancel}>
          Cancel
        </OLButton>
        <OLButton
          type="submit"
          leadingIcon="edit_document"
          isLoading={busy}
          disabled={!templates.length || !apiKey.destination}
        >
          Draft resume
        </OLButton>
      </div>
    </form>
  )
}
