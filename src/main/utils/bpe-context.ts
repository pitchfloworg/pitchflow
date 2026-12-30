export const DEFAULT_BPE_MAX_CHARS = 1200

const TERM_SEPARATOR = ', '
const MIN_EXTRACTED_LENGTH = 3
const MAX_TOKEN_LENGTH = 64

const FILENAME_REGEX =
  /\b[A-Za-z][A-Za-z0-9._-]{0,48}\.(?:tsx?|jsx?|mjs|cjs|json|md|swift|py|rs|go|css|scss|html|ya?ml|toml|sql|sh|bash|zsh|wasm|onnx|tzf|tpar|bin|txt|env|lock|svg|png|icns|dmg|c|cc|cpp|h|hpp|java|kt|rb|php|vue|svelte|graphql|proto|prisma|tf|zig|lua|dart)\b/g

const CODE_TOKEN_REGEX = /[A-Za-z_][A-Za-z0-9_-]{2,63}/g
const PROPER_NOUN_REGEX = /\b[A-Z][a-z]{2,31}\b/g
const HEX_HASH_REGEX = /^[0-9a-fA-F]{16,}$/

const STOPWORDS: ReadonlySet<string> = new Set([
  // Common English stopwords
  'the',
  'and',
  'for',
  'are',
  'but',
  'not',
  'you',
  'all',
  'any',
  'can',
  'had',
  'her',
  'was',
  'one',
  'our',
  'out',
  'day',
  'get',
  'has',
  'him',
  'his',
  'how',
  'its',
  'may',
  'new',
  'now',
  'old',
  'see',
  'two',
  'way',
  'who',
  'did',
  'let',
  'put',
  'say',
  'she',
  'too',
  'use',
  'uses',
  'used',
  'using',
  'this',
  'that',
  'with',
  'from',
  'they',
  'have',
  'been',
  'were',
  'will',
  'would',
  'could',
  'should',
  'there',
  'their',
  'these',
  'those',
  'what',
  'when',
  'where',
  'which',
  'while',
  'about',
  'after',
  'before',
  'above',
  'below',
  'under',
  'over',
  'into',
  'onto',
  'through',
  'between',
  'during',
  'without',
  'within',
  'along',
  'across',
  'against',
  'around',
  'because',
  'since',
  'until',
  'unless',
  'although',
  'though',
  'however',
  'therefore',
  'also',
  'just',
  'only',
  'very',
  'more',
  'most',
  'much',
  'many',
  'some',
  'such',
  'each',
  'every',
  'other',
  'another',
  'both',
  'either',
  'neither',
  'than',
  'then',
  'here',
  'them',
  'your',
  'yours',
  'ours',
  'mine',
  'being',
  'having',
  'doing',
  'make',
  'made',
  'take',
  'give',
  'come',
  'know',
  'think',
  'look',
  'want',
  'need',
  'work',
  'working',
  'please',
  'thanks',
  'thank',
  'hello',
  'sorry',
  'untitled',
  // Common programming keywords
  'const',
  'var',
  'function',
  'return',
  'import',
  'export',
  'default',
  'async',
  'await',
  'interface',
  'type',
  'enum',
  'true',
  'false',
  'null',
  'undefined',
  'void',
  'string',
  'number',
  'boolean',
  'unknown',
  'never',
  'object',
  'public',
  'private',
  'protected',
  'readonly',
  'static',
  'extends',
  'implements',
  'throw',
  'catch',
  'finally',
  'switch',
  'case',
  'break',
  'continue',
  'else',
  'elif',
  'def',
  'class',
  'struct',
  'impl',
  'pub',
  'mut',
  'self',
  'super',
  'try',
  'typeof',
  'keyof',
  'instanceof',
  // Common UI / editor chrome noise
  'file',
  'edit',
  'view',
  'window',
  'help',
  'save',
  'open',
  'close',
  'tree',
  'tab',
  'tabs',
  'page',
  'home',
  'back',
  'next'
])

export interface BpeContextInput {
  windowTitle?: string | null
  nearbyText?: string | null
  dictionaryTerms?: string[]
  maxChars?: number
  maxTerms?: number
}

function isHexHash(token: string): boolean {
  return HEX_HASH_REGEX.test(token) && /\d/.test(token) && /[a-fA-F]/.test(token)
}

