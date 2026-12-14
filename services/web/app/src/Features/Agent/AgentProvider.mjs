export class AgentError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

// Only destinations configured on the server may receive a saved credential.
// Never turn a provider label, project string or model into a hostname.
const chatProviders = new Map([
  ['openai', 'https://api.openai.com/v1'],
  ['openrouter', 'https://openrouter.ai/api/v1'],
  ['deepseek', 'https://api.deepseek.com'],
  ['groq', 'https://api.groq.com/openai/v1'],
  ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'],
])

function customProviders() {
  const config = JSON.parse(process.env.OVERLEAF_LOCAL_AGENT_PROVIDERS || '{}')
  const providers = new Map()
  for (const [label, address] of Object.entries(config)) {
    const url = new URL(address)
    const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
      throw new Error('Invalid local agent provider URL')
    }
    providers.set(label.trim().toLowerCase(), url.href.replace(/\/$/, ''))
  }
  return providers
}
const custom = customProviders()

export function destination({provider, sdk}) {
  let name = provider.trim().toLowerCase()
  if (name === 'google gemini' || name === 'google') name = 'gemini'
  if (sdk === 'Anthropic' && ['anthropic','claude'].includes(name)) {
    return {base:'https://api.anthropic.com/v1', model:'claude-sonnet-4-6'}
  }
  if (sdk === 'Google Gemini' && name === 'gemini') {
    return {base:'https://generativelanguage.googleapis.com/v1beta', model:'gemini-2.5-flash'}
  }
  if (sdk === 'OpenAI-compatible') {
    const base = chatProviders.get(name) || custom.get(name)
    if (base) return {base, model: name === 'openai' ? 'gpt-4.1-mini' : ''}
  }
  return null
}

export function providerRequest(credential, model, system, data) {
  const target = destination(credential)
  if (!target) throw new AgentError('Choose a supported provider and SDK in API key settings.')
  const key = credential.secret.toString('utf8')
  const input = JSON.stringify(data)
  if (credential.sdk === 'Anthropic') {
    return {
      url: target.base + '/messages',
      headers: {'x-api-key':key,'anthropic-version':'2023-06-01'},
      body: {model, system, max_tokens:8192, messages:[{role:'user',content:input}]},
      extract: result => result.content?.filter(item => item.type === 'text').map(item => item.text).join(''),
    }
  }
  if (credential.sdk === 'Google Gemini') {
    if (!/^[\w.-]+$/.test(model)) throw new AgentError('Enter a Gemini model ID without a path.')
    return {
      url: target.base + '/models/' + model + ':generateContent',
      headers: {'x-goog-api-key':key},
      body: {systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:input}]}], generationConfig:{responseMimeType:'application/json'}},
      extract: result => result.candidates?.[0]?.content?.parts?.filter(part => !part.thought).map(part => part.text).join(''),
    }
  }
  return {
    url:target.base + '/chat/completions',
    headers: {Authorization:'Bearer ' + key},
    body: { model, messages:[{role:'system', content:system}, {role:'user', content:input}] },
    extract: result => result.choices?.[0]?.message?.content,
  }
}

async function readResponse(response) {
  const chunks = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > 1024 * 1024) throw new AgentError('The response was too large. Ask for a shorter resume.', 502)
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function requestResume(credential, model, system, data, signal) {
  try {
    const {url,headers,body,extract} = providerRequest(credential, model, system, data)
    const response = await fetch(url, {
      method:'POST', redirect:'error', signal:AbortSignal.any([signal, AbortSignal.timeout(120000)]),
      headers:{...headers,'Content-Type':'application/json'}, body:JSON.stringify(body),
    })
    if (!response.ok) {
      await response.body?.cancel()
      const message = {
        401:'The provider rejected the API key. Check it in Settings.',
        403:'The provider denied access. Check your key and model.',
        404:'The provider could not find this model. Check the model ID.',
        429:'The provider reached a rate or quota limit. Please try again later.',
      }[response.status]
      throw new AgentError(message || `The provider returned HTTP ${response.status}. Check your model and input size.`,502)
    }
    const content = extract(await readResponse(response))
    if (typeof content !== 'string' || !content.trim()) throw new AgentError('The provider returned no draft. Try a different model or message.', 502)
    return content
  } catch (err) {
    if (err instanceof AgentError) throw err
    // Never echo the provider's response, request body or credentials in logs.
    throw new AgentError(err.name === 'TimeoutError' ? 'The provider took too long to respond.' : 'Could not read the provider response. Check your connection and retry.',502)
  } finally {
    credential.secret.fill(0)
  }
}
