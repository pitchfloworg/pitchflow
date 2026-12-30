import type { DictionaryEntry } from '../../shared/types/dictionary'
import type { AppSettings } from '../../shared/types/settings'
import type { SnippetEntry } from '../../shared/types/snippet'
import { applyCodeSpeak } from './code-speak'

export const SCRATCH_THAT_WINDOW_MS = 15_000

export interface LastInjectionContext {
  text: string
  chars: number
  pid: number | null
  injectedAt: number
}

export interface PostProcessInput {
  rawText: string
  settings: Pick<AppSettings, 'voiceScratchThat' | 'stripFillerWords' | 'smartPunctuation'>
  codeSpeakActive: boolean
  dictionary: readonly DictionaryEntry[]
  snippets: readonly SnippetEntry[]
  lastInjection?: LastInjectionContext | null
  currentPid?: number | null
  nowMs?: number
}

export interface PostProcessOutput {
  action: 'inject' | 'rollback' | 'noop'
  text: string
  rollbackCount: number
  matchedSnippetId: string | null
  codeSpeakUsed: boolean
  fillersRemoved: number
}

const SCRATCH_THAT_REGEX = /^(?:scratch that|undo that|delete that|never mind)\b[,.!?\s]*([\s\S]*)$/i

const LEADING_FILLER_REGEX = /^(?:(?:um+|uh+|er+|ah+|hmm+)\b[,.]?|you know,|like,)[ \t]*/i
const POST_SENTENCE_FILLER_REGEX =
  /([.!?][ \t]+)((?:(?:um+|uh+|er+|ah+|hmm+)\b[,.]?|you know,))[ \t]*([a-z]?)/gi
const PRE_TERMINAL_FILLER_REGEX =
  /,[ \t]*(?:(?:um+|uh+|er+|ah+|hmm+)\b|you know,)(?=[ \t]*(?:[.!?]|$))/gi
const MID_YOU_KNOW_REGEX = /\byou know,[ \t]*/gi
const MID_HESITATION_REGEX = /\b(?:um+|uh+|er+|ah+|hmm+)\b,?/gi

const OUTER_PUNCTUATION_REGEX = /^[\s.,!?;:"'()[\]{}]+|[\s.,!?;:"'()[\]{}]+$/g

const escapeRegExp = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const normalizeWhitespace = (text: string): string => {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/^\n+|\n+$/g, '')
}

const isScratchThatEligible = (
  input: PostProcessInput,
  nowMs: number
): input is PostProcessInput & { lastInjection: LastInjectionContext } => {
  if (!input.settings.voiceScratchThat) {
    return false
  }
  const last = input.lastInjection
  if (!last || last.chars <= 0) {
    return false
  }
  const elapsed = nowMs - last.injectedAt
  if (elapsed < 0 || elapsed > SCRATCH_THAT_WINDOW_MS) {
    return false
  }
  const currentPid = input.currentPid ?? null
  if (last.pid !== null && currentPid !== null && last.pid !== currentPid) {
    return false
  }
  return true
}

const stripFillersFromLine = (line: string): { line: string; removed: number } => {
  let current = line
  let removed = 0
  let shouldCapitalizeStart = false

  // 1. Strip leading fillers and remember sentence-start capitalization
  let leadingMatch = LEADING_FILLER_REGEX.exec(current)
  while (leadingMatch) {
    if (/^[A-Z]/.test(leadingMatch[0])) {
      shouldCapitalizeStart = true
    }
    removed += 1
    current = current.slice(leadingMatch[0].length)
    leadingMatch = LEADING_FILLER_REGEX.exec(current)
  }

  if (shouldCapitalizeStart && /^[a-z]/.test(current)) {
    current = current[0].toUpperCase() + current.slice(1)
  }

  // 2. Strip fillers immediately following sentence-ending punctuation
  let changedPostSentence = true
  while (changedPostSentence) {
    changedPostSentence = false
    current = current.replace(
      POST_SENTENCE_FILLER_REGEX,
      (_match, punct: string, filler: string, nextChar: string) => {
        removed += 1
        changedPostSentence = true
        const capitalizedNext =
          nextChar && (/^[A-Z]/.test(filler) || /[.!?]/.test(punct))
            ? nextChar.toUpperCase()
            : nextChar
        return `${punct}${capitalizedNext}`
      }
    )
  }

  // 3. Strip comma-preceded fillers right before terminal punctuation or end-of-line
  current = current.replace(PRE_TERMINAL_FILLER_REGEX, () => {
    removed += 1
    return ''
  })

  // 4. Strip mid-sentence "you know,"
  current = current.replace(MID_YOU_KNOW_REGEX, () => {
    removed += 1
    return ''
  })

  // 5. Strip mid-sentence isolated hesitations
  current = current.replace(MID_HESITATION_REGEX, () => {
    removed += 1
    return ''
  })

  // 6. Clean up double spaces and orphan commas left behind by removal
  if (removed > 0) {
    current = current
      .replace(/[ \t]+/g, ' ')
      .replace(/,[ \t]*,/g, ',')
      .replace(/^[, \t]+/, '')
      .replace(/[ \t]+([,?!;:])/g, '$1')
      .replace(/[ \t]+\.(?=[ \t]|$)/g, '.')
      .trim()
  }

  return { line: current, removed }
}

