// Compares a resume with a job description: tech-term overlap, other keyword
// overlap and, when embeddings are supplied, cosine similarity. Pure functions.

// [category, canonical name, ...aliases]. Aliases are matched case-insensitively
// as whole words unless they start with "=", which means exact case.
const techTerms = [
  ['Languages', 'Python', 'python'],
  ['Languages', 'Go', 'golang', '=Go'],
  ['Languages', 'Java', 'java'],
  ['Languages', 'JavaScript', 'javascript', 'js', 'es6'],
  ['Languages', 'TypeScript', 'typescript', 'ts'],
  ['Languages', 'C++', 'c++', 'cpp'],
  ['Languages', 'C#', 'c#', 'csharp'],
  ['Languages', 'Rust', '=Rust'],
  ['Languages', 'Scala', 'scala'],
  ['Languages', 'Kotlin', 'kotlin'],
  ['Languages', 'Swift', '=Swift', 'swiftui'],
  ['Languages', 'Ruby', 'ruby'],
  ['Languages', 'PHP', 'php'],
  ['Languages', 'R', '=R'],
  ['Languages', 'SQL', 'sql', 't-sql', 'tsql', 'pl/sql'],
  ['Languages', 'Bash', 'bash', 'shell scripting', 'shell'],
  ['Languages', 'HTML', 'html', 'html5'],
  ['Languages', 'CSS', 'css', 'css3', 'scss', 'sass'],

  ['Frameworks', 'React', 'react', 'reactjs', 'react.js'],
  ['Frameworks', 'Next.js', 'next.js', 'nextjs'],
  ['Frameworks', 'Angular', 'angular', 'angularjs'],
  ['Frameworks', 'Vue', 'vue', 'vue.js', 'vuejs'],
  ['Frameworks', 'Node.js', 'node.js', 'nodejs', 'node'],
  ['Frameworks', 'Express', 'express.js', 'expressjs'],
  ['Frameworks', 'FastAPI', 'fastapi'],
  ['Frameworks', 'Django', 'django'],
  ['Frameworks', 'Flask', 'flask'],
  ['Frameworks', 'Spring', 'spring boot', 'spring framework'],
  ['Frameworks', '.NET', '.net', 'dotnet', 'asp.net'],
  ['Frameworks', 'Streamlit', 'streamlit'],
  ['Frameworks', 'Electron', 'electron', 'electronjs'],
  ['Frameworks', 'Android', 'android'],
  ['Frameworks', 'iOS', 'ios'],
  ['Frameworks', 'GraphQL', 'graphql'],
  ['Frameworks', 'REST APIs', 'restful', 'rest api', 'rest apis', '=REST'],
  ['Frameworks', 'gRPC', 'grpc'],
  ['Frameworks', 'Pydantic', 'pydantic'],

  ['AI & ML', 'Machine learning', 'machine learning', 'ml'],
  ['AI & ML', 'Deep learning', 'deep learning'],
  ['AI & ML', 'LLMs', 'llm', 'llms', 'large language model', 'large language models'],
  ['AI & ML', 'Generative AI', 'generative ai', 'genai', 'gen ai'],
  ['AI & ML', 'RAG', 'rag', 'retrieval-augmented generation', 'retrieval augmented generation'],
  ['AI & ML', 'AI agents', 'ai agents', 'ai agent', 'agentic', 'agentic ai', 'agents'],
  ['AI & ML', 'Multi-agent systems', 'multi-agent', 'multi agent'],
  ['AI & ML', 'Prompt engineering', 'prompt engineering', 'prompting'],
  ['AI & ML', 'Tool calling', 'tool calling', 'function calling'],
  ['AI & ML', 'Embeddings', 'embeddings', 'embedding'],
  ['AI & ML', 'Vector databases', 'vector database', 'vector databases', 'vector db', 'vector store'],
  ['AI & ML', 'Semantic search', 'semantic search'],
  ['AI & ML', 'NLP', 'nlp', 'natural language processing'],
  ['AI & ML', 'Computer vision', 'computer vision'],
  ['AI & ML', 'LLM evaluation', 'llm-as-a-judge', 'llm as a judge', 'ragas', 'evals', 'evaluation pipelines'],
  ['AI & ML', 'Fine-tuning', 'fine-tuning', 'fine tuning', 'finetuning', 'lora'],
  ['AI & ML', 'MLOps', 'mlops'],
  ['AI & ML', 'LangChain', 'langchain'],
  ['AI & ML', 'LangGraph', 'langgraph'],
  ['AI & ML', 'LlamaIndex', 'llamaindex', 'llama index'],
  ['AI & ML', 'OpenAI', 'openai', 'gpt', 'gpt-4', 'chatgpt'],
  ['AI & ML', 'Claude', 'claude', 'anthropic'],
  ['AI & ML', 'Gemini', 'gemini'],
  ['AI & ML', 'Hugging Face', 'hugging face', 'huggingface', 'transformers'],
  ['AI & ML', 'PyTorch', 'pytorch'],
  ['AI & ML', 'TensorFlow', 'tensorflow', 'keras'],
  ['AI & ML', 'scikit-learn', 'scikit-learn', 'sklearn'],
  ['AI & ML', 'XGBoost', 'xgboost'],
  ['AI & ML', 'Pandas', 'pandas'],
  ['AI & ML', 'NumPy', 'numpy'],
  ['AI & ML', 'Azure AI Foundry', 'azure ai foundry', 'ai foundry'],
  ['AI & ML', 'Azure OpenAI', 'azure openai'],
  ['AI & ML', 'Copilot Studio', 'copilot studio'],
  ['AI & ML', 'Ollama', 'ollama'],
  ['AI & ML', 'DSPy', 'dspy'],
  ['AI & ML', 'CrewAI', 'crewai'],
  ['AI & ML', 'AutoGen', 'autogen'],
  ['AI & ML', 'MCP', 'mcp', 'model context protocol'],

  ['Data', 'Spark', 'spark', 'apache spark', 'pyspark'],
  ['Data', 'Databricks', 'databricks'],
  ['Data', 'Snowflake', 'snowflake'],
  ['Data', 'Kafka', 'kafka', 'apache kafka'],
  ['Data', 'Airflow', 'airflow', 'apache airflow'],
  ['Data', 'dbt', 'dbt'],
  ['Data', 'ETL', 'etl', 'elt', 'data pipelines', 'data pipeline'],
  ['Data', 'Data warehousing', 'data warehouse', 'data warehousing', 'star schema', 'star-schema'],
  ['Data', 'Data governance', 'data governance', 'data quality', 'metadata'],
  ['Data', 'Data modeling', 'data modeling', 'data modelling', 'data models'],
  ['Data', 'Hadoop', 'hadoop'],
  ['Data', 'Azure Data Factory', 'azure data factory', 'adf', 'data factory'],
  ['Data', 'Azure Synapse', 'synapse'],
  ['Data', 'Microsoft Purview', 'purview'],
  ['Data', 'Power BI', 'power bi', 'powerbi'],
  ['Data', 'Tableau', 'tableau'],
  ['Data', 'Looker', 'looker'],
  ['Data', 'BigQuery', 'bigquery'],
  ['Data', 'Redshift', 'redshift'],
  ['Data', 'Data analysis', 'data analysis', 'analytics', 'data analytics'],
  ['Data', 'A/B testing', 'a/b testing', 'ab testing', 'experimentation'],
  ['Data', 'Statistics', 'statistics', 'statistical'],

  ['Databases', 'PostgreSQL', 'postgresql', 'postgres'],
  ['Databases', 'MySQL', 'mysql'],
  ['Databases', 'SQL Server', 'sql server', 'mssql', 'azure sql'],
  ['Databases', 'MongoDB', 'mongodb', 'mongo'],
  ['Databases', 'Redis', 'redis'],
  ['Databases', 'Elasticsearch', 'elasticsearch', 'elastic search', 'elk'],
  ['Databases', 'Apache Solr', 'solr'],
  ['Databases', 'Cassandra', 'cassandra'],
  ['Databases', 'DynamoDB', 'dynamodb'],
  ['Databases', 'Cosmos DB', 'cosmos db', 'cosmosdb'],
  ['Databases', 'Neo4j', 'neo4j', 'graph database'],
  ['Databases', 'SQLite', 'sqlite'],
  ['Databases', 'Supabase', 'supabase'],
  ['Databases', 'Firebase', 'firebase', 'firestore'],
  ['Databases', 'Pinecone', 'pinecone'],
  ['Databases', 'pgvector', 'pgvector'],

  ['Cloud', 'AWS', 'aws', 'amazon web services'],
  ['Cloud', 'Azure', 'azure', 'microsoft azure'],
  ['Cloud', 'GCP', 'gcp', 'google cloud', 'google cloud platform'],
  ['Cloud', 'AWS Lambda', 'lambda'],
  ['Cloud', 'S3', 's3'],
  ['Cloud', 'EC2', 'ec2'],
  ['Cloud', 'Serverless', 'serverless', 'azure functions', 'cloud functions', 'cloud run'],
  ['Cloud', 'Azure Logic Apps', 'logic apps'],
  ['Cloud', 'Event Hubs', 'event hubs', 'kinesis'],
  ['Cloud', 'ADLS', 'adls', 'adls gen2', 'data lake'],
  ['Cloud', 'Dynamics 365', 'dynamics 365', 'd365', 'dynamics crm'],
  ['Cloud', 'Power Platform', 'power platform', 'power automate', 'power apps', 'power pages'],

  ['DevOps', 'Docker', 'docker', 'containers', 'containerization', 'containerized'],
  ['DevOps', 'Kubernetes', 'kubernetes', 'k8s', 'aks', 'eks', 'gke'],
  ['DevOps', 'Terraform', 'terraform', 'infrastructure as code', 'iac'],
  ['DevOps', 'CI/CD', 'ci/cd', 'cicd', 'continuous integration', 'continuous delivery', 'continuous deployment'],
  ['DevOps', 'GitHub Actions', 'github actions'],
  ['DevOps', 'Jenkins', 'jenkins'],
  ['DevOps', 'Azure DevOps', 'azure devops', 'ado'],
  ['DevOps', 'Git', 'git', 'github', 'gitlab', 'bitbucket'],
  ['DevOps', 'Linux', 'linux', 'unix'],
  ['DevOps', 'Observability', 'observability', 'monitoring', 'tracing', 'logging', 'opentelemetry', 'prometheus', 'grafana', 'datadog'],
  ['DevOps', 'Nginx', 'nginx'],

  ['Practices', 'Microservices', 'microservices', 'microservice'],
  ['Practices', 'Distributed systems', 'distributed systems', 'distributed system'],
  ['Practices', 'System design', 'system design', 'architecture', 'software architecture'],
  ['Practices', 'Event-driven', 'event-driven', 'event driven', 'pub/sub', 'message queues'],
  ['Practices', 'APIs', 'api', 'apis'],
  ['Practices', 'Agile', 'agile', 'scrum', 'kanban'],
  ['Practices', 'Testing', 'unit testing', 'test automation', 'tdd', 'testing'],
  ['Practices', 'Security', 'security', 'oauth', 'iam', 'authentication', 'authorization', 'rbac'],
  ['Practices', 'Scalability', 'scalability', 'scalable', 'high availability', 'performance optimization'],
  ['Practices', 'Full-stack', 'full-stack', 'full stack', 'fullstack'],
  ['Practices', 'Frontend', 'front-end', 'frontend'],
  ['Practices', 'Backend', 'back-end', 'backend'],
  ['Practices', 'Open source', 'open source', 'open-source'],
  ['Practices', 'Stakeholder management', 'stakeholders', 'stakeholder', 'client-facing', 'customer-facing'],
]

