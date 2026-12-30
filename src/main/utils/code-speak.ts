export interface CodeSpeakResult {
  text: string
  transformed: boolean
}

type CasingMode = 'camel' | 'pascal' | 'snake' | 'kebab' | 'constant'

const OPEN_MARK = '\uE000'
const CLOSE_MARK = '\uE001'
const MAX_IDENTIFIER_WORDS = 6

const CODE_EXTENSIONS = [
  'tsx',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'html',
  'swift',
  'yaml',
  'toml',
  'wasm',
  'css',
  'sql',
  'env',
  'txt',
  'svg',
  'png',
  'yml',
  'ts',
  'js',
  'md',
  'py',
  'rs',
  'go',
  'sh',
  'db'
] as const

const FILE_EXTENSION_REGEX = new RegExp(
  `(?<![A-Za-z0-9_.])([A-Za-z0-9_-]+)[ \\t]+dot[ \\t]+(${CODE_EXTENSIONS.join('|')})\\b`,
  'gi'
)

interface SpokenSymbolRule {
  pattern: RegExp
  replacement: string
  isDelimiter: boolean
}

const SPOKEN_SYMBOL_RULES: readonly SpokenSymbolRule[] = [
  {
    pattern: /(?<![A-Za-z0-9_.-])fat[ \t]+arrow\b/gi,
    replacement: '=>',
    isDelimiter: false
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])thin[ \t]+arrow\b/gi,
    replacement: '->',
    isDelimiter: false
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])open[ \t]+paren\b/gi,
    replacement: `${OPEN_MARK}(`,
    isDelimiter: true
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])close[ \t]+paren\b/gi,
    replacement: `)${CLOSE_MARK}`,
    isDelimiter: true
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])open[ \t]+brace\b/gi,
    replacement: `${OPEN_MARK}{`,
    isDelimiter: true
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])close[ \t]+brace\b/gi,
    replacement: `}${CLOSE_MARK}`,
    isDelimiter: true
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])open[ \t]+bracket\b/gi,
    replacement: `${OPEN_MARK}[`,
    isDelimiter: true
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])close[ \t]+bracket\b/gi,
    replacement: `]${CLOSE_MARK}`,
    isDelimiter: true
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])triple[ \t]+equals\b/gi,
    replacement: '===',
    isDelimiter: false
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])double[ \t]+equals\b/gi,
    replacement: '==',
    isDelimiter: false
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])not[ \t]+equals\b/gi,
    replacement: '!==',
    isDelimiter: false
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])nullish[ \t]+coalescing\b/gi,
    replacement: '??',
    isDelimiter: false
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])logical[ \t]+and\b/gi,
    replacement: '&&',
    isDelimiter: false
  },
  {
    pattern: /(?<![A-Za-z0-9_.-])logical[ \t]+or\b/gi,
    replacement: '||',
    isDelimiter: false
  }
]

const IDENTIFIER_STOPWORDS: ReadonlySet<string> = new Set([
  // Clause conjunctions and sentence connectors
  'and',
  'but',
  'because',
  'however',
  'therefore',
  'although',
  'whereas',
  'while',
  'unless',
  'until',
  'since',
  'then',
  'also',
  'actually',
  'basically',
  'please',
  // Determiners, demonstratives, relative pronouns
  'the',
  'this',
  'that',
  'these',
  'those',
  'which',
  'who',
  'whom',
  'whose',
  // Auxiliaries / modals
  'are',
  'was',
  'were',
  'been',
  'being',
  'have',
  'had',
  'will',
  'would',
  'should',
  'could',
  'might',
  'must',
  'shall',
  // Pronouns & adverbs
  'here',
  'there',
  'where',
  'when',
  'i',
  'we',
  'you',
  'they',
  'he',
  'she',
  'it',
  'my',
  'our',
  'your',
  'their',
  // Other Code Speak triggers
  'camel',
  'pascal',
  'snake',
  'kebab',
  'constant',
  'dash',
  'dot'
])

const FLAG_STOPWORDS: ReadonlySet<string> = new Set([
  'and',
  'or',
  'but',
  'to',
  'in',
  'on',
  'at',
  'for',
  'from',
  'with',
  'by',
  'of',
  'as',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'the',
  'a',
  'an',
  'this',
  'that',
  'these',
  'those',
  'it',
  'then',
  'so',
  'if',
  'when',
  'while',
  'where',
  'which',
  'who',
  'into',
  'onto',
  'over',
  'under',
  'about',
  'after',
  'before',
  'until',
  'unless',
  'because',
  'since',
  'here',
  'there',
  'now',
  'please',
  'dash',
  'dot',
  'camel',
  'pascal',
  'snake',
  'kebab',
  'constant'
])