function isCodeIdentifierOrAcronym(token: string): boolean {
  if (token.length < MIN_EXTRACTED_LENGTH || token.length > MAX_TOKEN_LENGTH) {
    return false
  }
  if (isHexHash(token)) {
    return false
  }
  if (STOPWORDS.has(token.toLowerCase())) {
    return false
  }

  // snake_case or UPPER_SNAKE_CASE
  if (/^[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+$/.test(token)) {
    return true
  }
  // kebab-case (e.g., pitchflow-paste, bpe-context)
  if (/^[A-Za-z][A-Za-z0-9]*-[A-Za-z0-9-]+$/.test(token)) {
    return true
  }
  // camelCase (starts lowercase, contains an uppercase transition)
  if (/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(token)) {
    return true
  }
  // PascalCase / mixed acronym+Pascal (e.g., ResonancePill, TinyASR, CGEventTap, SQLite)
  if (
    /^[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*$/.test(token) ||
    /^[A-Z]{2,}[a-z]+[A-Za-z0-9]*$/.test(token)
  ) {
    return true
  }
  // Pure uppercase acronyms with >= 3 chars (e.g., WASM, SWR, BPE, IPC, ES2022)
  if (/^[A-Z][A-Z0-9]{2,}$/.test(token) && /[A-Z]{2,}/.test(token)) {
    return true
  }

  return false
}

function extractFilenamesAndCodeTerms(text: string | null | undefined): string[] {
  if (!text) return []
  const results: string[] = []

  const filenames = text.match(FILENAME_REGEX)
  if (filenames) {
    for (const file of filenames) {
      if (file.length >= MIN_EXTRACTED_LENGTH && file.length <= MAX_TOKEN_LENGTH) {
        results.push(file)
      }
    }
  }

  // Mask matched filenames so filename fragments (like ".ts" or stem duplicates)
  // don't pollute identifier extraction if already captured intact.
  const withoutFilenames = text.replace(FILENAME_REGEX, ' ')
  const tokens = withoutFilenames.match(CODE_TOKEN_REGEX)
  if (tokens) {
    for (const raw of tokens) {
      const trimmed = raw.replace(/^[_-]+|[_-]+$/g, '')
      if (isCodeIdentifierOrAcronym(trimmed)) {
        results.push(trimmed)
      }
    }
  }

  return results
}

function extractProperNouns(text: string | null | undefined): string[] {
  if (!text) return []
  const withoutFilenames = text.replace(FILENAME_REGEX, ' ')
  const matches = withoutFilenames.match(PROPER_NOUN_REGEX)
  if (!matches) return []

  const results: string[] = []
  for (const word of matches) {
    if (word.length < MIN_EXTRACTED_LENGTH || word.length > MAX_TOKEN_LENGTH) {
      continue
    }
    if (STOPWORDS.has(word.toLowerCase())) {
      continue
    }
    results.push(word)
  }
  return results
}

export function extractBpeTerms(input: BpeContextInput): string[] {
  const maxChars = input.maxChars ?? DEFAULT_BPE_MAX_CHARS
  const maxTerms = input.maxTerms ?? Number.POSITIVE_INFINITY

  if (maxChars <= 0 || maxTerms <= 0) {
    return []
  }

  const seen = new Set<string>()
  const collected: string[] = []
  let currentLength = 0

  const tryAdd = (rawTerm: string, allowShort: boolean): void => {
    if (collected.length >= maxTerms) return

    const term = rawTerm.trim()
    const minLen = allowShort ? 2 : MIN_EXTRACTED_LENGTH
    if (term.length < minLen || term.length > MAX_TOKEN_LENGTH) {
      return
    }
    if (!allowShort && STOPWORDS.has(term.toLowerCase())) {
      return
    }

    const key = term.toLowerCase()
    if (seen.has(key)) return

    const additionLength = collected.length === 0 ? term.length : TERM_SEPARATOR.length + term.length
    if (currentLength + additionLength > maxChars) {
      return
    }

    seen.add(key)
    collected.push(term)
    currentLength += additionLength
  }

  // 1. User dictionary terms (highest priority; preserves user casing)
  if (input.dictionaryTerms) {
    for (const term of input.dictionaryTerms) {
      tryAdd(term, true)
    }
  }

  // 2. Code identifiers, filenames, and acronyms (window title first, then nearby text)
  for (const term of extractFilenamesAndCodeTerms(input.windowTitle)) {
    tryAdd(term, false)
  }
  for (const term of extractFilenamesAndCodeTerms(input.nearbyText)) {
    tryAdd(term, false)
  }

  // 3. Proper nouns from window title
  for (const term of extractProperNouns(input.windowTitle)) {
    tryAdd(term, false)
  }

  // 4. Proper nouns from nearby text
  for (const term of extractProperNouns(input.nearbyText)) {
    tryAdd(term, false)
  }

  return collected
}

export function formatBpeContextString(
  terms: readonly string[],
  maxChars: number = DEFAULT_BPE_MAX_CHARS
): string {
  if (maxChars <= 0 || terms.length === 0) {
    return ''
  }

  const kept: string[] = []
  let currentLength = 0

  for (const rawTerm of terms) {
    const term = rawTerm.trim()
    if (term.length === 0) continue

    const additionLength = kept.length === 0 ? term.length : TERM_SEPARATOR.length + term.length
    if (currentLength + additionLength > maxChars) {
      break
    }

    kept.push(term)
    currentLength += additionLength
  }

  return kept.join(TERM_SEPARATOR)
}
