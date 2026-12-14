import { FormEvent, useState } from 'react'
import {
  deleteJSON,
  FetchError,
  getJSON,
  postJSON,
  putJSON,
} from '@/infrastructure/fetch-json'
import MaterialIcon from '@/shared/components/material-icon'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import {
  AgentContext,
  AgentContextSummary,
  agentContextsPath,
  groupContexts,
  notifyAgentContextsChanged,
  useAgentContexts,
} from './use-agent-contexts'

type Editing =
  | { mode: 'new'; group?: string }
  | { mode: 'edit'; context: AgentContext }

const suggestions = [
  'Profile & contact',
  'Education',
  'Work experience',
  'Projects',
  'Skills',
  'Certifications',
  'Achievements & awards',
]

const icons: [RegExp, string][] = [
  [/educat|college|school|degree|gpa|universit/i, 'school'],
  [/experience|work|job|employ|career|intern/i, 'work'],
  [/open.?source|github|contribut/i, 'code'],
  [/project/i, 'rocket_launch'],
  [/skill|tech|stack|tool/i, 'construction'],
  [/certif|course|licen/i, 'workspace_premium'],
  [/award|achiev|honou?r|rank/i, 'emoji_events'],
  [/speak|talk|communit|volunt/i, 'record_voice_over'],
  [/profile|contact|about|summary|personal/i, 'person'],
]

export function contextIcon(title: string) {
  return icons.find(([pattern]) => pattern.test(title))?.[1] ?? 'description'
}

function formatSize(length?: number) {
  if (length === undefined) return ''
  return length < 1000
    ? `${length} characters`
    : `${(length / 1000).toFixed(1)}k characters`
}

function isConflict(error: unknown) {
  return error instanceof FetchError && error.response?.status === 409
}

