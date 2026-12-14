import { apiKeySdks } from '../../../../shared/api-key-sdks.mjs'
import { parseReq, z } from '../../infrastructure/Validation.mjs'
import AuthenticationController from '../Authentication/AuthenticationController.mjs'
import { localAccounts } from '../Authentication/LocalAccounts.mjs'
import { destination } from './AgentProvider.mjs'
import { registerResumeRoute } from './ResumeRouter.mjs'
import { registerMatchRoute } from './MatchRouter.mjs'
import { registerReviseRoute } from './ReviseRouter.mjs'
import { modelKinds } from './LocalModels.mjs'

const createSchema = z.object({
  body: z.strictObject({
    provider: z.string().trim().min(1).max(80),
    sdk: z.enum(apiKeySdks),
    apiKey: z.string().trim().min(1).max(8192).regex(/^\S+$/),
    validThrough: z.iso.date().optional(),
  }),
})

const keySchema = z.object({ params: z.object({ id: z.uuid() }) })

export function registerApiKeyRoutes(webRouter) {
  const keys = localAccounts?.apiKeys
  if (!keys) return

  const path = '/user/api-keys'
  const requireLogin = AuthenticationController.requireLogin()
  registerContextRoutes(webRouter, requireLogin, localAccounts.contexts)
  registerResumeRoute(webRouter, requireLogin, localAccounts)
  registerMatchRoute(webRouter, requireLogin, localAccounts)
  registerReviseRoute(webRouter, requireLogin, localAccounts)
  registerModelRoutes(webRouter, requireLogin, localAccounts.models, path)

  webRouter.get(path, requireLogin, (req, res) => {
    const models = localAccounts.models.byKey(req.user._id)
    const summaries = keys.list(req.user._id).map(key => ({
      ...key, destination: destination(key), models: models[key.id] ?? [],
    }))
    res.set('Cache-Control', 'no-store').json(summaries)
  })

  webRouter.post(path, requireLogin, (req, res) => {
    const { body } = parseReq(req, createSchema)
    const id = keys.add(req.user._id, body)
    res.status(201).json({ id })
  })

  webRouter.delete(path + '/:id', requireLogin, (req, res) => {
    const { params } = parseReq(req, keySchema)
    res.sendStatus(keys.remove(req.user._id, params.id) ? 204 : 404)
  })

  webRouter.post(path + '/:id/check', requireLogin, (req, res) => {
    const { params } = parseReq(req, keySchema)
    const status = keys.check(req.user._id, params.id)
    if (status === 'missing') return res.sendStatus(404)
    res.json({ status })
  })
}

const contextBody = z.strictObject({
  title:z.string().trim().min(1).max(120),
  text:z.string().trim().min(1).max(40000),
  // Optional: groups related contexts, such as the projects of one job.
  group:z.string().trim().max(120).optional(),
})
const revision = z.int().positive()
const addContext = z.object({body:contextBody})
const editContext = keySchema.extend({body:contextBody.extend({revision})})
const deleteContext = keySchema.extend({body:z.strictObject({revision})})

function registerContextRoutes(router, requireLogin, contexts) {
  const path = '/user/agent-contexts'
  router.get(path, requireLogin, (req,res)=>{
    res.set('Cache-Control','no-store').json(contexts.list(req.user._id))
  })
  router.get(path+'/:id',requireLogin,(req,res)=>{
    const {params}=parseReq(req,keySchema)
    const context=contexts.get(req.user._id,params.id)
    if (!context) return res.sendStatus(404)
    res.set('Cache-Control','no-store').json(context)
  })
  router.post(path, requireLogin, (req,res)=>{
    const {body}=parseReq(req,addContext)
    res.status(201).json({id:contexts.add(req.user._id,body)})
  })
  router.put(path+'/:id',requireLogin,(req,res)=>{
    const {params,body}=parseReq(req,editContext)
    res.sendStatus(contexts.update(req.user._id,params.id,body) ? 204 : 409)
  })
  router.delete(path+'/:id',requireLogin,(req,res)=>{
    const {params,body}=parseReq(req,deleteContext)
    res.sendStatus(contexts.remove(req.user._id,params.id,body.revision) ? 204 : 409)
  })
}

export const modelId = z.string().trim().min(1).max(150).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/)
const addModel = keySchema.extend({
  body:z.strictObject({kind:z.enum(modelKinds), model:modelId}),
})
const removeModel = z.object({params:z.object({id:z.uuid(), modelId:z.uuid()})})

function registerModelRoutes(router, requireLogin, models, path) {
  router.post(path+'/:id/models', requireLogin, (req,res)=>{
    const {params,body}=parseReq(req,addModel)
    const id = models.add(req.user._id, params.id, body.kind, body.model)
    if (!id) return res.sendStatus(404)
    res.status(201).json({id})
  })
  router.delete(path+'/:id/models/:modelId', requireLogin, (req,res)=>{
    const {params}=parseReq(req,removeModel)
    res.sendStatus(models.remove(req.user._id, params.id, params.modelId) ? 204 : 404)
  })
}
