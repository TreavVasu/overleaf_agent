import { expressify } from '@overleaf/promise-utils'
import { parseReq, z, zz } from '../../infrastructure/Validation.mjs'
import AsyncLocalStorage from '../../infrastructure/AsyncLocalStorage.mjs'
import AuthorizationMiddleware from '../Authorization/AuthorizationMiddleware.mjs'
import EditorController from '../Editor/EditorController.mjs'
import ProjectLocator from '../Project/ProjectLocator.mjs'
import DocumentUpdaterHandler from '../DocumentUpdater/DocumentUpdaterHandler.mjs'
import Errors from '../Errors/Errors.js'
import { AgentError, requestResume } from './AgentProvider.mjs'
import { templateParts, renderResume, resumeInstructions } from './ResumeDraft.mjs'

const contextRef = z.strictObject({ id: z.uuid(), revision: z.int().positive() })
const schema = z.object({
  params: z.object({Project_id:zz.objectId()}),
  body: z.strictObject({
    keyId:z.uuid(),
    model:z.string().trim().min(1).max(150).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/),
    templateId:zz.objectId(),
    title:z.string().trim().min(1).max(110),
    contexts:z.array(contextRef).max(50),
    job:z.strictObject({title:z.string().trim().min(1).max(180), description:z.string().trim().min(1).max(40000)}).optional(),
    message:z.string().trim().max(10000),
  })
})

export function newName(folder, title) {
  const base = title.replace(/\.tex$/i, '').replace(/[^\p{L}\p{N}._ -]+/gu,'-').replace(/^[. -]+|[. -]+$/g,'').trim() || 'Resume'
  const taken = new Set([...folder.docs,...folder.fileRefs,...folder.folders].map(f=>f.name.toLowerCase()))
  let name = base + '.tex'
  for (let i=2; taken.has(name.toLowerCase()); i++) name=base+'-'+i+'.tex'
  return name
}

async function draft(accounts, user, projectId, body, signal) {
  const contexts = body.contexts.map(({id,revision})=>{
    const row = accounts.contexts.get(user,id)
    if(!row || row.revision !== revision) throw new AgentError('A selected context changed. Reopen the Agent and select it again.',409)
    return row.group ? {group:row.group, title:row.title, text:row.text} : {title:row.title, text:row.text}
  })
  if (!contexts.length && !body.message) throw new AgentError('Choose a context or tell the agent about yourself.')
  const options = {project_id:projectId, element_id:body.templateId, type:'docs'}
  const {element} = await ProjectLocator.promises.findElement(options)
  if (!/\.tex$/i.test(element.name)) throw new AgentError('Choose a .tex template from this project.')
  const {lines} = await DocumentUpdaterHandler.promises.getDocument(projectId,body.templateId,-1)
  const template = lines.join('\n')
  const parts = templateParts(template)
  const data = {template, contexts, message:body.message, job:body.job}
  if (JSON.stringify(data).length > 200000) throw new AgentError('Select fewer contexts or shorten the template and job description.')
  const credential = accounts.apiKeys.open(user,body.keyId)
  if(credential.status !== 'ready') throw new AgentError('This key is missing, expired or unavailable. Check your API settings.',409)
  const response = await requestResume(credential,body.model,resumeInstructions,data,signal)
  const source = renderResume(parts, response)
  // The model worked, so offer it first next time.
  accounts.models?.add(user, body.keyId, 'chat', body.model)
  // A project or permission may have changed during the provider request.
  const {folder} = await ProjectLocator.promises.findElement(options)
  return {folderId:folder._id.toString(),name:newName(folder,body.title),lines:source.split('\n')}
}

export function registerResumeRoute(router, requireLogin, accounts) {
  const canWrite = AuthorizationMiddleware.ensureUserCanWriteProjectContent
  const inFlight = new Set()
  router.post('/project/:Project_id/agent/resume',
    AsyncLocalStorage.middleware,requireLogin,canWrite,
    expressify(async (req,res,next)=>{
      const {params,body} = parseReq(req,schema)
      const user = String(req.user._id)
      if(inFlight.has(user)) return res.status(409).json({error:'Another draft is already in progress.'})
      inFlight.add(user)
      const controller = new AbortController()
      res.once('close',()=>controller.abort())
      try {
        const result = await draft(accounts,user,params.Project_id,body,controller.signal)
        if (controller.signal.aborted) return
        res.locals.resumeDraft = result
      } catch(err) {
        if (controller.signal.aborted) return
        if(err instanceof AgentError) return res.status(err.status).json({error:err.message})
        if(err instanceof Errors.NotFoundError) return res.status(404).json({error:'The selected template no longer exists.'})
        throw err
      } finally {
        inFlight.delete(user)
      }
      next()
    }),
    canWrite,
    expressify(async (req,res)=>{
      if (res.destroyed) return
      const {folderId,name,lines} = res.locals.resumeDraft
      const {params} = parseReq(req,schema)
      try {
        const doc = await EditorController.promises.addDoc(params.Project_id,folderId,name,lines,'editor',req.user._id)
        res.status(201).json({_id:doc._id,name:doc.name})
      } catch(err) {
        if (err instanceof Errors.DuplicateNameError || err instanceof Errors.InvalidNameError) {
          return res.status(409).json({error:'Choose another file name and try again.'})
        }
        throw err
      }
    })
  )
}