const FLAG_MULTIWORD_PREFIXES: ReadonlySet<string> = new Set([
  'no',
  'save',
  'dry',
  'file',
  'out',
  'output',
  'input',
  'max',
  'min',
  'skip',
  'allow',
  'disable',
  'enable',
  'ignore',
  'include',
  'exclude',
  'only',
  'auto',
  'type',
  'line',
  'log',
  'run',
  'build',
  'check',
  'source',
  'target',
  'config',
  'env',
  'test',
  'set',
  'get',
  'add',
  'show',
  'list',
  'print',
  'use',
  'keep',
  'prefer',
  'fail',
  'bail',
  'exit',
  'frozen',
  'exact',
  'peer',
  'dev',
  'prod',
  'strict',
  'pretty',
  'color',
  'format',
  'watch',
  'cache',
  'base',
  'root',
  'working',
  'entry',
  'module',
  'project',
  'package',
  'lock'
])

const FLAG_MULTIWORD_SUFFIXES: ReadonlySet<string> = new Set([
  'emit',
  'dev',
  'only',
  'all',
  'mode',
  'dir',
  'path',
  'file',
  'files',
  'format',
  'type',
  'types',
  'map',
  'maps',
  'url',
  'port',
  'host',
  'name',
  'id',
  'key',
  'token',
  'level',
  'size',
  'count',
  'limit',
  'depth',
  'timeout',
  'delay',
  'rate',
  'width',
  'height',
  'check',
  'checks',
  'run',
  'test',
  'tests',
  'build',
  'watch',
  'cache',
  'clean',
  'strict',
  'verbose',
  'quiet',
  'silent',
  'color',
  'colors',
  'json',
  'yaml',
  'yml',
  'html',
  'csv',
  'raw',
  'stdout',
  'stderr',
  'stdin',
  'lockfile',
  'lock',
  'tree',
  'graph',
  'stat',
  'stats',
  'status',
  'diff',
  'patch',
  'summary',
  'report',
  'output',
  'input',
  'config',
  'env',
  'vars',
  'args',
  'flags',
  'options',
  'line',
  'lines',
  'wrap',
  'indent',
  'tabs',
  'spaces',
  'quotes',
  'semi',
  'trailing',
  'leading',
  'recursive',
  'interactive',
  'overwrite',
  'verify',
  'sign',
  'hash',
  'source',
  'target',
  'dest',
  'default',
  'defaults',
  'compact',
  'minimal',
  'local',
  'global',
  'peer',
  'optional',
  'exact',
  'prod',
  'production',
  'development',
  'debug',
  'release',
  'warnings',
  'errors',
  'sync',
  'async',
  'parallel',
  'threads',
  'workers',
  'jobs',
  'headless'
])

