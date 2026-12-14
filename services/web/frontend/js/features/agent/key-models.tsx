import { FormEvent, useState } from 'react'
import { deleteJSON, postJSON } from '@/infrastructure/fetch-json'
import MaterialIcon from '@/shared/components/material-icon'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import {
  ApiKeySummary,
  apiKeysPath,
  ModelKind,
  notifyApiKeysChanged,
} from './use-api-keys'

const kindLabels: Record<ModelKind, string> = {
  chat: 'Chat',
  embedding: 'Embedding',
}

// Model IDs saved for one API key. They fill the model dropdowns in the Agent
// and the match report. Models that work are also saved automatically.
export default function KeyModels({ apiKey }: { apiKey: ApiKeySummary }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const models = apiKey.models ?? []
  const label = apiKey.provider + ' ••••' + apiKey.hint

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const model = String(data.get('model')).trim()
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(model)) {
      setError('Enter a model ID without spaces.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await postJSON(apiKeysPath + '/' + apiKey.id + '/models', {
        body: { kind: data.get('kind'), model },
      })
      form.reset()
      notifyApiKeysChanged()
    } catch {
      setError('Could not save this model. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    setBusy(true)
    setError('')
    try {
      await deleteJSON(apiKeysPath + '/' + apiKey.id + '/models/' + id)
      notifyApiKeysChanged()
    } catch {
      setError('Could not remove this model. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="agent-key-models">
      {models.length > 0 && (
        <ul className="agent-key-model-list" aria-label={'Models for ' + label}>
          {models.map(model => (
            <li key={model.id} className="agent-key-model">
              <span className="agent-key-model-kind">
                {kindLabels[model.kind]}
              </span>
              {model.model}
              <button
                type="button"
                disabled={busy}
                aria-label={'Remove ' + model.model}
                onClick={() => remove(model.id)}
              >
                <MaterialIcon type="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="agent-key-model-form" onSubmit={add}>
        <OLFormSelect
          name="kind"
          size="sm"
          aria-label={'Model type for ' + label}
          disabled={busy}
          defaultValue="chat"
        >
          <option value="chat">Chat</option>
          <option value="embedding">Embedding</option>
        </OLFormSelect>
        <OLFormControl
          name="model"
          size="sm"
          aria-label={'Model ID for ' + label}
          placeholder="Model ID"
          maxLength={150}
          spellCheck={false}
          disabled={busy}
          required
        />
        <OLButton type="submit" size="sm" variant="secondary" isLoading={busy}>
          Save model
        </OLButton>
      </form>
      {error && (
        <p role="alert" className="text-danger small mb-0 mt-1">
          {error}
        </p>
      )}
    </div>
  )
}
