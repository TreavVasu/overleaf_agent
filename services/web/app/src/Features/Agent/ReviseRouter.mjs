import { expressify } from '@overleaf/promise-utils'
import { parseReq, z, zz } from '../../infrastructure/Validation.mjs'
import AsyncLocalStorage from '../../infrastructure/AsyncLocalStorage.mjs'
import AuthorizationMiddleware from '../Authorization/AuthorizationMiddleware.mjs'
import EditorController from '../Editor/EditorController.mjs'
import ProjectLocator from '../Project/ProjectLocator.mjs'
import DocumentUpdaterHandler from '../DocumentUpdater/DocumentUpdaterHandler.mjs'
import Errors from '../Errors/Errors.js'
import { AgentError, requestResume } from './AgentProvider.mjs'
import { renderResume, reviseInstructions, templateParts } from './ResumeDraft.mjs'
import { compare, latexToText } from './MatchReport.mjs'
import { newName } from './ResumeRouter.mjs'

const text = max => z.string().trim().max(max)
const schema = z.object({
  params: z.object({ Project_id: zz.objectId() }),
  body: z.strictObject({
    keyId: z.uuid(),
    model: z.string().trim().min(1).max(150).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/),
    docId: zz.objectId(),
    // replace: update this document. new: save the revision as a new document.
    output: z.enum(['replace', 'new']),
    title: text(110).optional(),
    request: text(10000),
    earlierRequests: z.array(text(10000).min(1)).max(10).default([]),
    job: z.strictObject({
      title: text(180).optional(),
      description: text(40000).min(1),
    }).optional(),
    confirmed: z.array(text(80).min(1)).max(60).default([]),
    details: text(10000).default(''),
    contexts: z.array(z.strictObject({ id: z.uuid(), revision: z.int().positive() })).max(50).default([]),
  }),
})

async function revise(accounts, user, projectId, body, signal) {
  if (!body.request && !body.confirmed.length) {
    throw new AgentError('Tell the agent what to change.')
  }
  if (body.confirmed.length && !body.details) {
    throw new AgentError('Describe where and how you used the skills you ticked.')
  }
  if (body.output === 'new' && !body.title) {
    throw new AgentError('Enter a title for the new document.')
  }
  const contexts = body.contexts.map(({ id, revision }) => {
    const row = accounts.contexts.get(user, id)
    if (!row || row.revision !== revision) {
      throw new AgentError('A selected context changed. Select it again.', 409)
    }
    return row.group ? { group: row.group, title: row.title, text: row.text } : { title: row.title, text: row.text }
  })
  const options = { project_id: projectId, element_id: body.docId, type: 'docs' }
  const { element } = await ProjectLocator.promises.findElement(options)
  if (!/\.tex$/i.test(element.name)) throw new AgentError('Choose a .tex resume from this project.')
  const { lines } = await DocumentUpdaterHandler.promises.getDocument(projectId, body.docId, -1)
  const source = lines.join('\n')
  const parts = templateParts(source)
  const currentResume = latexToText(source)

  const data = {
    request: body.request,
    earlierRequests: body.earlierRequests,
    currentResume,
    contexts,
    confirmedSkills: body.confirmed,
    confirmedSkillDetails: body.details,
  }
  if (body.job) {
    const { tech, keywords } = compare(body.job.description, currentResume)
    data.job = body.job
    data.matchReport = {
      techTermsInBoth: tech.matched.map(t => t.term),
      techTermsMissingFromResume: tech.missing.map(t => t.term),
      jobKeywordsMissingFromResume: keywords.missing.map(t => t.term),
    }
  }
  if (JSON.stringify(data).length > 200000) {
    throw new AgentError('The request is too large. Select fewer contexts or shorten the job description.')
  }
  const credential = accounts.apiKeys.open(user, body.keyId)
  if (credential.status !== 'ready') {
    throw new AgentError('This key is missing, expired or unavailable. Check your API settings.', 409)
  }
  const response = await requestResume(credential, body.model, reviseInstructions, data, signal)
  const revised = renderResume(parts, response).split('\n')
  accounts.models?.add(user, body.keyId, 'chat', body.model)
  // The project or permissions may have changed during the provider request.
  const { folder } = await ProjectLocator.promises.findElement(options)
  return {
    lines: revised,
    folderId: folder._id.toString(),
    name: body.output === 'new' ? newName(folder, body.title) : element.name,
  }
}

export function registerReviseRoute(router, requireLogin, accounts) {
  const canWrite = AuthorizationMiddleware.ensureUserCanWriteProjectContent
  const inFlight = new Set()
  router.post('/project/:Project_id/agent/revise',
    AsyncLocalStorage.middleware, requireLogin, canWrite,
    expressify(async (req, res, next) => {
      const { params, body } = parseReq(req, schema)
      const user = String(req.user._id)
      if (inFlight.has(user)) return res.status(409).json({ error: 'Another revision is already in progress.' })
      inFlight.add(user)
      const controller = new AbortController()
      res.once('close', () => controller.abort())
      try {
        const result = await revise(accounts, user, params.Project_id, body, controller.signal)
        if (controller.signal.aborted) return
        res.locals.revision = result
      } catch (err) {
        if (controller.signal.aborted) return
        if (err instanceof AgentError) return res.status(err.status).json({ error: err.message })
        if (err instanceof Errors.NotFoundError) return res.status(404).json({ error: 'The selected resume no longer exists.' })
        throw err
      } finally {
        inFlight.delete(user)
      }
      next()
    }),
    canWrite,
    expressify(async (req, res) => {
      if (res.destroyed) return
      const { params, body } = parseReq(req, schema)
      const { lines, folderId, name } = res.locals.revision
      try {
        if (body.output === 'replace') {
          // Project history keeps the previous version.
          await DocumentUpdaterHandler.promises.setDocument(
            params.Project_id, body.docId, req.user._id, lines, 'editor'
          )
          return res.json({ _id: body.docId, name, replaced: true })
        }
        const doc = await EditorController.promises.addDoc(
          params.Project_id, folderId, name, lines, 'editor', req.user._id
        )
        res.status(201).json({ _id: doc._id, name: doc.name, replaced: false })
      } catch (err) {
        if (err instanceof Errors.DuplicateNameError || err instanceof Errors.InvalidNameError) {
          return res.status(409).json({ error: 'Choose another file name and try again.' })
        }
        if (err instanceof Errors.NotFoundError) {
          return res.status(404).json({ error: 'The selected resume no longer exists.' })
        }
        throw err
      }
    })
  )
}
