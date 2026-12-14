import { FormEvent, useState } from 'react'
import {
  deleteJSON,
  FetchError,
  getJSON,
  postJSON,
  putJSON,
} from '@/infrastructure/fetch-json'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import {
  AgentContext,
  AgentContextSummary,
  agentContextsPath,
  notifyAgentContextsChanged,
  useAgentContexts,
} from './use-agent-contexts'

type Editing = { mode: 'new' } | { mode: 'edit'; context: AgentContext }

function isConflict(error: unknown) {
  return error instanceof FetchError && error.response?.status === 409
}

export default function UserContexts() {
  const { contexts, failed, unavailable, refresh } = useAgentContexts()
  const [editing, setEditing] = useState<Editing>()
  const [busyId, setBusyId] = useState<string>()
  const [confirmId, setConfirmId] = useState<string>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  if (unavailable) return null

  function reset(message = '') {
    setEditing(undefined)
    setConfirmId(undefined)
    setError('')
    setNotice(message)
  }

  async function startEdit(summary: AgentContextSummary) {
    reset()
    setBusyId(summary.id)
    try {
      const context = await getJSON<AgentContext>(
        agentContextsPath + '/' + summary.id
      )
      setEditing({ mode: 'edit', context })
    } catch {
      setError('Could not open this context. Please try again.')
      refresh()
    } finally {
      setBusyId(undefined)
    }
  }

  async function remove(summary: AgentContextSummary) {
    setBusyId(summary.id)
    setError('')
    try {
      await deleteJSON(agentContextsPath + '/' + summary.id, {
        body: { revision: summary.revision },
      })
      reset('Context removed.')
    } catch (error) {
      setError(
        isConflict(error)
          ? 'This context changed elsewhere. Review it and try again.'
          : 'Could not remove this context. Please try again.'
      )
      setConfirmId(undefined)
    } finally {
      setBusyId(undefined)
      notifyAgentContextsChanged()
    }
  }

  return (
    <section className="agent-user-contexts" aria-labelledby="contexts-heading">
      <div className="d-flex align-items-center justify-content-between gap-2 flex-wrap">
        <div>
          <h2 id="contexts-heading" className="h4 mb-1">
            Your contexts
          </h2>
          <p className="small text-muted mb-0">
            Save facts about yourself, such as projects, education, GPA,
            experience and work history. Select them in the Agent to draft a
            resume. Contexts are encrypted on this computer.
          </p>
        </div>
        {!editing && (
          <OLButton
            variant="secondary"
            leadingIcon="add"
            onClick={() => {
              reset()
              setEditing({ mode: 'new' })
            }}
          >
            Add context
          </OLButton>
        )}
      </div>

      {editing && (
        <ContextForm
          key={editing.mode === 'edit' ? editing.context.id : 'new'}
          initial={editing.mode === 'edit' ? editing.context : undefined}
          onCancel={() => reset()}
          onSaved={message => {
            reset(message)
            notifyAgentContextsChanged()
          }}
          onConflict={() => {
            reset()
            setError(
              'This context changed elsewhere. Open it again to see the latest version.'
            )
            notifyAgentContextsChanged()
          }}
        />
      )}

      {notice && (
        <p role="status" className="small mt-2 mb-0">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger small mt-2 mb-0">
          {error}
        </p>
      )}

      {failed ? (
        <p role="alert" className="mt-3 mb-0">
          Could not load your contexts.{' '}
          <OLButton variant="link" onClick={refresh}>
            Retry
          </OLButton>
        </p>
      ) : !contexts ? (
        <p role="status" className="mt-3 mb-0">
          Loading contexts…
        </p>
      ) : contexts.length === 0 ? (
        !editing && (
          <p className="mt-3 mb-0 small">
            No contexts yet. Add one for each topic, for example “Projects” or
            “Work history”.
          </p>
        )
      ) : (
        <ul className="list-unstyled mt-3 mb-0">
          {contexts.map(context => (
            <li
              key={context.id}
              className="border-top py-2 d-flex align-items-center justify-content-between flex-wrap gap-2"
            >
              <strong className="text-break">{context.title}</strong>
              {confirmId === context.id ? (
                <div className="d-flex gap-2">
                  <OLButton
                    size="sm"
                    variant="secondary"
                    disabled={busyId === context.id}
                    onClick={() => setConfirmId(undefined)}
                  >
                    Cancel
                  </OLButton>
                  <OLButton
                    size="sm"
                    variant="danger"
                    isLoading={busyId === context.id}
                    onClick={() => remove(context)}
                  >
                    Confirm removal
                  </OLButton>
                </div>
              ) : (
                <div className="d-flex gap-2">
                  <OLButton
                    size="sm"
                    variant="secondary"
                    isLoading={busyId === context.id}
                    disabled={Boolean(busyId)}
                    onClick={() => startEdit(context)}
                    aria-label={'Edit ' + context.title}
                  >
                    Edit
                  </OLButton>
                  <OLButton
                    size="sm"
                    variant="danger-ghost"
                    disabled={Boolean(busyId)}
                    onClick={() => {
                      setNotice('')
                      setConfirmId(context.id)
                    }}
                    aria-label={'Remove ' + context.title}
                  >
                    Remove
                  </OLButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ContextForm({
  initial,
  onCancel,
  onSaved,
  onConflict,
}: {
  initial?: AgentContext
  onCancel: () => void
  onSaved: (message: string) => void
  onConflict: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const title = String(data.get('title')).trim()
    const text = String(data.get('text')).trim()
    if (!title || !text) {
      setError('Enter a title and some details.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (initial) {
        await putJSON(agentContextsPath + '/' + initial.id, {
          body: { title, text, revision: initial.revision },
        })
        onSaved('Context saved.')
      } else {
        await postJSON(agentContextsPath, { body: { title, text } })
        onSaved('Context added.')
      }
    } catch (error) {
      if (isConflict(error)) return onConflict()
      setError('Could not save this context. Please try again.')
      setBusy(false)
    }
  }

  return (
    <form className="agent-context-form mt-3" onSubmit={save}>
      <fieldset disabled={busy} className="d-flex flex-column gap-2">
        <div>
          <OLFormLabel htmlFor="context-title">Title</OLFormLabel>
          <OLFormControl
            id="context-title"
            name="title"
            defaultValue={initial?.title}
            placeholder="e.g. Projects, Education, Work history"
            maxLength={120}
            required
            autoFocus
          />
        </div>
        <div>
          <OLFormLabel htmlFor="context-text">Details</OLFormLabel>
          <OLFormControl
            id="context-text"
            name="text"
            as="textarea"
            rows={10}
            defaultValue={initial?.text}
            placeholder={
              'e.g. B.Sc. Computer Science, Example University, 2021–2025, GPA 3.8/4.0\n' +
              'Software Intern, Example Co., Jun–Aug 2024: built …'
            }
            maxLength={40000}
            required
          />
        </div>
        <div className="d-flex gap-2">
          <OLButton type="submit" isLoading={busy}>
            {initial ? 'Save context' : 'Add context'}
          </OLButton>
          <OLButton variant="secondary" onClick={onCancel}>
            Cancel
          </OLButton>
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="text-danger small mt-2 mb-0">
          {error}
        </p>
      )}
    </form>
  )
}
