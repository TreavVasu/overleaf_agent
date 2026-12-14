import { FormEvent, useEffect, useRef, useState } from 'react'
import { postJSON } from '@/infrastructure/fetch-json'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormCheckbox from '@/shared/components/ol/ol-form-checkbox'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import ContextPicker from './context-picker'
import SelectAll from './select-all'
import ModelPicker, { defaultModel } from './model-picker'
import type { SavedJob } from './job-store'
import { errorMessage, useAgentContexts } from './use-agent-contexts'
import type { ApiKeySummary } from './use-api-keys'

export type RevisedDoc = { _id: string; name: string; replaced: boolean }
export type TermList = { title: string; terms: string[] }

type Props = {
  projectId: string
  docId: string
  docName: string
  keys: ApiKeySummary[]
  job?: SavedJob
  // Job terms the resume lacks, in titled lists. The user ticks only those
  // they really have.
  missingTerms?: TermList[]
  earlierRequests?: string[]
  defaultOutput: 'replace' | 'new'
  requestLabel: string
  requestRequired: boolean
  submitLabel: string
  onBusyChange?: (busy: boolean) => void
  onDone: (doc: RevisedDoc, request: string) => void
  onCancel?: () => void
}

const canChat = (key: ApiKeySummary) => !key.expired && Boolean(key.destination)

