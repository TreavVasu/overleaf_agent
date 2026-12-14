import { FormEvent, useState } from 'react'
import { apiKeySdks } from '@shared/api-key-sdks.mjs'
import { deleteJSON, postJSON } from '@/infrastructure/fetch-json'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import { apiKeysPath, notifyApiKeysChanged, useApiKeys } from './use-api-keys'
import KeyModels from './key-models'

export default function ApiKeySettings() {
  const { keys, failed, refresh } = useApiKeys()
  const [busy, setBusy] = useState(false)
  const [confirmId, setConfirmId] = useState<string>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const provider = String(data.get('provider')).trim()
    const apiKey = String(data.get('apiKey')).trim()
    setNotice('')
    setConfirmId(undefined)
    if (!provider || !apiKey || /\s/.test(apiKey)) {
      setError('Enter a provider and an API key without spaces.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await postJSON(apiKeysPath, {
        body: {
          provider,
          apiKey,
          sdk: data.get('sdk'),
          validThrough: data.get('validThrough') || undefined,
        },
      })
      form.reset()
      setNotice('API key saved.')
      notifyApiKeysChanged()
    } catch {
      setError('Could not save the API key. Check the fields and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await deleteJSON(apiKeysPath + '/' + id)
      setNotice('API key removed.')
      notifyApiKeysChanged()
    } catch {
      setError('Could not remove the API key. Please try again.')
    } finally {
      setConfirmId(undefined)
      setBusy(false)
    }
  }

  return (
    <section id="setting-apiKeys" aria-labelledby="api-keys-heading">
      <h3 id="api-keys-heading">API keys</h3>
      <p className="small">
        Keys are encrypted on this computer and available only to your account.
        The agent checks the optional date locally.
      </p>
      <form onSubmit={save} method="post" autoComplete="off">
        <fieldset disabled={busy} className="row g-3">
          <div className="col-sm-6">
            <OLFormLabel htmlFor="api-provider">Provider</OLFormLabel>
            <OLFormControl
              id="api-provider"
              name="provider"
              placeholder="e.g. OpenRouter"
              maxLength={80}
              required
            />
          </div>
          <div className="col-sm-6">
            <OLFormLabel htmlFor="api-sdk">SDK compatibility</OLFormLabel>
            <OLFormSelect id="api-sdk" name="sdk" required>
              {apiKeySdks.map(sdk => (
                <option key={sdk}>{sdk}</option>
              ))}
            </OLFormSelect>
          </div>
          <div className="col-sm-6">
            <OLFormLabel htmlFor="api-secret">API key</OLFormLabel>
            <OLFormControl
              id="api-secret"
              name="apiKey"
              type="password"
              placeholder="Paste your API key"
              autoComplete="off"
              spellCheck={false}
              maxLength={8192}
              required
            />
          </div>
          <div className="col-sm-6">
            <OLFormLabel htmlFor="api-expiry">
              Valid through (optional)
            </OLFormLabel>
            <OLFormControl
              id="api-expiry"
              type="date"
              name="validThrough"
              max="9999-12-31"
            />
          </div>
          <div className="col-12 d-flex align-items-center gap-2">
            <OLButton type="submit" isLoading={busy && !confirmId}>
              Save API key
            </OLButton>
            {notice && (
              <span role="status" className="small">
                {notice}
              </span>
            )}
          </div>
        </fieldset>
      </form>
      {error && (
        <p className="text-danger mt-2" role="alert">
          {error}
        </p>
      )}
      {failed ? (
        <p role="alert" className="mt-3">
          Could not load API keys.{' '}
          <OLButton variant="link" onClick={refresh}>
            Retry
          </OLButton>
        </p>
      ) : keys && keys.length > 0 ? (
        <ul className="list-unstyled mt-3 mb-0">
          {keys.map(key => (
            <li
              key={key.id}
              className="border-top py-2 d-flex align-items-center flex-wrap justify-content-between gap-2"
            >
              <div className="text-break">
                <strong>{key.provider}</strong>{' '}
                <span className="small">••••{key.hint}</span>
                <div className="small">
                  {key.sdk}
                  {key.validThrough && (
                    <span className={key.expired ? 'text-danger' : ''}>
                      {' · '}
                      {key.expired ? 'Expired' : 'Valid through'}{' '}
                      {key.validThrough}
                    </span>
                  )}
                </div>
              </div>
              {confirmId === key.id ? (
                <div className="d-flex gap-2">
                  <OLButton
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setConfirmId(undefined)}
                  >
                    Cancel
                  </OLButton>
                  <OLButton
                    size="sm"
                    variant="danger"
                    isLoading={busy}
                    onClick={() => remove(key.id)}
                  >
                    Confirm removal
                  </OLButton>
                </div>
              ) : (
                <OLButton
                  size="sm"
                  variant="danger-ghost"
                  disabled={busy}
                  onClick={() => setConfirmId(key.id)}
                >
                  Remove
                </OLButton>
              )}
              <KeyModels apiKey={key} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
