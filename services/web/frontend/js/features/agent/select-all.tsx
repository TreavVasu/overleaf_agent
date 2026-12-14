import { useEffect, useId, useRef } from 'react'
import OLFormCheckbox from '@/shared/components/ol/ol-form-checkbox'

type Props = {
  // Items in this checklist, and which of them are ticked.
  ids: string[]
  selected: Set<string>
  onChange: (selected: Set<string>) => void
  // Names the checklist for screen readers, e.g. "contexts".
  label: string
}

// A "Select all" box for a checklist. It is mixed when only some items are
// ticked, and changes only this list's items in a shared selection.
export default function SelectAll({ ids, selected, onChange, label }: Props) {
  const input = useRef<HTMLInputElement | null>(null)
  const id = useId()
  const count = ids.filter(item => selected.has(item)).length
  const all = ids.length > 0 && count === ids.length

  useEffect(() => {
    if (input.current) input.current.indeterminate = count > 0 && !all
  }, [count, all])

  if (ids.length < 2) return null

  return (
    <div className="agent-select-all small">
      <OLFormCheckbox
        id={id}
        inputRef={input}
        label="Select all"
        aria-label={'Select all ' + label}
        checked={all}
        onChange={event => {
          const next = new Set(selected)
          for (const item of ids) {
            if (event.target.checked) next.add(item)
            else next.delete(item)
          }
          onChange(next)
        }}
      />
      <span className="agent-select-all-count">
        {count} of {ids.length} selected
      </span>
    </div>
  )
}
