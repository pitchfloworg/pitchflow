import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BPE_MAX_CHARS,
  extractBpeTerms,
  formatBpeContextString
} from '../../src/main/utils/bpe-context'

describe('extractBpeTerms', () => {
  it('extracts filenames, camelCase, PascalCase, snake_case, kebab-case, and acronyms from VS Code context', () => {
    const terms = extractBpeTerms({
      windowTitle: 'bpe-context.ts — pitchflow — Visual Studio Code',
      nearbyText: `
        export function createKeyHookBridge(opts: KeyHookConfig) {
          const sample_rate = 16000
          // Uses TinyASR WASM with SWR and CGEventTap in PLAN.md and foo-bar.ts
          const pill = renderResonancePill('pitchflow-paste')
        }
      `
    })

    expect(terms).toContain('bpe-context.ts')
    expect(terms).toContain('PLAN.md')
    expect(terms).toContain('foo-bar.ts')
    expect(terms).toContain('createKeyHookBridge')
    expect(terms).toContain('KeyHookConfig')
    expect(terms).toContain('sample_rate')
    expect(terms).toContain('TinyASR')
    expect(terms).toContain('WASM')
    expect(terms).toContain('SWR')
    expect(terms).toContain('CGEventTap')
    expect(terms).toContain('renderResonancePill')
    expect(terms).toContain('pitchflow-paste')
  })

  it('prioritizes dictionary casing first, then code identifiers, then window title, then nearby text', () => {
    const terms = extractBpeTerms({
      dictionaryTerms: ['TinyASR', 'PitchFlow'],
      windowTitle: 'ResonancePill.tsx — Sequoia — Cursor',
      nearbyText:
        'Using tinyasr and pitchflow inside cursor with createPasteBridge and Kubernetes and sequoia.'
    })

    expect(terms[0]).toBe('TinyASR')
    expect(terms[1]).toBe('PitchFlow')

    // Case-insensitive deduplication preserves dictionary casing
    expect(terms.filter((t) => t.toLowerCase() === 'tinyasr')).toEqual(['TinyASR'])
    expect(terms.filter((t) => t.toLowerCase() === 'pitchflow')).toEqual(['PitchFlow'])

    // Code identifiers come before window title proper nouns, which come before nearby proper nouns
    const idxCode = terms.indexOf('createPasteBridge')
    const idxWindowTitle = terms.indexOf('Cursor')
    const idxNearbyNoun = terms.indexOf('Kubernetes')

    expect(idxCode).toBeGreaterThan(1)
    expect(idxWindowTitle).toBeGreaterThan(idxCode)
    expect(idxNearbyNoun).toBeGreaterThan(idxWindowTitle)
  })

  it('filters common English stopwords, programming keywords, hex hashes, and < 3 char noise', () => {
    const terms = extractBpeTerms({
      windowTitle: 'Untitled — The New Window',
      nearbyText: `
        The quick brown fox. Please check This and That from With When Where.
        const fn = async () => { return true }
        let x = ab + cd + ok
        const sha = "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13"
        const model = "SileroVAD"
      `
    })

    const lower = new Set(terms.map((t) => t.toLowerCase()))
    expect(lower.has('the')).toBe(false)
    expect(lower.has('this')).toBe(false)
    expect(lower.has('that')).toBe(false)
    expect(lower.has('please')).toBe(false)
    expect(lower.has('const')).toBe(false)
    expect(lower.has('return')).toBe(false)
    expect(lower.has('untitled')).toBe(false)
    expect(lower.has('ab')).toBe(false)
    expect(lower.has('ok')).toBe(false)
    expect(lower.has('4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13')).toBe(false)
    expect(terms).toContain('SileroVAD')
  })

  it('enforces the default 1200-char joined cap and optional maxTerms cap', () => {
    const manyIdentifiers = Array.from({ length: 200 }, (_, i) => `customIdentifierToken${i}`).join(
      ' '
    )

    const terms = extractBpeTerms({
      nearbyText: manyIdentifiers
    })
    const formatted = formatBpeContextString(terms)

    expect(terms.length).toBeGreaterThan(20)
    expect(formatted.length).toBeLessThanOrEqual(DEFAULT_BPE_MAX_CHARS)
    expect(terms.join(', ').length).toBeLessThanOrEqual(DEFAULT_BPE_MAX_CHARS)

    const limited = extractBpeTerms({
      nearbyText: manyIdentifiers,
      maxTerms: 5
    })
    expect(limited).toHaveLength(5)
  })

  it('formats context strings within custom maxChars without mid-word truncation', () => {
    const result = formatBpeContextString(['TinyASR', 'PitchFlow', 'ResonancePill', 'WASM'], 20)
    expect(result).toBe('TinyASR, PitchFlow')
    expect(result.length).toBeLessThanOrEqual(20)

    expect(formatBpeContextString([], 100)).toBe('')
    expect(formatBpeContextString(['TinyASR'], 0)).toBe('')
  })
})
