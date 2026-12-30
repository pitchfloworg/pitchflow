import { describe, expect, it } from 'vitest'
import { applyCodeSpeak } from '../../src/main/utils/code-speak'

describe('applyCodeSpeak', () => {
  it('transforms camel, pascal, snake, kebab, and constant identifier commands', () => {
    expect(applyCodeSpeak('camel get user profile')).toEqual({
      text: 'getUserProfile',
      transformed: true
    })
    expect(applyCodeSpeak('pascal pitch flow store')).toEqual({
      text: 'PitchFlowStore',
      transformed: true
    })
    expect(applyCodeSpeak('snake max retry count')).toEqual({
      text: 'max_retry_count',
      transformed: true
    })
    expect(applyCodeSpeak('kebab audio worklet node')).toEqual({
      text: 'audio-worklet-node',
      transformed: true
    })
    expect(applyCodeSpeak('constant default timeout ms')).toEqual({
      text: 'DEFAULT_TIMEOUT_MS',
      transformed: true
    })
  })

  it('matches identifier casing commands case-insensitively and stops at punctuation, clause boundaries, or 6 words', () => {
    expect(applyCodeSpeak('Use Camel Get User Profile and PASCAL User Card.')).toEqual({
      text: 'Use getUserProfile and UserCard.',
      transformed: true
    })
    expect(applyCodeSpeak('Set CONSTANT default timeout ms, then call camel fetch data.')).toEqual({
      text: 'Set DEFAULT_TIMEOUT_MS, then call fetchData.',
      transformed: true
    })
    expect(applyCodeSpeak('camel one two three four five six seven')).toEqual({
      text: 'oneTwoThreeFourFiveSix seven',
      transformed: true
    })
    expect(applyCodeSpeak('Check constant.')).toEqual({
      text: 'Check constant.',
      transformed: false
    })
  })

  it('transforms spoken file extensions for common code files', () => {
    expect(applyCodeSpeak('Open package dot json and app dot tsx.')).toEqual({
      text: 'Open package.json and app.tsx.',
      transformed: true
    })
    expect(applyCodeSpeak('Edit main dot swift, schema dot sql, and config dot yaml.')).toEqual({
      text: 'Edit main.swift, schema.sql, and config.yaml.',
      transformed: true
    })
    expect(applyCodeSpeak('Check kebab audio worklet dot js and pascal app dot tsx.')).toEqual({
      text: 'Check audio-worklet.js and App.tsx.',
      transformed: true
    })
  })

  it('transforms long and short CLI flags without consuming adjacent flags or prose', () => {
    expect(applyCodeSpeak('git push dash dash force')).toEqual({
      text: 'git push --force',
      transformed: true
    })
    expect(applyCodeSpeak('git commit dash m')).toEqual({
      text: 'git commit -m',
      transformed: true
    })
    expect(applyCodeSpeak('rm dash f')).toEqual({
      text: 'rm -f',
      transformed: true
    })
    expect(applyCodeSpeak('tsc dash dash no emit')).toEqual({
      text: 'tsc --no-emit',
      transformed: true
    })
    expect(applyCodeSpeak('npm install dash dash save dev')).toEqual({
      text: 'npm install --save-dev',
      transformed: true
    })
    expect(applyCodeSpeak('prettier dash dash file format')).toEqual({
      text: 'prettier --file-format',
      transformed: true
    })
    expect(applyCodeSpeak('git push dash dash force dash dash verbose')).toEqual({
      text: 'git push --force --verbose',
      transformed: true
    })
    expect(applyCodeSpeak('git log dash dash oneline dash n')).toEqual({
      text: 'git log --oneline -n',
      transformed: true
    })
  })

  it('transforms spoken code symbols and cleans up inner bracket/paren spacing', () => {
    expect(
      applyCodeSpeak(
        'const fn = open paren x close paren fat arrow open brace return x triple equals 1 close brace'
      )
    ).toEqual({
      text: 'const fn = (x) => {return x === 1}',
      transformed: true
    })

    expect(
      applyCodeSpeak(
        'items open bracket 0 close bracket nullish coalescing fallback logical or backup'
      )
    ).toEqual({
      text: 'items [0] ?? fallback || backup',
      transformed: true
    })

    expect(
      applyCodeSpeak('a double equals b logical and c not equals d thin arrow ok')
    ).toEqual({
      text: 'a == b && c !== d -> ok',
      transformed: true
    })

    expect(applyCodeSpeak('call camel get user open paren close paren')).toEqual({
      text: 'call getUser ()',
      transformed: true
    })
  })

  it('passes normal prose through unchanged with transformed: false', () => {
    const prose = 'Ship PitchFlow at eighty milliseconds flat (zero cloud, zero lag).'
    expect(applyCodeSpeak(prose)).toEqual({
      text: prose,
      transformed: false
    })
    expect(applyCodeSpeak('')).toEqual({
      text: '',
      transformed: false
    })
  })
})
