import { FormEvent, useEffect, useRef, useState } from 'react'
import { postJSON } from '@/infrastructure/fetch-json'
import MaterialIcon from '@/shared/components/material-icon'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import ModelPicker, { defaultModel } from './model-picker'
import { jobForDoc, lastJob, saveLastJob } from './job-store'
import { errorMessage } from './use-agent-contexts'
import type { ApiKeySummary } from './use-api-keys'

export type TermCount = {
  term: string
  category?: string
  job: number
  resume: number
}

export type MatchResult = {
  docName: string
  jobTitle: string
  tech: {
    coverage: number | null
    weightedCoverage: number | null
    matched: TermCount[]
    missing: TermCount[]
    extra: TermCount[]
  }
  keywords: {
    coverage: number | null
    matched: TermCount[]
    missing: TermCount[]
  }
  words: { job: number; resume: number }
  similarity?: {
    score: number
    label: string
    model: string
    dimensions: number
    truncated: boolean
  }
}

export type ResumeDoc = { id: string; path: string }

export type MatchRequest = {
  docId: string
  job: { title?: string; description: string }
  embedding?: { keyId: string; model: string }
}

const none = ''

// Keys that can create embeddings come first; Anthropic has none.
function canEmbed(key: ApiKeySummary) {
  return (
    !key.expired &&
    Boolean(key.destination) &&
    key.destination?.embeddingModel !== null
  )
}

type FormProps = {
  projectId: string
  docs: ResumeDoc[]
  defaultDocId?: string
  keys: ApiKeySummary[]
  onResult: (result: MatchResult, request: MatchRequest) => void
  onBusyChange?: (busy: boolean) => void
}

export function MatchReportForm({
  projectId,
  docs,
  defaultDocId,
  keys,
  onResult,
  onBusyChange,
}: FormProps) {
  const [docId, setDocId] = useState(
    defaultDocId && docs.some(doc => doc.id === defaultDocId)
      ? defaultDocId
      : (docs[0]?.id ?? '')
  )
  const [jobSource, setJobSource] = useState<'draft' | 'last' | null>(null)
  const [jobTitle, setJobTitle] = useState('')
  const [jobText, setJobText] = useState('')
  const [keyId, setKeyId] = useState(() => keys.find(canEmbed)?.id ?? none)
  const apiKey = keys.find(key => key.id === keyId)
  const [model, setModel] = useState(() => defaultModel(apiKey, 'embedding'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController>()

  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange])

  // Use the job this resume was drafted for, else the last job used here.
  useEffect(() => {
    const drafted = docId ? jobForDoc(projectId, docId) : undefined
    const job = drafted ?? lastJob(projectId)
    setJobSource(drafted ? 'draft' : job ? 'last' : null)
    setJobTitle(job?.title ?? '')
    setJobText(job?.description ?? '')
  }, [projectId, docId])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (!docId) return setError('Choose your resume document.')
    if (!jobText.trim()) return setError('Paste the job description.')
    if (apiKey && !model.trim()) return setError('Enter an embedding model ID.')
    setError('')
    setBusy(true)
    controller.current = new AbortController()
    const job = { title: jobTitle.trim(), description: jobText.trim() }
    try {
      const request: MatchRequest = {
        docId,
        job: job.title ? job : { description: job.description },
        embedding: apiKey
          ? { keyId: apiKey.id, model: model.trim() }
          : undefined,
      }
      const result = await postJSON<MatchResult>(
        '/project/' + projectId + '/agent/match',
        { signal: controller.current.signal, body: request }
      )
      saveLastJob(projectId, job)
      onResult(result, request)
    } catch (err) {
      if (controller.current?.signal.aborted) return
      setError(
        errorMessage(err, 'Could not create the report. Please try again.')
      )
    } finally {
      if (!controller.current?.signal.aborted) setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <fieldset disabled={busy} className="d-flex flex-column gap-3">
        <div>
          <OLFormLabel htmlFor="match-doc">Resume</OLFormLabel>
          {docs.length ? (
            <OLFormSelect
              id="match-doc"
              value={docId}
              onChange={event => setDocId(event.target.value)}
            >
              {docs.map(doc => (
                <option key={doc.id} value={doc.id}>
                  {doc.path}
                </option>
              ))}
            </OLFormSelect>
          ) : (
            <p className="mb-0 small">This project has no .tex documents.</p>
          )}
        </div>

        <div>
          <div className="d-flex align-items-baseline justify-content-between gap-2">
            <OLFormLabel htmlFor="match-job-text">Job description</OLFormLabel>
            {jobSource && (
              <span className="small match-job-source">
                <MaterialIcon type="history" />
                {jobSource === 'draft'
                  ? 'From when this resume was drafted'
                  : 'From your last draft or report'}
              </span>
            )}
          </div>
          <OLFormControl
            id="match-job-title"
            aria-label="Job title"
            className="mb-2"
            value={jobTitle}
            maxLength={180}
            placeholder="Job title (optional)"
            onChange={event => setJobTitle(event.target.value)}
          />
          <OLFormControl
            id="match-job-text"
            as="textarea"
            rows={7}
            value={jobText}
            maxLength={40000}
            placeholder="Paste the job description"
            onChange={event => setJobText(event.target.value)}
          />
        </div>

        <div className="row g-2">
          <div className="col-sm-6">
            <OLFormLabel htmlFor="match-key">Embeddings API</OLFormLabel>
            <OLFormSelect
              id="match-key"
              value={keyId}
              onChange={event => setKeyId(event.target.value)}
            >
              <option value={none}>None: overlap report only</option>
              {keys.map(key => (
                <option key={key.id} value={key.id} disabled={!canEmbed(key)}>
                  {key.provider} · ••••{key.hint}
                  {key.expired
                    ? ' (expired)'
                    : !canEmbed(key)
                      ? ' (no embeddings)'
                      : ''}
                </option>
              ))}
            </OLFormSelect>
          </div>
          {apiKey && (
            <div className="col-sm-6">
              <ModelPicker
                id="match-model"
                label="Embedding model"
                apiKey={apiKey}
                kind="embedding"
                value={model}
                onChange={setModel}
              />
            </div>
          )}
        </div>
        <p className="small mb-0 match-hint">
          {apiKey
            ? 'The job description and the resume text are sent to this provider to create embeddings.'
            : 'Choose an API key to add an embedding similarity score. The overlap report is calculated on this computer.'}
        </p>
      </fieldset>

      {error && (
        <p role="alert" className="text-danger mt-3 mb-0">
          {error}
        </p>
      )}
      <div className="d-flex justify-content-end mt-3">
        <OLButton
          type="submit"
          leadingIcon="analytics"
          isLoading={busy}
          disabled={!docs.length}
        >
          Compare
        </OLButton>
      </div>
    </form>
  )
}

