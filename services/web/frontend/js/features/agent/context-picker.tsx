import { useEffect, useId, useRef, useState } from 'react'
import MaterialIcon from '@/shared/components/material-icon'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormCheckbox from '@/shared/components/ol/ol-form-checkbox'
import {
  AgentContextSummary,
  ContextSection,
  groupContexts,
} from './use-agent-contexts'
import { contextIcon } from './user-contexts'
import SelectAll from './select-all'

type Props = {
  contexts: AgentContextSummary[] | null
  failed: boolean
  refresh: () => void
  selected: Set<string>
  setSelected: (selected: Set<string>) => void
  legend?: string
}

// Checkboxes for saved contexts. Grouped contexts, such as the projects of one
// job, can be picked one by one or all together.
export default function ContextPicker({
  contexts,
  failed,
  refresh,
  selected,
  setSelected,
  legend = 'Contexts',
}: Props) {
  function toggle(ids: string[], checked: boolean) {
    const next = new Set(selected)
    for (const id of ids) {
      if (checked) next.add(id)
      else next.delete(id)
    }
    setSelected(next)
  }

  return (
    <fieldset>
      <legend className="form-label fs-6">{legend}</legend>
      {failed ? (
        <span role="alert">
          Could not load contexts.{' '}
          <OLButton variant="link" onClick={refresh}>
            Retry
          </OLButton>
        </span>
      ) : !contexts ? (
        <span role="status">Loading contexts…</span>
      ) : contexts.length === 0 ? (
        <p className="mb-0 small">
          No contexts yet. Add them under “Your contexts” on the{' '}
          <a href="/project" target="_blank" rel="noopener">
            projects page
          </a>
          .
        </p>
      ) : (
        <>
          <SelectAll
            ids={contexts.map(context => context.id)}
            selected={selected}
            onChange={setSelected}
            label="contexts"
          />
          <div className="agent-draft-contexts">
            {groupContexts(contexts).map(section =>
              section.group === null ? (
                section.items.map(context => (
                  <ContextCheckbox
                    key={context.id}
                    context={context}
                    checked={selected.has(context.id)}
                    onChange={checked => toggle([context.id], checked)}
                  />
                ))
              ) : (
                <ContextGroup
                  key={'group-' + section.group}
                  section={section}
                  selected={selected}
                  onToggle={toggle}
                />
              )
            )}
          </div>
        </>
      )}
    </fieldset>
  )
}

function ContextCheckbox({
  context,
  checked,
  onChange,
}: {
  context: AgentContextSummary
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <OLFormCheckbox
      id={'agent-context-' + context.id}
      label={
        <span className="agent-draft-context-label">
          <MaterialIcon type={contextIcon(context.title)} />
          {context.title}
        </span>
      }
      aria-label={context.title}
      title={context.preview}
      checked={checked}
      onChange={event => onChange(event.target.checked)}
    />
  )
}

// A group, such as one employer, whose contexts can be picked one by one or
// all together. The group box is mixed when only some are ticked.
function ContextGroup({
  section,
  selected,
  onToggle,
}: {
  section: ContextSection
  selected: Set<string>
  onToggle: (ids: string[], checked: boolean) => void
}) {
  const ids = section.items.map(context => context.id)
  const count = ids.filter(id => selected.has(id)).length
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement | null>(null)
  const listId = useId()

  useEffect(() => {
    if (input.current) {
      input.current.indeterminate = count > 0 && count < ids.length
    }
  }, [count, ids.length])

  return (
    <div className="agent-draft-group">
      <div className="agent-draft-group-header">
        <OLFormCheckbox
          id={listId + '-all'}
          inputRef={input}
          label={
            <span className="agent-draft-context-label">
              <MaterialIcon type={contextIcon(section.group ?? '')} />
              <strong>{section.group}</strong>
            </span>
          }
          aria-label={section.group ?? ''}
          checked={count === ids.length}
          onChange={event => onToggle(ids, event.target.checked)}
        />
        <button
          type="button"
          className="agent-draft-group-toggle"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={(open ? 'Hide ' : 'Choose from ') + (section.group ?? '')}
          onClick={() => setOpen(!open)}
        >
          {count}/{ids.length}
          <MaterialIcon type={open ? 'expand_less' : 'expand_more'} />
        </button>
      </div>
      {open && (
        <div id={listId} className="agent-draft-group-items">
          {section.items.map(context => (
            <ContextCheckbox
              key={context.id}
              context={context}
              checked={selected.has(context.id)}
              onChange={checked => onToggle([context.id], checked)}
            />
          ))}
        </div>
      )}
    </div>
  )
}