const stripFillerWords = (text: string): { text: string; fillersRemoved: number } => {
  if (text.length === 0) {
    return { text, fillersRemoved: 0 }
  }

  let fillersRemoved = 0
  const lines = text.split('\n').map((line) => {
    if (line.length === 0) {
      return line
    }
    const result = stripFillersFromLine(line)
    fillersRemoved += result.removed
    return result.line
  })

  return {
    text: lines.join('\n').replace(/^\n+|\n+$/g, ''),
    fillersRemoved
  }
}

const normalizeTriggerPhrase = (value: string): string => {
  return value.replace(OUTER_PUNCTUATION_REGEX, '').replace(/[ \t]+/g, ' ').trim().toLowerCase()
}

const applySnippets = (
  text: string,
  snippets: readonly SnippetEntry[]
): { text: string; matchedSnippetId: string | null } => {
  if (text.length === 0 || snippets.length === 0) {
    return { text, matchedSnippetId: null }
  }

  const normalizedEntries = snippets
    .map((entry) => ({
      entry,
      trigger: normalizeTriggerPhrase(entry.trigger_phrase)
    }))
    .filter((item) => item.trigger.length > 0)
    .sort((a, b) => b.trigger.length - a.trigger.length)

  if (normalizedEntries.length === 0) {
    return { text, matchedSnippetId: null }
  }

  // Exact utterance match (case-insensitive, ignoring outer punctuation)
  const normalizedUtterance = normalizeTriggerPhrase(text)
  for (const { entry, trigger } of normalizedEntries) {
    if (normalizedUtterance === trigger) {
      return { text: entry.expansion, matchedSnippetId: entry.id }
    }
  }

  // Explicit prefix "insert <trigger>" (exact or with trailing text)
  const insertExactMatch = /^insert\s+(.+)$/i.exec(normalizedUtterance)
  if (insertExactMatch) {
    const candidateTrigger = insertExactMatch[1].trim()
    for (const { entry, trigger } of normalizedEntries) {
      if (candidateTrigger === trigger) {
        return { text: entry.expansion, matchedSnippetId: entry.id }
      }
    }
  }

  for (const { entry, trigger } of normalizedEntries) {
    const triggerWordsPattern = trigger.split(' ').map(escapeRegExp).join('[ \\t]+')
    const prefixRegex = new RegExp(
      `^insert[ \\t]+${triggerWordsPattern}(?=$|[\\s.,!?;:)])`,
      'i'
    )
    if (prefixRegex.test(text)) {
      const replaced = text.replace(prefixRegex, () => entry.expansion)
      return { text: replaced, matchedSnippetId: entry.id }
    }
  }

  return { text, matchedSnippetId: null }
}

