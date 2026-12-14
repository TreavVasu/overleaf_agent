import { ReactNode, useCallback, useState } from 'react'
import { postJSON } from '@/infrastructure/fetch-json'
import { useRailContext } from '@/features/ide-react/context/rail-context'
import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import {
  OLModal,
  OLModalBody,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import { ApiKeySummary, apiKeysPath, useApiKeys } from './use-api-keys'
import EditorResumeDraft from './editor-resume-draft'

function manageKeys() {
  window.dispatchEvent(new CustomEvent('ui.toggle-settings', { detail: true }))
  window.dispatchEvent(
    new CustomEvent('ui.focus-setting', { detail: 'apiKeys' })
  )
}

export default function AgentPanel() {
  const { selectedTab, isOpen } = useRailContext()
  if (selectedTab !== 'agent' || !isOpen) return null
  return (
    <div className="agent-panel">
      <RailPanelHeader title="Agent" />
      <AgentControls
        renderDialog={(apiKey, close, setBusy) => (
          <EditorResumeDraft
            apiKey={apiKey}
            onClose={close}
            onBusyChange={setBusy}
          />
        )}
      />
    </div>
  )
}

type RenderDialog = (
  apiKey: ApiKeySummary,
  close: () => void,
  setBusy: (busy: boolean) => void
) => ReactNode

export function AgentControls({
  renderDialog,
}: {
  renderDialog?: RenderDialog
}) {
  const { keys, failed, refresh } = useApiKeys()
  const [selected, setSelected] = useState('')
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [show, setShow] = useState(false)
  const [dialogBusy, setDialogBusy] = useState(false)
  // Keep the dialog's key fixed while it is open, even if the list refreshes.
  const [dialogKey, setDialogKey] = useState<ApiKeySummary>()
  const current = keys?.find(key => key.id === selected)

  const close = useCallback(() => {
    setShow(false)
    setDialogBusy(false)
  }, [])

  async function start() {
    if (!current || current.expired || checking) return
    setError('')
    setChecking(true)
    try {
      const { status } = await postJSON<{ status: string }>(
        apiKeysPath + '/' + current.id + '/check'
      )
      if (status === 'ready') {
        setDialogKey(current)
        setShow(true)
      } else {
        setError(
          status === 'expired'
            ? 'This API key has expired.'
            : 'This key cannot be opened. Save it again in Settings.'
        )
        refresh()
      }
    } catch {
      setError(
        'Could not check this API key. Please select a saved key and try again.'
      )
      refresh()
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="agent-controls">
      {failed ? (
        <>
          <span role="alert">Could not load API keys.</span>
          <OLButton variant="secondary" onClick={refresh}>
            Retry
          </OLButton>
        </>
      ) : !keys ? (
        <span role="status">Loading API keys…</span>
      ) : keys.length === 0 ? (
        <>
          <p className="mb-0">Add an API key in Settings to start the agent.</p>
          <OLButton variant="secondary" leadingIcon="add" onClick={manageKeys}>
            Add API key
          </OLButton>
        </>
      ) : (
        <>
          <div>
            <OLFormLabel htmlFor="agent-api">API</OLFormLabel>
            <OLFormSelect
              id="agent-api"
              value={current?.id ?? ''}
              disabled={checking}
              onChange={event => {
                setSelected(event.target.value)
                setError('')
              }}
            >
              <option disabled value="">
                Select an API
              </option>
              {keys.map(key => (
                <option key={key.id} value={key.id} disabled={key.expired}>
                  {key.provider} · ••••{key.hint} · {key.sdk}
                  {key.expired ? ' (expired)' : ''}
                </option>
              ))}
            </OLFormSelect>
          </div>
          {current && !current.expired && (
            <div className="agent-api-details">
              <strong>
                {current.provider} · ••••{current.hint}
              </strong>
              <span>{current.sdk}</span>
              {current.validThrough && (
                <span>Valid through {current.validThrough}</span>
              )}
            </div>
          )}
          {error ? (
            <span role="alert">{error}</span>
          ) : (
            keys.every(key => key.expired) && (
              <span role="status">All saved keys have expired.</span>
            )
          )}
          <OLButton
            leadingIcon="play_arrow"
            disabled={!current || current.expired}
            isLoading={checking}
            onClick={start}
          >
            Start Agent
          </OLButton>
          <OLButton variant="link" onClick={manageKeys}>
            Manage API keys
          </OLButton>
        </>
      )}
      <OLModal
        show={show}
        onHide={close}
        aria-label="Agent"
        size={renderDialog ? 'lg' : undefined}
        backdrop={dialogBusy ? 'static' : true}
        keyboard={!dialogBusy}
        centered
        themed
      >
        <OLModalHeader className="border-0" closeButton={!dialogBusy}>
          {renderDialog && (
            <OLModalTitle>Draft a resume for a job</OLModalTitle>
          )}
        </OLModalHeader>
        {renderDialog && dialogKey ? (
          <OLModalBody>
            {renderDialog(dialogKey, close, setDialogBusy)}
          </OLModalBody>
        ) : (
          <OLModalBody className="agent-empty-body" />
        )}
      </OLModal>
    </div>
  )
}