const SHORT_FLAG_REGEX = /(?<![A-Za-z0-9_.-])dash[ \t]+([A-Za-z])(?=$|[^A-Za-z0-9_-])/gi
const CASING_TRIGGER_REGEX = /(?<![A-Za-z0-9_.-])(camel|pascal|snake|kebab|constant)\b/gi
const NEXT_WORD_REGEX = /^([ \t]+)([A-Za-z0-9]+)(?![A-Za-z0-9'_-])/

const capitalizeWord = (word: string): string => {
  const lower = word.toLowerCase()
  return lower.length > 0 ? lower[0].toUpperCase() + lower.slice(1) : lower
}

const formatIdentifier = (mode: CasingMode, words: readonly string[]): string => {
  switch (mode) {
    case 'camel':
      return words[0].toLowerCase() + words.slice(1).map(capitalizeWord).join('')
    case 'pascal':
      return words.map(capitalizeWord).join('')
    case 'snake':
      return words.map((word) => word.toLowerCase()).join('_')
    case 'kebab':
      return words.map((word) => word.toLowerCase()).join('-')
    case 'constant':
      return words.map((word) => word.toUpperCase()).join('_')
  }
}

const applySpokenSymbols = (text: string): { text: string; insertedDelimiters: boolean } => {
  let result = text
  let insertedDelimiters = false

  for (const rule of SPOKEN_SYMBOL_RULES) {
    const next = result.replace(rule.pattern, rule.replacement)
    if (next !== result) {
      result = next
      if (rule.isDelimiter) {
        insertedDelimiters = true
      }
    }
  }

  return { text: result, insertedDelimiters }
}

const applyFileExtensions = (text: string): string => {
  return text.replace(FILE_EXTENSION_REGEX, (_match, stem: string, ext: string) => {
    return `${stem}.${ext.toLowerCase()}`
  })
}

const LONG_FLAG_TRIGGER_REGEX = /(?<![A-Za-z0-9_.-])dash[ \t]+dash[ \t]+([A-Za-z0-9]+)/gi
const LONG_FLAG_SECOND_WORD_REGEX = /^([ \t]+)([A-Za-z0-9]+)(?![A-Za-z0-9'_-])/

const applyCliFlags = (text: string): string => {
  const regex = new RegExp(LONG_FLAG_TRIGGER_REGEX.source, LONG_FLAG_TRIGGER_REGEX.flags)
  let withLongFlags = ''
  let cursor = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(text)) !== null) {
    const start = match.index
    const end = start + match[0].length
    if (start < cursor) {
      continue
    }

    const w1 = match[1].toLowerCase()
    if (w1 === 'dash' || w1 === 'dot') {
      continue
    }

    let consumedEnd = end
    let flagText = `--${w1}`

    const secondMatch = LONG_FLAG_SECOND_WORD_REGEX.exec(text.slice(end))
    if (secondMatch) {
      const w2 = secondMatch[2].toLowerCase()
      const shouldJoinSecond =
        !FLAG_STOPWORDS.has(w2) &&
        (FLAG_MULTIWORD_PREFIXES.has(w1) || FLAG_MULTIWORD_SUFFIXES.has(w2))
      if (shouldJoinSecond) {
        flagText = `--${w1}-${w2}`
        consumedEnd = end + secondMatch[0].length
      }
    }

    withLongFlags += text.slice(cursor, start) + flagText
    cursor = consumedEnd
    regex.lastIndex = consumedEnd
  }

  withLongFlags += text.slice(cursor)

  return withLongFlags.replace(SHORT_FLAG_REGEX, (_match, letter: string) => {
    return `-${letter.toLowerCase()}`
  })
}

const applyIdentifierCasing = (text: string): string => {
  const regex = new RegExp(CASING_TRIGGER_REGEX.source, CASING_TRIGGER_REGEX.flags)
  let output = ''
  let cursor = 0
  let match: RegExpExecArray | null

  while ((match = regex.exec(text)) !== null) {
    const triggerStart = match.index
    const triggerEnd = triggerStart + match[0].length

    if (triggerStart < cursor) {
      continue
    }

    const mode = match[1].toLowerCase() as CasingMode
    let scanPos = triggerEnd
    const words: string[] = []

    while (words.length < MAX_IDENTIFIER_WORDS) {
      const slice = text.slice(scanPos)
      const wordMatch = NEXT_WORD_REGEX.exec(slice)
      if (!wordMatch) {
        break
      }

      const candidate = wordMatch[2]
      if (IDENTIFIER_STOPWORDS.has(candidate.toLowerCase())) {
        break
      }

      words.push(candidate)
      scanPos += wordMatch[0].length
    }

    if (words.length === 0) {
      continue
    }

    output += text.slice(cursor, triggerStart) + formatIdentifier(mode, words)
    cursor = scanPos
    regex.lastIndex = scanPos
  }

  output += text.slice(cursor)
  return output
}

const cleanupInsertedDelimiters = (text: string): string => {
  return text
    .replace(new RegExp(`(${OPEN_MARK}[(\\[{])[ \\t]+`, 'g'), '$1')
    .replace(new RegExp(`[ \\t]+([)\\]}]${CLOSE_MARK})`, 'g'), '$1')
    .replace(new RegExp(`${OPEN_MARK}|${CLOSE_MARK}`, 'g'), '')
}

export function applyCodeSpeak(text: string): CodeSpeakResult {
  if (text.length === 0) {
    return { text, transformed: false }
  }

  const symbolPass = applySpokenSymbols(text)
  let current = applyFileExtensions(symbolPass.text)
  current = applyCliFlags(current)
  current = applyIdentifierCasing(current)

  if (symbolPass.insertedDelimiters) {
    current = cleanupInsertedDelimiters(current)
  }

  return {
    text: current,
    transformed: current !== text
  }
}