const applyDictionary = (text: string, dictionary: readonly DictionaryEntry[]): string => {
  if (text.length === 0 || dictionary.length === 0) {
    return text
  }

  const sorted = [...dictionary]
    .map((entry) => {
      const term = entry.term.trim()
      const replacement =
        entry.replacement !== null && entry.replacement.trim().length > 0
          ? entry.replacement
          : term
      return { term, replacement }
    })
    .filter((item) => item.term.length > 0)
    .sort((a, b) => b.term.length - a.term.length)

  if (sorted.length === 0) {
    return text
  }

  const replacementMap = new Map<string, string>()
  const escapedPatterns: string[] = []

  for (const item of sorted) {
    const key = item.term.toLowerCase()
    if (replacementMap.has(key)) {
      continue
    }
    replacementMap.set(key, item.replacement)
    escapedPatterns.push(escapeRegExp(item.term))
  }

  const combinedRegex = new RegExp(
    `(?<![A-Za-z0-9_])(?:${escapedPatterns.join('|')})(?![A-Za-z0-9_])`,
    'gi'
  )

  return text.replace(combinedRegex, (match: string, offset: number, fullText: string) => {
    const target = replacementMap.get(match.toLowerCase())
    if (target === undefined) {
      return match
    }
    // Guard against double-expanding when text already contains the expanded form (e.g. shadcn/ui)
    if (
      target.length > match.length &&
      target.toLowerCase().startsWith(match.toLowerCase()) &&
      fullText.slice(offset, offset + target.length).toLowerCase() === target.toLowerCase()
    ) {
      return match
    }
    return target
  })
}

const polishFinalText = (text: string, smartPunctuation: boolean): string => {
  if (text.length === 0) {
    return ''
  }

  const lines = text.split('\n').map((rawLine) => {
    let line = rawLine.replace(/[ \t]+/g, ' ').trim()
    if (smartPunctuation && line.length > 0) {
      line = line
        .replace(/(?<=\S)[ \t]+([,?!;:])(?=[ \t]|$|["')\]}])/g, '$1')
        .replace(/(?<=\S)[ \t]+\.(?=[ \t]|$|["')\]}])/g, '.')
    }
    return line
  })

  return lines.join('\n').replace(/^\n+|\n+$/g, '')
}

export function postProcessTranscript(input: PostProcessInput): PostProcessOutput {
  const nowMs = input.nowMs ?? Date.now()

  // Step 1: Normalize whitespace while preserving \n and \n\n
  let text = normalizeWhitespace(input.rawText)

  // Step 2: Voice "Scratch That" rollback check
  let isRollback = false
  let rollbackCount = 0
  if (text.length > 0 && isScratchThatEligible(input, nowMs)) {
    const scratchMatch = SCRATCH_THAT_REGEX.exec(text)
    if (scratchMatch) {
      isRollback = true
      rollbackCount = input.lastInjection.chars
      text = normalizeWhitespace(scratchMatch[1] ?? '')
    }
  }

  // Step 3: Filler word stripping
  let fillersRemoved = 0
  if (input.settings.stripFillerWords && text.length > 0) {
    const fillerResult = stripFillerWords(text)
    text = fillerResult.text
    fillersRemoved = fillerResult.fillersRemoved
  }

  // Step 4: Snippet trigger expansion
  let matchedSnippetId: string | null = null
  if (text.length > 0 && input.snippets.length > 0) {
    const snippetResult = applySnippets(text, input.snippets)
    text = snippetResult.text
    matchedSnippetId = snippetResult.matchedSnippetId
  }

  // Step 5: Personal dictionary exact replacement
  if (text.length > 0 && input.dictionary.length > 0) {
    text = applyDictionary(text, input.dictionary)
  }

  // Step 6: Code Speak transforms
  let codeSpeakUsed = false
  if (input.codeSpeakActive && text.length > 0) {
    const codeSpeakResult = applyCodeSpeak(text)
    text = codeSpeakResult.text
    codeSpeakUsed = codeSpeakResult.transformed
  }

  // Step 7: Final punctuation & whitespace polish
  text = polishFinalText(text, input.settings.smartPunctuation)

  if (isRollback) {
    return {
      action: 'rollback',
      text,
      rollbackCount,
      matchedSnippetId,
      codeSpeakUsed,
      fillersRemoved
    }
  }

  if (text.length === 0) {
    return {
      action: 'noop',
      text: '',
      rollbackCount: 0,
      matchedSnippetId: null,
      codeSpeakUsed: false,
      fillersRemoved
    }
  }

  return {
    action: 'inject',
    text,
    rollbackCount: 0,
    matchedSnippetId,
    codeSpeakUsed,
    fillersRemoved
  }
}
