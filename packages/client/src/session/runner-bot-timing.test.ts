import { afterEach, describe, expect, it, vi } from 'vitest'
import { RunnerBotTiming } from './runner-bot-timing'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('runner bot timing', () => {
  it('samples one seeded reaction and subtracts computation time', () => {
    const scheduler = new RunnerBotTiming()
    const random = vi.fn(() => 0.5)
    vi.spyOn(scheduler, 'now').mockReturnValue(190)

    expect(scheduler.plan(random, { score: 0, difficultAllIn: false }, 'texas-holdem', 15))
      .toEqual({ targetReactionMs: 2100, computationMs: 175, remainingDelayMs: 1925 })
    expect(random).toHaveBeenCalledOnce()

    expect(scheduler.plan(() => 0.5, { score: 0, difficultAllIn: false }, 'omaha-high', 15))
      .toEqual({ targetReactionMs: 3750, computationMs: 175, remainingDelayMs: 3575 })
  })

  it('cancels a pending action without affecting a replacement', () => {
    vi.useFakeTimers()
    const scheduler = new RunnerBotTiming()
    const oldAction = vi.fn()
    const newAction = vi.fn()

    scheduler.schedule(1000, oldAction)
    scheduler.cancelPending()
    scheduler.schedule(1500, newAction)
    vi.advanceTimersByTime(1500)

    expect(oldAction).not.toHaveBeenCalled()
    expect(newAction).toHaveBeenCalledOnce()
    scheduler.cancelPending()
    expect(vi.getTimerCount()).toBe(0)
  })
})