const escape = text => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
// A term must not be glued to letters, digits or symbols that continue a word.
const before = '(?<![\\p{L}\\p{N}+#&])(?<![\\p{L}\\p{N}]\\.)'
const after = '(?![\\p{L}\\p{N}+#&]|\\.[\\p{L}\\p{N}])'

const matchers = techTerms.map(([category, term, ...aliases]) => {
  const exact = aliases.filter(a => a.startsWith('=')).map(a => escape(a.slice(1)))
  const loose = aliases.filter(a => !a.startsWith('=')).map(escape)
  const patterns = []
  if (loose.length) patterns.push(new RegExp(before + '(?:' + loose.join('|') + ')' + after, 'giu'))
  if (exact.length) patterns.push(new RegExp(before + '(?:' + exact.join('|') + ')' + after, 'gu'))
  return { category, term, patterns }
})

// The longest match claims its text, so "GitHub Actions" is not also "Git"
// and "Azure OpenAI" is not also "Azure".
export function countTechTerms(text) {
  const found = []
  for (const { term, category, patterns } of matchers) {
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        found.push({ term, category, start: match.index, end: match.index + match[0].length })
      }
    }
  }
  found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)
  const claimed = []
  const counts = new Map()
  for (const hit of found) {
    if (claimed.some(([start, end]) => hit.start < end && start < hit.end)) continue
    claimed.push([hit.start, hit.end])
    const entry = counts.get(hit.term) ?? { term: hit.term, category: hit.category, count: 0 }
    entry.count++
    counts.set(hit.term, entry)
  }
  return counts
}

