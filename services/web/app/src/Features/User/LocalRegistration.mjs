import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { expressify } from '@overleaf/promise-utils'
import { parseReq, z } from '../../infrastructure/Validation.mjs'
import { sanitizeControlCharacters } from '../../infrastructure/Sanitize.mjs'
import { User } from '../../models/User.mjs'
import AuthenticationManager from '../Authentication/AuthenticationManager.mjs'
import { localAccounts, loginEmail } from '../Authentication/LocalAccounts.mjs'
import SessionManager from '../Authentication/SessionManager.mjs'
import UserRegistrationHandler from './UserRegistrationHandler.mjs'

const registrationSchema = z.object({
  body: z.strictObject({
    email: z.string(),
    password: z.string(),
  }),
})
const addUserPageSchema = z.object({
  query: z.object({ created: z.string().optional() }),
})

function error(res, status, text) {
  return res.status(status).json({ message: { type: 'error', text } })
}

// A deployment reachable by others sets OVERLEAF_SETUP_TOKEN, so that only
// someone with the setup link (/launchpad?token=...) can become the first
// administrator. The session remembers a valid token for the form submission.
function allowSetup(req) {
  const expected = process.env.OVERLEAF_SETUP_TOKEN
  if (!expected || req.session?.localSetupAllowed) return true
  const given = typeof req.query?.token === 'string' ? req.query.token : ''
  const digest = value => createHash('sha256').update(value).digest()
  if (given && timingSafeEqual(digest(given), digest(expected))) {
    req.session.localSetupAllowed = true
    return true
  }
  return false
}

async function launchpad(req, res) {
  if (await User.exists({ isAdmin: true })) {
    return res.redirect(
      SessionManager.getSessionUser(req.session) ? '/project' : '/login'
    )
  }
  if (!allowSetup(req)) {
    return res
      .status(403)
      .type('text/plain')
      .send('Open the setup link that includes the setup token.')
  }
  res.render('user/local-register', { firstAdmin: true })
}

function addUserPage(req, res) {
  const { query } = parseReq(req, addUserPageSchema)
  res.render('user/local-register', {
    firstAdmin: false,
    created: query.created === '1',
  })
}

// The launcher runs a single web process. Serialize the check and creation
// so two simultaneous setup requests cannot both become administrators.
let creatingAdmin = false
async function registerAdmin(req, res) {
  if (creatingAdmin) return error(res, 409, 'Setup is already in progress.')
  if (!allowSetup(req)) {
    return error(res, 403, 'Open the setup link that includes the setup token.')
  }
  creatingAdmin = true
  try {
    if (await User.exists({ isAdmin: true })) {
      return error(res, 403, 'An administrator already exists.')
    }
    return await register(req, res, true)
  } finally {
    creatingAdmin = false
  }
}

async function register(req, res, firstAdmin) {
  const { body } = parseReq(req, registrationSchema)
  const email = loginEmail(body.email)
  if (!email || AuthenticationManager.validateEmail(email)) {
    return error(res, 400, 'Enter a valid username or email address.')
  }
  const password = sanitizeControlCharacters(body.password)
  const invalid = AuthenticationManager.validatePassword(password, email)
  if (invalid) {
    if (['contains_email', 'too_similar'].includes(invalid.info?.code)) {
      return error(res, 400, 'Choose a password unrelated to the username.')
    }
    return error(res, 400, invalid.message)
  }
  let user
  try {
    if (localAccounts.find({ email })) {
      return error(res, 409, 'This username is already in use.')
    }
    user = await UserRegistrationHandler.promises.registerNewUser({
      email,
      password,
      analyticsId: randomUUID(),
    })
  } catch (err) {
    if (err.message === 'EmailAlreadyRegistered' || err.code === 11000) {
      return error(res, 409, 'This username is already in use.')
    }
    throw err
  }
  if (firstAdmin) {
    const result = await User.updateOne(
      { _id: user._id },
      { $set: { isAdmin: true } }
    ).exec()
    if (result.matchedCount !== 1)
      throw new Error('Administrator profile missing')
  }
  res.json({ redir: firstAdmin ? '/login' : '/admin/register?created=1' })
}

export default {
  launchpad: expressify(launchpad),
  registerAdmin: expressify(registerAdmin),
  addUserPage,
  addUser: expressify((req, res) => register(req, res, false)),
}