function Tile({
  title,
  value,
  detail,
  meter,
  change,
}: {
  title: string
  value: string
  detail: string
  meter?: number
  change?: string
}) {
  return (
    <div className="match-tile">
      <div className="match-tile-title">{title}</div>
      <div className="match-tile-value">
        {value}
        {change && <span className="match-tile-change">{change}</span>}
      </div>
      {meter !== undefined && (
        <div
          className="match-meter"
          role="meter"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(meter)}
        >
          <span style={{ width: Math.max(0, Math.min(100, meter)) + '%' }} />
        </div>
      )}
      <div className="match-tile-detail">{detail}</div>
    </div>
  )
}

function Chip({
  item,
  status,
}: {
  item: TermCount
  status: 'matched' | 'missing' | 'extra'
}) {
  const counts =
    status === 'matched'
      ? `job ×${item.job}, resume ×${item.resume}`
      : status === 'missing'
        ? `job ×${item.job}`
        : `resume ×${item.resume}`
  return (
    <li className={'match-chip match-chip-' + status} title={counts}>
      <MaterialIcon
        type={
          status === 'matched'
            ? 'check'
            : status === 'missing'
              ? 'close'
              : 'add'
        }
      />
      {item.term}
      <span className="match-chip-count">
        {status === 'extra' ? item.resume : item.job}
      </span>
    </li>
  )
}

function Chips({
  items,
  status,
  label,
}: {
  items: TermCount[]
  status: 'matched' | 'missing' | 'extra'
  label: string
}) {
  if (!items.length) return <span className="small match-hint">None</span>
  return (
    <ul className="match-chips" aria-label={label}>
      {items.map(item => (
        <Chip key={item.term} item={item} status={status} />
      ))}
    </ul>
  )
}

export function reportText(result: MatchResult) {
  const list = (items: TermCount[]) =>
    items.map(item => item.term).join(', ') || 'none'
  return [
    `Match report: ${result.docName} vs ${result.jobTitle || 'job description'}`,
    result.similarity
      ? `Embedding similarity: ${result.similarity.score.toFixed(3)} (${result.similarity.label}, ${result.similarity.model})`
      : 'Embedding similarity: not calculated',
    `Tech-term overlap: ${result.tech.coverage ?? 0}% (${result.tech.matched.length} of ${result.tech.matched.length + result.tech.missing.length}); weighted by mentions ${result.tech.weightedCoverage ?? 0}%`,
    `Keyword overlap: ${result.keywords.coverage ?? 0}%`,
    `Tech terms in both: ${list(result.tech.matched)}`,
    `Tech terms missing from resume: ${list(result.tech.missing)}`,
    `Tech terms only in resume: ${list(result.tech.extra)}`,
    `Job keywords missing from resume: ${list(result.keywords.missing)}`,
  ].join('\n')
}

function changeText(
  now: number | null | undefined,
  before: number | null | undefined,
  digits = 0,
  unit = ''
) {
  if (now == null || before == null) return undefined
  const delta = now - before
  const shown = delta.toFixed(digits)
  if (Number(shown) === 0) return 'no change'
  return (delta > 0 ? '+' : '') + shown + unit + ' vs before'
}