const stopwords = new Set(`a about above across after again against all also am an and any are as at be
because been before being below between both but by can could did do does doing done during each either
etc every few for from further get had has have having he her here hers him his how i if in into is it its
itself just least less like make many may me more most much must my no nor not now of off on once only or
other our ours out over own per please same shall she should so some such than that the their theirs them
then there these they this those through to too under until up upon us use used using very via was we well
were what when where which while who whom why will with within without would yet you your yours
ability able experience experienced years year strong excellent good great work working works worked team
teams role roles candidate candidates join company job position opportunity skills skill knowledge
understanding including include includes required requirements require requires preferred plus bonus
responsibilities responsible ideal looking seeking new across environment business across based within
etc e.g i.e help helps helping build building built develop developing developed design designing designed
ensure ensuring support supporting provide providing manage managing management deliver delivering
day days time per one two three four five several various multiple across related relevant level high
key core part well-being benefits salary equal employer apply application applicants status gender
including without regard race color religion sex sexual orientation identity national origin disability
veteran protected law applicable location remote hybrid office full-time part-time`.split(/\s+/))

const techWords = new Set(
  techTerms.flatMap(([, , ...aliases]) => aliases.flatMap(a => a.replace(/^=/, '').toLowerCase().split(/\s+/)))
)

function stem(word) {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y'
  if (word.length > 4 && word.endsWith('es') && /(?:ss|x|ch|sh)es$/.test(word)) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

// Frequent meaningful words that are not already counted as tech terms.
export function countKeywords(text) {
  const counts = new Map()
  for (const raw of text.toLowerCase().match(/[\p{L}][\p{L}\p{N}'-]*[\p{L}\p{N}]/gu) ?? []) {
    const word = raw.replace(/'s$/, '')
    if (word.length < 3 || stopwords.has(word) || techWords.has(word)) continue
    const key = stem(word)
    if (stopwords.has(key) || techWords.has(key)) continue
    const entry = counts.get(key) ?? { word, count: 0 }
    entry.count++
    counts.set(key, entry)
  }
  return counts
}

const dropWithArgument = /\\(?:vspace|hspace|vskip|hskip|setlength|addtolength|label|ref|cite|includegraphics|input|include|usepackage|documentclass|color|fontsize|definecolor|titleformat|titlespacing|newcommand|renewcommand|pagestyle|thispagestyle|geometry|raisebox)\*?(?:\[[^\]]*\])?(?:\{[^{}]*\})*/g

// Turns LaTeX into plain text good enough for keyword and embedding analysis.
export function latexToText(source) {
  const start = source.search(/\\begin\s*\{document\}/)
  let text = start >= 0 ? source.slice(start) : source
  text = text
    .replace(/(^|[^\\])%.*$/gm, '$1')
    .replace(/\\href\s*\{[^{}]*\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g, '$1')
    .replace(/\\url\s*\{[^{}]*\}/g, ' ')
    .replace(dropWithArgument, ' ')
    .replace(/\\(?:begin|end)\s*\{[^{}]*\}(?:\{[^{}]*\})*/g, ' ')
    .replace(/\\(?:item|resumeItem|resumeSubheading|resumeProjectHeading)\b/g, '\n')
    .replace(/\\\\|\\newline|\\par\b/g, '\n')
    .replace(/\\([&%$#_{}])/g, '$1')
    .replace(/\\[ ,;:!]/g, ' ')
    .replace(/\\textbar\{\}|\\textbar\b|\\\$\|\\\$|\$\|\$/g, ' | ')
    .replace(/\\textasciitilde\{\}/g, '~')
    .replace(/--+/g, '-')
    .replace(/\\[a-zA-Z@]+\*?(?:\[[^\]]*\])?/g, ' ')
    .replace(/[{}~$]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
  return text
}

export function cosine(a, b) {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : null)
const byJobCount = (a, b) => b.job - a.job || a.term.localeCompare(b.term)

export function compare(jobText, resumeText) {
  const jobTech = countTechTerms(jobText)
  const resumeTech = countTechTerms(resumeText)
  const matched = []
  const missing = []
  const extra = []
  for (const { term, category, count } of jobTech.values()) {
    const resume = resumeTech.get(term)?.count ?? 0
    ;(resume ? matched : missing).push({ term, category, job: count, resume })
  }
  for (const { term, category, count } of resumeTech.values()) {
    if (!jobTech.has(term)) extra.push({ term, category, job: 0, resume: count })
  }
  matched.sort(byJobCount)
  missing.sort(byJobCount)
  extra.sort((a, b) => b.resume - a.resume || a.term.localeCompare(b.term))
  const jobWeight = [...jobTech.values()].reduce((sum, t) => sum + t.count, 0)
  const matchedWeight = matched.reduce((sum, t) => sum + t.job, 0)

  // Compare the job's 40 most frequent other words with the resume.
  const jobWords = [...countKeywords(jobText).entries()]
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
    .slice(0, 40)
  const resumeWords = countKeywords(resumeText)
  const keywordMatched = []
  const keywordMissing = []
  for (const [key, { word, count }] of jobWords) {
    const resume = resumeWords.get(key)?.count ?? 0
    ;(resume ? keywordMatched : keywordMissing).push({ term: word, job: count, resume })
  }

  return {
    tech: {
      coverage: percent(matched.length, matched.length + missing.length),
      weightedCoverage: percent(matchedWeight, jobWeight),
      matched,
      missing,
      extra,
    },
    keywords: {
      coverage: percent(keywordMatched.length, jobWords.length),
      matched: keywordMatched,
      missing: keywordMissing,
    },
    words: {
      job: jobText.split(/\s+/).filter(Boolean).length,
      resume: resumeText.split(/\s+/).filter(Boolean).length,
    },
  }
}

// Rough guide only: the range of cosine scores differs between models.
export function similarityLabel(score) {
  if (score >= 0.8) return 'Very similar'
  if (score >= 0.65) return 'Similar'
  if (score >= 0.5) return 'Somewhat similar'
  return 'Low similarity'
}