export default function ReviseForm({
  projectId,
  docId,
  docName,
  keys,
  job,
  missingTerms = [],
  earlierRequests = [],
  defaultOutput,
  requestLabel,
  requestRequired,
  submitLabel,
  onBusyChange,
  onDone,
  onCancel,
}: Props) {
  const { contexts, failed, refresh } = useAgentContexts()
  const allTerms = [...new Set(missingTerms.flatMap(list => list.terms))]
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set())
  const [details, setDetails] = useState('')
  const [request, setRequest] = useState('')
  const [keyId, setKeyId] = useState(() => keys.find(canChat)?.id ?? '')
  const apiKey = keys.find(key => key.id === keyId)
  const [model, setModel] = useState(() => defaultModel(apiKey, 'chat'))
  const [output, setOutput] = useState(defaultOutput)
  const [title, setTitle] = useState(
    () => docName.replace(/\.tex$/i, '') + ' - revised'
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController>()

  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const terms = allTerms.filter(term => confirmed.has(term))
    if (!apiKey) return setError('Choose an API key.')
    if (!model.trim()) return setError('Enter a model ID.')
    if (requestRequired && !request.trim()) {
      return setError('Tell the agent what to change.')
    }
    if (!request.trim() && !terms.length) {
      return setError('Tick a skill you have or tell the agent what to change.')
    }
    if (terms.length && !details.trim()) {
      return setError('Describe where and how you used the skills you ticked.')
    }
    if (output === 'new' && !title.trim()) {
      return setError('Enter a title for the new document.')
    }
    setError('')
    setBusy(true)
    controller.current = new AbortController()
    try {
      const doc = await postJSON<RevisedDoc>(
        '/project/' + projectId + '/agent/revise',
        {
          signal: controller.current.signal,
          body: {
            keyId: apiKey.id,
            model: model.trim(),
            docId,
            output,
            title: output === 'new' ? title.trim() : undefined,
            request: request.trim(),
            earlierRequests,
            job: job?.description
              ? job.title
                ? job
                : { description: job.description }
              : undefined,
            confirmed: terms,
            details: terms.length ? details.trim() : '',
            contexts: (contexts ?? [])
              .filter(context => selected.has(context.id))
              .map(({ id, revision }) => ({ id, revision })),
          },
        }
      )
      setRequest('')
      setBusy(false)
      onDone(doc, request.trim() || 'Add confirmed skills: ' + terms.join(', '))
    } catch (err) {
      if (controller.current?.signal.aborted) return
      setError(
        errorMessage(err, 'Could not revise the resume. Please try again.')
      )
      refresh()
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="agent-revise-form">
      <fieldset disabled={busy} className="d-flex flex-column gap-3">
        {allTerms.length > 0 && (
          <fieldset>
            <legend className="form-label fs-6">
              Missing from your resume: tick only what you have done
            </legend>
            {missingTerms
              .filter(list => list.terms.length > 0)
              .map(list => (
                <div key={list.title} className="agent-revise-term-list">
                  <div className="agent-revise-term-header">
                    <span className="small fw-bold">{list.title}</span>
                    <SelectAll
                      ids={list.terms}
                      selected={confirmed}
                      onChange={setConfirmed}
                      label={list.title.toLowerCase()}
                    />
                  </div>
                  <div className="agent-revise-terms">
                    {list.terms.map(term => (
                      <OLFormCheckbox
                        key={term}
                        id={'revise-term-' + list.title + '-' + term}
                        label={term}
                        checked={confirmed.has(term)}
                        onChange={event => {
                          const next = new Set(confirmed)
                          if (event.target.checked) next.add(term)
                          else next.delete(term)
                          setConfirmed(next)
                        }}
                      />
                    ))}
                  </div>
                </div>
              ))}
            {confirmed.size > 0 && (
              <div className="mt-2">
                <OLFormLabel htmlFor="revise-details">
                  Where and how did you use them?
                </OLFormLabel>
                <OLFormControl
                  id="revise-details"
                  as="textarea"
                  rows={4}
                  value={details}
                  maxLength={10000}
                  placeholder="e.g. Terraform: wrote modules for our AKS clusters at Providence in 2024."
                  onChange={event => setDetails(event.target.value)}
                />
                <div className="small agent-revise-hint mt-1">
                  The agent adds a ticked skill only where these details support
                  it.
                </div>
              </div>
            )}
          </fieldset>
        )}

        <div>
          <OLFormLabel htmlFor="revise-request">{requestLabel}</OLFormLabel>
          <OLFormControl
            id="revise-request"
            as="textarea"
            rows={3}
            value={request}
            maxLength={10000}
            placeholder="e.g. Keep it to one page, lead with the RAG platform and shorten the skills section."
            onChange={event => setRequest(event.target.value)}
          />
        </div>

        <details className="agent-revise-more">
          <summary>
            Add facts from your contexts
            {selected.size > 0 && ` (${selected.size} selected)`}
          </summary>
          <div className="mt-2">
            <ContextPicker
              contexts={contexts}
              failed={failed}
              refresh={refresh}
              selected={selected}
              setSelected={setSelected}
            />
          </div>
        </details>

        <div className="row g-2">
          {keys.length > 1 && (
            <div className="col-sm-6">
              <OLFormLabel htmlFor="revise-key">API</OLFormLabel>
              <OLFormSelect
                id="revise-key"
                value={keyId}
                onChange={event => setKeyId(event.target.value)}
              >
                {keys.map(key => (
                  <option key={key.id} value={key.id} disabled={!canChat(key)}>
                    {key.provider} · ••••{key.hint}
                    {key.expired ? ' (expired)' : ''}
                  </option>
                ))}
              </OLFormSelect>
            </div>
          )}
          <div className="col-sm-6">
            <ModelPicker
              id="revise-model"
              label="Model"
              apiKey={apiKey}
              kind="chat"
              value={model}
              onChange={setModel}
            />
          </div>
        </div>

        <fieldset>
          <legend className="form-label fs-6">Save the result</legend>
          <OLFormCheckbox
            type="radio"
            name="revise-output"
            id="revise-output-replace"
            label={'Update ' + docName}
            checked={output === 'replace'}
            onChange={() => setOutput('replace')}
          />
          <OLFormCheckbox
            type="radio"
            name="revise-output"
            id="revise-output-new"
            label="Save as a new document"
            checked={output === 'new'}
            onChange={() => setOutput('new')}
          />
          {output === 'new' && (
            <OLFormControl
              className="mt-2"
              aria-label="New document title"
              value={title}
              maxLength={110}
              onChange={event => setTitle(event.target.value)}
            />
          )}
          {output === 'replace' && (
            <div className="small agent-revise-hint mt-1">
              The previous version stays in the project history.
            </div>
          )}
        </fieldset>
      </fieldset>

      {error && (
        <p role="alert" className="text-danger mt-3 mb-0">
          {error}
        </p>
      )}
      {busy && (
        <p role="status" className="mt-3 mb-0 small">
          Revising your resume. This can take up to two minutes…
        </p>
      )}
      <div className="d-flex justify-content-end gap-2 mt-3">
        {onCancel && (
          <OLButton
            variant="secondary"
            onClick={() => {
              controller.current?.abort()
              setBusy(false)
              onCancel()
            }}
          >
            {busy ? 'Stop' : 'Cancel'}
          </OLButton>
        )}
        <OLButton
          type="submit"
          leadingIcon="auto_fix_high"
          isLoading={busy}
          disabled={!keys.some(canChat)}
        >
          {submitLabel}
        </OLButton>
      </div>
    </form>
  )
}