export default function UserContexts() {
  const { contexts, failed, unavailable, refresh } = useAgentContexts()
  const [editing, setEditing] = useState<Editing>()
  const [busyId, setBusyId] = useState<string>()
  const [confirmId, setConfirmId] = useState<string>()
  const [query, setQuery] = useState('')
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

  const needle = query.trim().toLowerCase()
  const shown = contexts?.filter(
    context =>
      !needle ||
      context.title.toLowerCase().includes(needle) ||
      context.group?.toLowerCase().includes(needle) ||
      context.preview?.toLowerCase().includes(needle)
  )
  const groupNames = [
    ...new Set(
      (contexts ?? []).flatMap(context =>
        context.group?.trim() ? [context.group.trim()] : []
      )
    ),
  ]

  function card(context: AgentContextSummary) {
    return (
      <li key={context.id} className="agent-context-card">
        <div className="agent-context-card-title">
          <MaterialIcon
            type={contextIcon(context.title)}
            className="agent-context-card-icon"
          />
          <strong className="text-break">{context.title}</strong>
        </div>
        {context.preview && (
          <p className="agent-context-card-preview">{context.preview}</p>
        )}
        <div className="agent-context-card-footer">
          <span className="small">{formatSize(context.length)}</span>
          {confirmId === context.id ? (
            <div className="d-flex gap-1">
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
            <div className="d-flex gap-1">
              <OLButton
                size="sm"
                variant="ghost"
                leadingIcon="edit"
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
                leadingIcon="delete"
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
        </div>
      </li>
    )
  }

  return (
    <section className="agent-user-contexts" aria-labelledby="contexts-heading">
      <div className="agent-user-contexts-header">
        <div className="agent-user-contexts-intro">
          <h2 id="contexts-heading" className="h4 mb-1">
            Your contexts
            {contexts && contexts.length > 0 && (
              <span className="agent-user-contexts-count">
                {contexts.length}
              </span>
            )}
          </h2>
          <p className="small mb-0">
            Facts about you, grouped by topic: education, experience, projects,
            skills and more. Tick them in the Agent to draft a resume for a job.
            Contexts are encrypted on this computer.
          </p>
        </div>
        <div className="agent-user-contexts-actions">
          {contexts && contexts.length > 4 && (
            <OLFormControl
              type="search"
              size="sm"
              aria-label="Search contexts"
              placeholder="Search contexts"
              value={query}
              prepend={<MaterialIcon type="search" />}
              onChange={event => setQuery(event.target.value)}
            />
          )}
          <OLButton
            variant="primary"
            size="sm"
            leadingIcon="add"
            onClick={() => {
              reset()
              setEditing({ mode: 'new' })
            }}
          >
            Add context
          </OLButton>
        </div>
      </div>

      {notice && (
        <p role="status" className="small mt-3 mb-0">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger small mt-3 mb-0">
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
      ) : !contexts || !shown ? (
        <p role="status" className="mt-3 mb-0">
          Loading contexts…
        </p>
      ) : contexts.length === 0 ? (
        <div className="agent-user-contexts-empty">
          <MaterialIcon
            type="badge"
            className="agent-user-contexts-empty-icon"
          />
          <p className="mb-0">
            No contexts yet. Add one per topic, for example Education or Work
            experience, so the Agent can pick the right facts for each job.
          </p>
        </div>
      ) : shown.length === 0 ? (
        <p className="mt-3 mb-0 small">No contexts match “{query.trim()}”.</p>
      ) : (
        groupContexts(shown).map(section =>
          section.group === null ? (
            <ul key="" className="agent-context-grid">
              {section.items.map(card)}
            </ul>
          ) : (
            <section
              key={'group-' + section.group}
              className="agent-context-group"
              aria-label={section.group}
            >
              <div className="agent-context-group-header">
                <h3 className="h6 mb-0">
                  <MaterialIcon type={contextIcon(section.group)} />
                  {section.group}
                  <span className="agent-user-contexts-count">
                    {section.items.length}
                  </span>
                </h3>
                <OLButton
                  size="sm"
                  variant="ghost"
                  leadingIcon="add"
                  onClick={() => {
                    reset()
                    setEditing({ mode: 'new', group: section.group! })
                  }}
                  aria-label={'Add to ' + section.group}
                >
                  Add to group
                </OLButton>
              </div>
              <ul className="agent-context-grid">{section.items.map(card)}</ul>
            </section>
          )
        )
      )}

      <OLModal
        show={Boolean(editing)}
        onHide={() => reset()}
        size="lg"
        aria-labelledby="context-dialog-title"
        centered
      >
        {editing && (
          <ContextForm
            key={editing.mode === 'edit' ? editing.context.id : 'new'}
            initial={editing.mode === 'edit' ? editing.context : undefined}
            defaultGroup={editing.mode === 'new' ? editing.group : undefined}
            groupNames={groupNames}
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
      </OLModal>
    </section>
  )
}

function ContextForm({
  initial,
  defaultGroup,
  groupNames,
  onCancel,
  onSaved,
  onConflict,
}: {
  initial?: AgentContext
  defaultGroup?: string
  groupNames: string[]
  onCancel: () => void
  onSaved: (message: string) => void
  onConflict: () => void
}) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [text, setText] = useState(initial?.text ?? '')
  const [group, setGroup] = useState(initial?.group ?? defaultGroup ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!title.trim() || !text.trim()) {
      setError('Enter a title and some details.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (initial) {
        await putJSON(agentContextsPath + '/' + initial.id, {
          body: {
            title: title.trim(),
            text: text.trim(),
            group: group.trim() || undefined,
            revision: initial.revision,
          },
        })
        onSaved('Context saved.')
      } else {
        await postJSON(agentContextsPath, {
          body: {
            title: title.trim(),
            text: text.trim(),
            group: group.trim() || undefined,
          },
        })
        onSaved('Context added.')
      }
    } catch (error) {
      if (isConflict(error)) return onConflict()
      setError('Could not save this context. Please try again.')
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} noValidate>
      <OLModalHeader closeButton={!busy}>
        <OLModalTitle id="context-dialog-title">
          {initial ? 'Edit context' : 'Add context'}
        </OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <fieldset disabled={busy} className="d-flex flex-column gap-3">
          <div>
            <OLFormLabel htmlFor="context-title">Title</OLFormLabel>
            <OLFormControl
              id="context-title"
              value={title}
              placeholder="e.g. Education"
              maxLength={120}
              required
              autoFocus
              onChange={event => setTitle(event.target.value)}
            />
            {!initial && !group && (
              <div className="agent-context-suggestions">
                {suggestions.map(suggestion => (
                  <button
                    key={suggestion}
                    type="button"
                    className="agent-context-chip"
                    aria-pressed={title === suggestion}
                    onClick={() => setTitle(suggestion)}
                  >
                    <MaterialIcon type={contextIcon(suggestion)} />
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div>
            <OLFormLabel htmlFor="context-group">Group (optional)</OLFormLabel>
            <OLFormControl
              id="context-group"
              value={group}
              list="context-group-names"
              placeholder="e.g. a company name, to keep each of its projects separate"
              maxLength={120}
              onChange={event => setGroup(event.target.value)}
            />
            <datalist id="context-group-names">
              {groupNames.map(name => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <div className="small mt-1">
              Contexts in the same group are shown together, and the Agent can
              use one, some or all of them.
            </div>
          </div>
          <div>
            <OLFormLabel htmlFor="context-text">Details</OLFormLabel>
            <OLFormControl
              id="context-text"
              as="textarea"
              rows={14}
              value={text}
              className="agent-context-textarea"
              placeholder={
                'Keep everything about one topic here, e.g.\n' +
                'B.Tech Computer Science, Example University, 2019–2023, CGPA 8.7\n' +
                'Software Intern, Example Co., Jun–Aug 2022: built …'
              }
              maxLength={40000}
              required
              onChange={event => setText(event.target.value)}
            />
            <div className="small text-end mt-1">
              {text.length.toLocaleString()} / 40,000
            </div>
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="text-danger small mt-2 mb-0">
            {error}
          </p>
        )}
      </OLModalBody>
      <OLModalFooter>
        <OLButton variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </OLButton>
        <OLButton type="submit" isLoading={busy}>
          {initial ? 'Save context' : 'Add context'}
        </OLButton>
      </OLModalFooter>
    </form>
  )
}
