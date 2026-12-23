import { describe, expect, it } from 'vitest'
import { cardRankValue } from './bot-hand-shared'

describe('shared poker rank conversion', () => {
  it('preserves ten, face-card, ace and unknown-rank values', () => {
    expect(cardRankValue('2')).toBe(2)
    expect(cardRankValue('9')).toBe(9)
    expect(cardRankValue('T')).toBe(10)
    expect(cardRankValue('J')).toBe(11)
    expect(cardRankValue('Q')).toBe(12)
    expect(cardRankValue('K')).toBe(13)
    expect(cardRankValue('A')).toBe(14)
    expect(cardRankValue('?')).toBe(0)
  })
})
