import { expressify } from '@overleaf/promise-utils'
import { parseReq, z, zz } from '../../infrastructure/Validation.mjs'
import AuthorizationMiddleware from '../Authorization/AuthorizationMiddleware.mjs'
import ProjectLocator from '../Project/ProjectLocator.mjs'
import DocumentUpdaterHandler from '../DocumentUpdater/DocumentUpdaterHandler.mjs'
import Errors from '../Errors/Errors.js'
import { AgentError, requestEmbeddings } from './AgentProvider.mjs'
import { compare, cosine, latexToText, similarityLabel } from './MatchReport.mjs'

const model = z.string().trim().min(1).max(150).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/)
const schema = z.object({
  params: z.object({ Project_id: zz.objectId() }),
  body: z.strictObject({
    docId: zz.objectId(),
    job: z.strictObject({
      title: z.string().trim().max(180).optional(),
      description: z.string().trim().min(1).max(40000),
    }),
    // Without a key and model, only the overlap report is produced.
    embedding: z.strictObject({ keyId: z.uuid(), model }).optional(),
  }),
})

// Keep each input within the limits of common embedding models.
const embeddingChars = 24000

async function report(accounts, user, projectId, body, signal) {
  const { element } = await ProjectLocator.promises.findElement({
    project_id: projectId, element_id: body.docId, type: 'docs',
  })
  const { lines } = await DocumentUpdaterHandler.promises.getDocument(projectId, body.docId, -1)
  const source = lines.join('\n')
  const resume = /\.tex$/i.test(element.name) ? latexToText(source) : source.trim()
  if (resume.split(/\s+/).length < 20) {
    throw new AgentError('This document has too little text to compare. Choose your resume.')
  }
  const job = body.job.description
  const result = { docName: element.name, jobTitle: body.job.title || '', ...compare(job, resume) }

  if (body.embedding) {
    const credential = accounts.apiKeys.open(user, body.embedding.keyId)
    if (credential.status !== 'ready') {
      throw new AgentError('This key is missing, expired or unavailable. Check your API settings.', 409)
    }
    const truncated = job.length > embeddingChars || resume.length > embeddingChars
    const [a, b] = await requestEmbeddings(
      credential, body.embedding.model,
      [job.slice(0, embeddingChars), resume.slice(0, embeddingChars)], signal
    )
    const score = cosine(a, b)
    result.similarity = {
      score, label: similarityLabel(score), model: body.embedding.model,
      dimensions: a.length, truncated,
    }
    accounts.models?.add(user, body.embedding.keyId, 'embedding', body.embedding.model)
  }
  return result
}

export function registerMatchRoute(router, requireLogin, accounts) {
  const canRead = AuthorizationMiddleware.ensureUserCanReadProject
  const inFlight = new Set()
  router.post('/project/:Project_id/agent/match', requireLogin, canRead,
    expressify(async (req, res) => {
      const { params, body } = parseReq(req, schema)
      const user = String(req.user._id)
      if (inFlight.has(user)) return res.status(409).json({ error: 'Another report is already running.' })
      inFlight.add(user)
      const controller = new AbortController()
      res.once('close', () => controller.abort())
      try {
        const result = await report(accounts, user, params.Project_id, body, controller.signal)
        if (!controller.signal.aborted) res.set('Cache-Control', 'no-store').json(result)
      } catch (err) {
        if (controller.signal.aborted) return
        if (err instanceof AgentError) return res.status(err.status).json({ error: err.message })
        if (err instanceof Errors.NotFoundError) return res.status(404).json({ error: 'The selected document no longer exists.' })
        throw err
      } finally {
        inFlight.delete(user)
      }
    })
  )
}
