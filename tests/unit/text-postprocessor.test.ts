import { describe, expect, it } from 'vitest'
import type { DictionaryEntry } from '../../src/shared/types/dictionary'
import type { SnippetEntry } from '../../src/shared/types/snippet'
import {
  postProcessTranscript,
  SCRATCH_THAT_WINDOW_MS,
  type PostProcessInput
} from '../../src/main/utils/text-postprocessor'

const makeSettings = (
  overrides: Partial<PostProcessInput['settings']> = {}
): PostProcessInput['settings'] => ({
  voiceScratchThat: true,
  stripFillerWords: true,
  smartPunctuation: true,
  ...overrides
})

const makeDictionaryEntry = (
  id: string,
  term: string,
  replacement: string | null = null
): DictionaryEntry => ({
  id,
  term,
  replacement,
  category: 'product',
  created_at: 1_700_000_000_000
})

const makeSnippet = (id: string, triggerPhrase: string, expansion: string): SnippetEntry => ({
  id,
  trigger_phrase: triggerPhrase,
  expansion,
  use_count: 0,
  created_at: 1_700_000_000_000,
  updated_at: 1_700_000_000_000
})

const baseInput = (overrides: Partial<PostProcessInput> = {}): PostProcessInput => ({
  rawText: '',
  settings: makeSettings(),
  codeSpeakActive: false,
  dictionary: [],
  snippets: [],
  lastInjection: null,
  currentPid: 4242,
  nowMs: 100_000,
  ...overrides
})

