import { useEffect, useMemo, useState } from 'react'
import { useRailContext } from '@/features/ide-react/context/rail-context'
import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'
import { useProjectContext } from '@/shared/context/project-context'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { postJSON } from '@/infrastructure/fetch-json'
import MaterialIcon from '@/shared/components/material-icon'
import OLButton from '@/shared/components/ol/ol-button'
import {
  OLModal,
  OLModalBody,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import {
  MatchReportForm,
  MatchReportView,
  MatchRequest,
  MatchResult,
} from './match-report'
import ReviseForm, { RevisedDoc } from './revise-form'
import { saveDraftJob } from './job-store'
import { errorMessage } from './use-agent-contexts'
import { useApiKeys } from './use-api-keys'
import { useOpenAndCompile } from './use-open-and-compile'

type Stage = 'form' | 'report' | 'improve' | 'improved'

export default function MatchPanel() {
  const { selectedTab, isOpen } = useRailContext()
  const active = selectedTab === 'match' && isOpen
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState<Stage>('form')
  const [result, setResult] = useState<MatchResult>()
  const [previous, setPrevious] = useState<MatchResult>()
  const [request, setRequest] = useState<MatchRequest>()

  // Opening the tab opens the report dialog.
  useEffect(() => {
    if (active) setShow(true)
  }, [active])

  if (!active) return null

  return (
    <div className="agent-panel">
      <RailPanelHeader title="Match report" />
      <div className="agent-controls">
        <p className="mb-0">
          Compare a resume with a job description: embedding similarity and the
          tech terms and keywords they share. Then let the AI improve it.
        </p>
        <OLButton
          leadingIcon="add"
          onClick={() => {
            setStage('form')
            setShow(true)
          }}
        >
          New match report
        </OLButton>
        {result && (
          <div className="match-panel-summary">
            <strong className="text-break">{result.docName}</strong>
            <span>
              Similarity{' '}
              {result.similarity ? result.similarity.score.toFixed(3) : '-'}
            </span>
            <span>Tech overlap {result.tech.coverage ?? 0}%</span>
            <span>Keyword overlap {result.keywords.coverage ?? 0}%</span>
            <OLButton
              variant="link"
              className="p-0 text-start"
              onClick={() => {
                setStage('report')
                setShow(true)
              }}
            >
              View last report
            </OLButton>
          </div>
        )}
      </div>
      <OLModal
        show={show}
        onHide={() => setShow(false)}
        aria-labelledby="match-dialog-title"
        size="lg"
        backdrop={busy ? 'static' : true}
        keyboard={!busy}
        centered
        themed
      >
        <OLModalHeader closeButton={!busy}>
          <OLModalTitle id="match-dialog-title">
            {stage === 'improve' || stage === 'improved'
              ? 'Improve resume with AI'
              : 'Match report'}
          </OLModalTitle>
        </OLModalHeader>
        <OLModalBody>
          <EditorMatchReport
            stage={stage}
            setStage={setStage}
            result={result}
            previous={previous}
            request={request}
            onBusyChange={setBusy}
            onResult={(next, sent, before) => {
              setPrevious(before)
              setResult(next)
              setRequest(sent)
              setStage('report')
            }}
          />
        </OLModalBody>
      </OLModal>
    </div>
  )
}

function EditorMatchReport({
  stage,
  setStage,
  result,
  previous,
  request,
  onResult,
  onBusyChange,
}: {
  stage: Stage
  setStage: (stage: Stage) => void
  result?: MatchResult
  previous?: MatchResult
  request?: MatchRequest
  onResult: (
    result: MatchResult,
    request: MatchRequest,
    previous?: MatchResult
  ) => void
  onBusyChange: (busy: boolean) => void
}) {
  const { projectId } = useProjectContext()
  const { docs } = useFileTreeData()
  const { currentDocumentId } = useEditorOpenDocContext()
  const { keys, failed } = useApiKeys()
  const { show, status } = useOpenAndCompile()
  const [revised, setRevised] = useState<RevisedDoc>()
  const [comparing, setComparing] = useState(false)
  const [error, setError] = useState('')

  const resumeDocs = useMemo(
    () =>
      (docs ?? [])
        .filter(({ doc }) => /\.(tex|txt|md)$/i.test(doc.name))
        .map(({ doc, path }) => ({ id: doc.id as string, path }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    [docs]
  )

  if (!keys && !failed) return <span role="status">Loading…</span>

  // Re-run the same report on the revised resume and show what changed.
  async function compareRevised() {
    if (!request || !revised) return
    setComparing(true)
    setError('')
    onBusyChange(true)
    const sent = { ...request, docId: revised._id }
    try {
      const next = await postJSON<MatchResult>(
        '/project/' + projectId + '/agent/match',
        { body: sent }
      )
      onResult(next, sent, result)
    } catch (err) {
      setError(errorMessage(err, 'Could not compare the new version.'))
    } finally {
      setComparing(false)
      onBusyChange(false)
    }
  }

  return (
    <>
      {/* Stay mounted while a report is shown, so edits survive "Edit inputs". */}
      <div hidden={stage !== 'form' && Boolean(result)}>
        <MatchReportForm
          projectId={projectId}
          docs={resumeDocs}
          defaultDocId={currentDocumentId ?? undefined}
          keys={keys ?? []}
          onResult={(next, sent) => onResult(next, sent)}
          onBusyChange={onBusyChange}
        />
      </div>

      {stage === 'report' && result && (
        <MatchReportView
          result={result}
          previous={previous}
          onBack={() => setStage('form')}
          onImprove={
            request && /\.tex$/i.test(result.docName)
              ? () => {
                  setRevised(undefined)
                  setStage('improve')
                }
              : undefined
          }
        />
      )}

      {stage === 'improve' && result && request && (
        <>
          <p className="mb-3">
            The AI revises <strong>{result.docName}</strong> for{' '}
            <strong>{result.jobTitle || 'the job'}</strong> using this report.
            Tell it which missing skills you really have: it adds nothing you
            don’t confirm.
          </p>
          <ReviseForm
            projectId={projectId}
            docId={request.docId}
            docName={result.docName}
            keys={keys ?? []}
            job={{
              title: request.job.title ?? '',
              description: request.job.description,
            }}
            missingTerms={[
              {
                title: 'Tech terms',
                terms: result.tech.missing.map(item => item.term),
              },
              {
                title: 'Keywords',
                terms: result.keywords.missing.map(item => item.term),
              },
            ]}
            defaultOutput="new"
            requestLabel="Anything else to change? (optional)"
            requestRequired={false}
            submitLabel="Improve resume"
            onBusyChange={onBusyChange}
            onCancel={() => setStage('report')}
            onDone={doc => {
              saveDraftJob(projectId, doc._id, {
                title: request.job.title ?? '',
                description: request.job.description,
              })
              setRevised(doc)
              setStage('improved')
              show(doc._id)
            }}
          />
        </>
      )}

      {stage === 'improved' && revised && (
        <div className="d-flex flex-column gap-3">
          <p role="status" className="mb-0 agent-followup-status">
            <MaterialIcon type="check_circle" />
            <span>
              {revised.replaced ? 'Updated' : 'Created'}{' '}
              <strong>{revised.name}</strong>
              {status === 'done'
                ? ' and started compiling it.'
                : status === 'timeout'
                  ? '. Open it from the file tree to see it.'
                  : '. Opening…'}
            </span>
          </p>
          {error && (
            <p role="alert" className="text-danger mb-0">
              {error}
            </p>
          )}
          <div className="d-flex flex-wrap justify-content-between gap-2">
            <OLButton variant="secondary" onClick={() => setStage('improve')}>
              Try again with other choices
            </OLButton>
            <OLButton
              leadingIcon="analytics"
              isLoading={comparing}
              onClick={compareRevised}
            >
              Compare new version
            </OLButton>
          </div>
        </div>
      )}
    </>
  )
}
