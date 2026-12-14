import { useEffect, useState } from 'react'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import type { ApiKeySummary, ModelKind } from './use-api-keys'

const other = '__other__'

export function modelOptions(
  apiKey: ApiKeySummary | undefined,
  kind: ModelKind
) {
  const saved = (apiKey?.models ?? [])
    .filter(model => model.kind === kind)
    .map(model => model.model)
  const fallback =
    kind === 'chat'
      ? apiKey?.destination?.model
      : apiKey?.destination?.embeddingModel
  return [...new Set([...saved, ...(fallback ? [fallback] : [])])]
}

// The first saved model, else the provider's default, else nothing.
export function defaultModel(
  apiKey: ApiKeySummary | undefined,
  kind: ModelKind
) {
  return modelOptions(apiKey, kind)[0] ?? ''
}

type Props = {
  id: string
  label: string
  apiKey: ApiKeySummary | undefined
  kind: ModelKind
  value: string
  onChange: (model: string) => void
  disabled?: boolean
}

// A dropdown of saved and default model IDs, with "Other model…" to type one.
export default function ModelPicker({
  id,
  label,
  apiKey,
  kind,
  value,
  onChange,
  disabled,
}: Props) {
  const options = modelOptions(apiKey, kind)
  const [custom, setCustom] = useState(
    () => options.length === 0 || (value !== '' && !options.includes(value))
  )

  // A different key brings different saved models.
  useEffect(() => {
    const next = modelOptions(apiKey, kind)
    setCustom(next.length === 0)
    onChange(next[0] ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey?.id, kind])

  return (
    <div>
      <OLFormLabel htmlFor={id}>{label}</OLFormLabel>
      {options.length > 0 && (
        <OLFormSelect
          id={custom ? id + '-choice' : id}
          aria-label={custom ? label + ' choice' : undefined}
          value={custom ? other : value}
          disabled={disabled}
          onChange={event => {
            if (event.target.value === other) {
              setCustom(true)
              onChange('')
            } else {
              setCustom(false)
              onChange(event.target.value)
            }
          }}
        >
          {options.map(model => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
          <option value={other}>Other model…</option>
        </OLFormSelect>
      )}
      {custom && (
        <OLFormControl
          id={id}
          className={options.length ? 'mt-2' : undefined}
          value={value}
          maxLength={150}
          spellCheck={false}
          disabled={disabled}
          placeholder={kind === 'embedding' ? 'Embedding model ID' : 'Model ID'}
          onChange={event => onChange(event.target.value)}
        />
      )}
    </div>
  )
}