export function MatchReportView({
  result,
  previous,
  onBack,
  onImprove,
}: {
  result: MatchResult
  // The report before an AI revision, to show what changed.
  previous?: MatchResult
  onBack: () => void
  onImprove?: () => void
}) {
  const { tech, keywords, similarity } = result
  const jobTerms = tech.matched.length + tech.missing.length
  const [copied, setCopied] = useState(false)
  const categories = [
    ...new Set(
      [...tech.matched, ...tech.missing].map(item => item.category ?? 'Other')
    ),
  ]

  return (
    <div className="match-report">
      <p className="mb-3">
        <strong>{result.docName}</strong> compared with{' '}
        <strong>{result.jobTitle || 'the job description'}</strong>
        <span className="small match-hint">
          {' '}
          · {result.words.resume} words vs {result.words.job} words
        </span>
      </p>

      <div className="match-tiles">
        <Tile
          title="Embedding similarity"
          value={similarity ? similarity.score.toFixed(3) : '-'}
          meter={similarity ? similarity.score * 100 : undefined}
          change={changeText(similarity?.score, previous?.similarity?.score, 3)}
          detail={
            similarity
              ? `${similarity.label} · ${similarity.model}, ${similarity.dimensions} dimensions`
              : 'Not calculated. Choose an embeddings API to add it.'
          }
        />
        <Tile
          title="Tech-term overlap"
          value={tech.coverage === null ? '-' : tech.coverage + '%'}
          meter={tech.coverage ?? undefined}
          change={changeText(tech.coverage, previous?.tech.coverage, 0, ' pts')}
          detail={
            jobTerms
              ? `${tech.matched.length} of ${jobTerms} job tech terms · ${tech.weightedCoverage}% by mentions`
              : 'No tech terms found in the job description.'
          }
        />
        <Tile
          title="Keyword overlap"
          value={keywords.coverage === null ? '-' : keywords.coverage + '%'}
          meter={keywords.coverage ?? undefined}
          change={changeText(
            keywords.coverage,
            previous?.keywords.coverage,
            0,
            ' pts'
          )}
          detail={`${keywords.matched.length} of ${
            keywords.matched.length + keywords.missing.length
          } frequent job words`}
        />
      </div>
      {similarity && (
        <p className="small match-hint mt-2 mb-0">
          Cosine similarity ranges differ between embedding models. Compare
          scores from the same model.
          {similarity.truncated &&
            ' Long text was shortened to fit the embedding model.'}
        </p>
      )}

      <h3 className="h6 mt-4">Tech terms by category</h3>
      {categories.length ? (
        <table className="table table-sm match-table">
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">In both</th>
              <th scope="col">Missing from resume</th>
            </tr>
          </thead>
          <tbody>
            {categories.map(category => {
              const of = (items: TermCount[]) =>
                items.filter(item => (item.category ?? 'Other') === category)
              return (
                <tr key={category}>
                  <th scope="row">{category}</th>
                  <td>
                    <Chips
                      items={of(tech.matched)}
                      status="matched"
                      label={category + ' in both'}
                    />
                  </td>
                  <td>
                    <Chips
                      items={of(tech.missing)}
                      status="missing"
                      label={category + ' missing'}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : (
        <p className="small match-hint">
          The job description names no tech terms that this report recognizes.
        </p>
      )}

      <h3 className="h6 mt-3">Tech terms only in your resume</h3>
      <Chips items={tech.extra} status="extra" label="Only in resume" />

      <h3 className="h6 mt-4">Frequent job keywords</h3>
      <div className="match-keyword-columns">
        <div>
          <div className="small match-hint mb-1">In your resume</div>
          <Chips
            items={keywords.matched}
            status="matched"
            label="Keywords in both"
          />
        </div>
        <div>
          <div className="small match-hint mb-1">Missing from your resume</div>
          <Chips
            items={keywords.missing}
            status="missing"
            label="Keywords missing"
          />
        </div>
      </div>
      <p className="small match-hint mt-2 mb-0">
        Numbers on terms count mentions in the job description, or in the resume
        for terms only in your resume.
      </p>

      <div className="d-flex flex-wrap justify-content-between gap-2 mt-4">
        <OLButton variant="secondary" leadingIcon="arrow_back" onClick={onBack}>
          Edit inputs
        </OLButton>
        {onImprove && (
          <OLButton leadingIcon="auto_fix_high" onClick={onImprove}>
            Improve with AI
          </OLButton>
        )}
        <OLButton
          variant="secondary"
          leadingIcon={copied ? 'check' : 'content_copy'}
          onClick={() => {
            navigator.clipboard
              ?.writeText(reportText(result))
              .then(() => setCopied(true))
              .catch(() => {})
          }}
        >
          {copied ? 'Copied' : 'Copy report'}
        </OLButton>
      </div>
    </div>
  )
}