describe('postProcessTranscript', () => {
  it('step 1: preserves paragraph newlines while collapsing horizontal spaces and tabs', () => {
    const result = postProcessTranscript(
      baseInput({
        rawText: '  First   paragraph\twith   tabs.  \n\n  Second   paragraph\n  third   line.  '
      })
    )

    expect(result).toEqual({
      action: 'inject',
      text: 'First paragraph with tabs.\n\nSecond paragraph\nthird line.',
      rollbackCount: 0,
      matchedSnippetId: null,
      codeSpeakUsed: false,
      fillersRemoved: 0
    })
  })

  it('step 2: triggers rollback for "Scratch that" within 15s (alone and with replacement text)', () => {
    const lastInjection = {
      text: 'Send it at 3pm',
      chars: 14,
      pid: 4242,
      injectedAt: 90_000
    }

    const rollbackOnly = postProcessTranscript(
      baseInput({
        rawText: 'Scratch that.',
        lastInjection,
        currentPid: 4242,
        nowMs: 90_000 + SCRATCH_THAT_WINDOW_MS
      })
    )

    expect(rollbackOnly).toEqual({
      action: 'rollback',
      text: '',
      rollbackCount: 14,
      matchedSnippetId: null,
      codeSpeakUsed: false,
      fillersRemoved: 0
    })

    const rollbackWithReplacement = postProcessTranscript(
      baseInput({
        rawText: 'Scratch that, send it at 4pm',
        lastInjection,
        currentPid: 4242,
        nowMs: 95_000
      })
    )

    expect(rollbackWithReplacement).toEqual({
      action: 'rollback',
      text: 'send it at 4pm',
      rollbackCount: 14,
      matchedSnippetId: null,
      codeSpeakUsed: false,
      fillersRemoved: 0
    })

    const undoVariant = postProcessTranscript(
      baseInput({
        rawText: 'Never mind, um, let us use tinyasr.',
        lastInjection: { ...lastInjection, pid: null },
        currentPid: 9999,
        nowMs: 95_000,
        dictionary: [makeDictionaryEntry('d1', 'TinyASR', null)]
      })
    )

    expect(undoVariant).toEqual({
      action: 'rollback',
      text: 'let us use TinyASR.',
      rollbackCount: 14,
      matchedSnippetId: null,
      codeSpeakUsed: false,
      fillersRemoved: 1
    })
  })

  it('step 2: ignores "Scratch that" after 15s, when pid changed, or when voiceScratchThat is false', () => {
    const lastInjection = {
      text: 'Send it at 3pm',
      chars: 14,
      pid: 4242,
      injectedAt: 80_000
    }

    const expired = postProcessTranscript(
      baseInput({
        rawText: 'Scratch that',
        lastInjection,
        currentPid: 4242,
        nowMs: 80_000 + SCRATCH_THAT_WINDOW_MS + 1
      })
    )
    expect(expired.action).toBe('inject')
    expect(expired.rollbackCount).toBe(0)
    expect(expired.text).toBe('Scratch that')

    const differentPid = postProcessTranscript(
      baseInput({
        rawText: 'Undo that',
        lastInjection,
        currentPid: 7777,
        nowMs: 85_000
      })
    )
    expect(differentPid.action).toBe('inject')
    expect(differentPid.rollbackCount).toBe(0)
    expect(differentPid.text).toBe('Undo that')

    const disabled = postProcessTranscript(
      baseInput({
        rawText: 'Delete that',
        settings: makeSettings({ voiceScratchThat: false }),
        lastInjection,
        currentPid: 4242,
        nowMs: 85_000
      })
    )
    expect(disabled.action).toBe('inject')
    expect(disabled.rollbackCount).toBe(0)
    expect(disabled.text).toBe('Delete that')
  })

  it('step 3: strips filler words while preserving sentence capitalization and avoiding orphan punctuation', () => {
    const basic = postProcessTranscript(
      baseInput({
        rawText: 'Um, hello uh world'
      })
    )
    expect(basic.text).toBe('Hello world')
    expect(basic.fillersRemoved).toBe(2)

    const clauseFillers = postProcessTranscript(
      baseInput({
        rawText: 'Like, we should, you know, ship it. Um, right now, hmm.'
      })
    )
    expect(clauseFillers.text).toBe('We should, ship it. Right now.')
    expect(clauseFillers.fillersRemoved).toBe(4)

    const preservesNormalWords = postProcessTranscript(
      baseInput({
        rawText: 'I like this umbrella and you know the answer.'
      })
    )
    expect(preservesNormalWords.text).toBe('I like this umbrella and you know the answer.')
    expect(preservesNormalWords.fillersRemoved).toBe(0)

    const disabled = postProcessTranscript(
      baseInput({
        rawText: 'Um, hello uh world',
        settings: makeSettings({ stripFillerWords: false })
      })
    )
    expect(disabled.text).toBe('Um, hello uh world')
    expect(disabled.fillersRemoved).toBe(0)
  })

  it('step 4: expands snippets on exact match (ignoring outer punctuation) and "insert <trigger>" prefix', () => {
    const snippets = [
      makeSnippet('snip-email', 'my email', 'aditya@pitchflow.dev'),
      makeSnippet('snip-cal', 'calendar link', 'https://cal.com/aditya')
    ]

    const exact = postProcessTranscript(
      baseInput({
        rawText: 'My email.',
        snippets
      })
    )
    expect(exact.action).toBe('inject')
    expect(exact.text).toBe('aditya@pitchflow.dev')
    expect(exact.matchedSnippetId).toBe('snip-email')

    const insertExact = postProcessTranscript(
      baseInput({
        rawText: 'Insert calendar link!',
        snippets
      })
    )
    expect(insertExact.action).toBe('inject')
    expect(insertExact.text).toBe('https://cal.com/aditya')
    expect(insertExact.matchedSnippetId).toBe('snip-cal')

    const insertPrefixWithTrailing = postProcessTranscript(
      baseInput({
        rawText: 'insert my email for the invite',
        snippets
      })
    )
    expect(insertPrefixWithTrailing.text).toBe('aditya@pitchflow.dev for the invite')
    expect(insertPrefixWithTrailing.matchedSnippetId).toBe('snip-email')

    const partialProseNoMatch = postProcessTranscript(
      baseInput({
        rawText: 'Please check my email later.',
        snippets
      })
    )
    expect(partialProseNoMatch.text).toBe('Please check my email later.')
    expect(partialProseNoMatch.matchedSnippetId).toBeNull()
  })

  it('step 5: applies personal dictionary casing overrides, explicit replacements, special chars, and longest-first order', () => {
    const dictionary = [
      makeDictionaryEntry('d1', 'TinyASR', null),
      makeDictionaryEntry('d2', 'PitchFlow', ''),
      makeDictionaryEntry('d3', 'shadcn', 'shadcn/ui'),
      makeDictionaryEntry('d4', 'pitch flow', 'PitchFlow'),
      makeDictionaryEntry('d5', 'pitch', 'pitch-term'),
      makeDictionaryEntry('d6', 'C++', null),
      makeDictionaryEntry('d7', '.ts', '.ts')
    ]

    const result = postProcessTranscript(
      baseInput({
        rawText:
          'We built pitch flow with tinyasr, shadcn, c++, and rename to .ts while keeping shadcn/ui intact.'
      ,
        dictionary
      })
    )

    expect(result.text).toBe(
      'We built PitchFlow with TinyASR, shadcn/ui, C++, and rename to .ts while keeping shadcn/ui intact.'
    )
  })

  it('step 6: integrates Code Speak only when codeSpeakActive is true', () => {
    const active = postProcessTranscript(
      baseInput({
        rawText: 'Edit package dot json and rename camel get user profile.',
        codeSpeakActive: true
      })
    )
    expect(active.text).toBe('Edit package.json and rename getUserProfile.')
    expect(active.codeSpeakUsed).toBe(true)

    const inactive = postProcessTranscript(
      baseInput({
        rawText: 'Edit package dot json and rename camel get user profile.',
        codeSpeakActive: false
      })
    )
    expect(inactive.text).toBe('Edit package dot json and rename camel get user profile.')
    expect(inactive.codeSpeakUsed).toBe(false)
  })

  it('step 7: polishes punctuation spacing when smartPunctuation is true and leaves punctuation as-is when false', () => {
    const smart = postProcessTranscript(
      baseInput({
        rawText: 'Hello , world ! Check .env and done .'
      })
    )
    expect(smart.text).toBe('Hello, world! Check .env and done.')

    const minimal = postProcessTranscript(
      baseInput({
        rawText: 'Hello ,  world !',
        settings: makeSettings({ smartPunctuation: false })
      })
    )
    expect(minimal.text).toBe('Hello , world !')
  })

  it('returns action: "noop" for empty, whitespace-only, or filler-only inputs', () => {
    const empty = postProcessTranscript(baseInput({ rawText: '' }))
    expect(empty).toEqual({
      action: 'noop',
      text: '',
      rollbackCount: 0,
      matchedSnippetId: null,
      codeSpeakUsed: false,
      fillersRemoved: 0
    })

    const whitespaceOnly = postProcessTranscript(baseInput({ rawText: '   \t \n\n  ' }))
    expect(whitespaceOnly.action).toBe('noop')
    expect(whitespaceOnly.text).toBe('')

    const fillersOnly = postProcessTranscript(baseInput({ rawText: 'Um, uh.' }))
    expect(fillersOnly.action).toBe('noop')
    expect(fillersOnly.text).toBe('')
    expect(fillersOnly.fillersRemoved).toBe(2)
  })
})
