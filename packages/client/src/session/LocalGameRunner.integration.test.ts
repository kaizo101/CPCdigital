import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalGameRunner } from './LocalGameRunner'
import { formatHandHistory } from './hand-replay'
import type { PlayerAction } from '@cpc/shared'
import * as botTag from '../bot-tag'

const table = (seed: string, startingChips = 1000) => ({
  smallBlind: 10,
  bigBlind: 20,
  startingChips,
  maxPlayers: 2,
  seed,
})

function newRunner(): LocalGameRunner {
  return new LocalGameRunner()
}

function completeFirstHand(runner: LocalGameRunner): void {
  for (let step = 0; step < 120 && runner.state.handReplays.length === 0; step++) {
    const state = runner.state.gameState
    if (!state) throw new Error('The table disappeared before the first hand ended')
    if (state.phase === 'waiting') {
      vi.advanceTimersToNextTimer()
    } else if (runner.state.isMyTurn) {
      const legal = state.bettingContext?.legalActions
      if (!legal) throw new Error('Hero has no betting context')
      const action: PlayerAction = legal.check ? { type: 'check' } : { type: 'call' }
      runner.playerAction(action)
    } else {
      vi.advanceTimersToNextTimer()
    }
  }
  expect(runner.state.handReplays, 'the first hand must terminate').toHaveLength(1)
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe.each([
  { variant: 'texas-holdem', label: "Hold'em No Limit", cards: 2, seed: 'showdown-0' },
  { variant: 'omaha-high', label: 'Omaha Pot Limit', cards: 4, seed: 'showdown-0' },
] as const)('Engine → LocalGameRunner pipeline: $variant', ({ variant, label, cards, seed }) => {
  it('records a completed hand consistently in state, replay, history and debug export', () => {
    vi.useFakeTimers()
    const runner = newRunner()
    try {
      runner.setupTable(table(seed), 1, false, variant, false)
      expect(runner.state.gameState?.phase).toBe('waiting')
      expect(runner.state.handReplays).toHaveLength(0)
      runner.startHand()

      expect(runner.state.myCards).toHaveLength(cards)
      expect(runner.state.sessionHistory.slice(0, 3).map(item => item.event.type)).toEqual([
        'HandStarted', 'BlindPosted', 'BlindPosted',
      ])
      completeFirstHand(runner)

      const state = runner.state
      const replay = state.handReplays[0]
      const handEvents = state.sessionHistory.filter(item => item.handNumber === 1).map(item => item.event)
      const handEnd = handEvents.find(event => event.type === 'HandEnded')
      const debug = runner.createSessionDebugRecord('test', 'EUR')

      expect(state.sessionStats.totalHands).toBe(1)
      expect(handEvents.at(0)?.type).toBe('HandStarted')
      expect(handEvents.at(-1)?.type).toBe('HandEnded')
      expect(handEnd?.type).toBe('HandEnded')
      expect(handEnd?.type === 'HandEnded' ? handEnd.reason : null).toBe('showdown')
      expect(replay.variant).toBe(label)
      expect(replay.holeCards.hero).toHaveLength(cards)
      expect(replay.results).toEqual(handEnd?.type === 'HandEnded' ? handEnd.results : [])
      expect(replay.totalPot).toBe(handEnd?.type === 'HandEnded' ? handEnd.totalPot : NaN)
      expect(replay.frames.at(-1)?.type).toBe('result')
      expect(replay.frames.filter(frame => frame.type === 'community')
        .flatMap(frame => frame.communityCards)).toHaveLength(5)
      expect(debug.hands).toHaveLength(1)
      expect(debug.hands[0].events).toEqual(handEvents)
      expect(debug.hands[0].privateCards.hero).toHaveLength(cards)
      expect(debug.hands[0].botDecisions.length).toBeGreaterThan(0)
      expect(debug.end.handCount).toBe(1)
      expect(formatHandHistory(replay)).toContain('*** SUMMARY ***')
      expect(state.gameState?.players.reduce((sum, player) => sum + player.chips, 0)).toBe(2000)
    } finally {
      runner.cleanup()
    }
  })
})

describe('runner lifecycle boundaries', () => {
  it('executes a bot action only after its recorded reaction delay', () => {
    vi.useFakeTimers()
    const runner = newRunner()
    try {
      runner.setupTable(table('dup-0'), 1, false, 'texas-holdem', false)
      runner.startHand()
      runner.playerAction({ type: 'call' })
      const decision = runner.getBotDebugDecisions().at(-1)
      expect(decision?.timing.remainingDelayMs).toBeGreaterThan(1)
      const eventCount = runner.state.sessionHistory.length

      vi.advanceTimersByTime(Math.trunc(decision!.timing.remainingDelayMs) - 1)
      expect(runner.state.sessionHistory).toHaveLength(eventCount)
      vi.advanceTimersToNextTimer()
      expect(runner.state.sessionHistory.some(item =>
        item.event.type === 'PlayerActed' && item.event.playerId === 'bot-0'
      )).toBe(true)
    } finally {
      runner.cleanup()
    }
  })

  it('retains session events but resets private snapshot deltas between hands', () => {
    vi.useFakeTimers()
    const runner = newRunner()
    try {
      runner.setupTable(table('showdown-0'), 1, false, 'texas-holdem', false)
      runner.startHand()
      completeFirstHand(runner)
      const firstHandEvents = runner.state.sessionHistory.length
      expect(runner.getPrivateDecisionSnapshots().length).toBeGreaterThan(0)

      runner.startHand()
      const history = runner.state.sessionHistory
      const debug = runner.createSessionDebugRecord('test', 'EUR')

      expect(history.slice(0, firstHandEvents).every(item => item.handNumber === 1)).toBe(true)
      expect(history.slice(firstHandEvents).map(item => item.handNumber)).toEqual([2, 2, 2])
      expect(runner.getPrivateDecisionSnapshots()).toHaveLength(0)
      expect(debug.hands).toHaveLength(2)
      expect(debug.hands[1].events).toEqual(history.slice(firstHandEvents).map(item => item.event))
    } finally {
      runner.cleanup()
    }
  })

  it('keeps the empty state inert', () => {
    vi.useFakeTimers()
    const runner = newRunner()
    runner.startHand()
    runner.playerAction({ type: 'check' })
    expect(runner.state.gameState).toBeNull()
    expect(runner.state.handReplays).toHaveLength(0)
    expect(() => runner.createSessionDebugRecord('test', 'EUR'))
      .toThrow('Cannot export a debug record before a session has started')
    expect(vi.getTimerCount()).toBe(0)
    runner.cleanup()
  })

  it('does not carry a pending bot decision into a replacement session', () => {
    vi.useFakeTimers()
    const runner = newRunner()
    try {
      runner.setupTable(table('dup-0'), 1, false, 'texas-holdem', false)
      runner.startHand()
      expect(runner.state.isMyTurn).toBe(true)
      runner.playerAction({ type: 'call' })
      expect(runner.state.gameState?.currentPlayerId).toBe('bot-0')
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      runner.setupTable(table('replacement-bot'), 1, false, 'texas-holdem', false)
      vi.advanceTimersByTime(30_000)
      expect(runner.state.gameState?.phase).toBe('waiting')
      expect(runner.state.sessionHistory).toHaveLength(0)
      expect(runner.state.handReplays).toHaveLength(0)
      expect(runner.state.sessionStats.totalHands).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      runner.cleanup()
    }
  })

  it('recovers when the scheduled bot action is rejected by the engine', () => {
    vi.useFakeTimers()
    const runner = newRunner()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      runner.setupTable(table('dup-0'), 1, false, 'texas-holdem', false)
      runner.startHand()
      runner.playerAction({ type: 'call' })
      expect(runner.state.gameState?.currentPlayerId).toBe('bot-0')

      const game = (runner as any).game
      vi.spyOn(game, 'applyAction').mockImplementationOnce(() => {
        throw new Error('rejected scheduled action')
      })
      vi.advanceTimersToNextTimer()

      expect(errorSpy).toHaveBeenCalledWith(
        '[LocalGameRunner] bot action failed:',
        'rejected scheduled action',
      )
      expect(runner.state.gameState?.phase).toBe('waiting')
      expect(runner.state.handReplays).toHaveLength(1)
      expect(runner.state.sessionStats.totalHands).toBe(1)
      expect(runner.state.sessionHistory.some(item =>
        item.event.type === 'PlayerActed'
        && item.event.playerId === 'bot-0'
        && item.event.action.type === 'fold'
        && item.event.source === 'forced'
      )).toBe(true)
    } finally {
      runner.cleanup()
    }
  })

  it('records a forced fold when bot decision scoring fails', () => {
    vi.useFakeTimers()
    const runner = newRunner()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      runner.setupTable(table('dup-0'), 1, false, 'texas-holdem', false)
      runner.startHand()
      vi.spyOn(botTag, 'decideBotDecision').mockImplementationOnce(() => {
        throw new Error('decision scoring failed')
      })
      runner.playerAction({ type: 'call' })

      expect(errorSpy).toHaveBeenCalledWith(
        '[LocalGameRunner] bot decision failed:',
        'decision scoring failed',
      )
      expect(runner.state.handReplays).toHaveLength(1)
      expect(runner.state.sessionStats.totalHands).toBe(1)
      const forcedFold = runner.state.sessionHistory.find(item =>
        item.event.type === 'PlayerActed'
        && item.event.playerId === 'bot-0'
        && item.event.source === 'forced'
      )
      expect(forcedFold?.event.type === 'PlayerActed' ? forcedFold.event.action.type : null).toBe('fold')
      expect(runner.getPrivateDecisionSnapshots().some(snapshot =>
        snapshot.playerId === 'bot-0' && snapshot.source === 'forced'
      )).toBe(true)
      expect(runner.createSessionDebugRecord('test', 'EUR').hands[0].events).toEqual(
        runner.state.sessionHistory.map(item => item.event),
      )
    } finally {
      runner.cleanup()
    }
  })

  it('does not carry a pending runout or auto-start into a replacement session', () => {
    vi.useFakeTimers()
    const runner = newRunner()
    try {
      runner.setupTable(table('one-blind-stack', 20), 1, false, 'omaha-high', false)
      // Heads-up dealer posts the small blind; the other player is already all-in.
      ;(runner as any).game.initialDealerIndex = 0
      runner.startHand()
      expect(runner.state.isMyTurn).toBe(true)
      runner.playerAction({ type: 'call' })
      expect(runner.state.handReplays).toHaveLength(1)
      expect(runner.state.gameState?.phase).toBe('waiting')
      expect((runner as any).runoutTimer).not.toBeNull()
      expect((runner as any).autoStartTimer).toBeNull()

      runner.setupTable(table('replacement-runout'), 1, false, 'texas-holdem', false)
      vi.advanceTimersByTime(30_000)
      expect(runner.state.gameState?.phase).toBe('waiting')
      expect(runner.state.handReplays).toHaveLength(0)
      expect(runner.state.lastResults).toBeNull()
      expect(vi.getTimerCount()).toBe(0)

      runner.startHand()
      if (!runner.state.isMyTurn) vi.advanceTimersToNextTimer()
      if (runner.state.isMyTurn) runner.playerAction({ type: 'fold' })
      expect(runner.state.handReplays).toHaveLength(1)
      expect((runner as any).autoStartTimer).not.toBeNull()

      runner.setupTable(table('replacement-auto-start'), 1, false, 'texas-holdem', false)
      vi.advanceTimersByTime(30_000)
      expect(runner.state.gameState?.phase).toBe('waiting')
      expect(runner.state.handReplays).toHaveLength(0)
      expect(runner.state.sessionStats.totalHands).toBe(0)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      runner.cleanup()
    }
  })

  it('does not start a second hand when an all-in leaves only one funded player', () => {
    vi.useFakeTimers()
    const runner = newRunner()
    try {
      runner.setupTable(table('bust-to-end', 20), 1, false, 'texas-holdem', false)
      ;(runner as any).game.initialDealerIndex = 0
      runner.startHand()
      runner.playerAction({ type: 'call' })
      expect(runner.state.handReplays).toHaveLength(1)

      for (let step = 0; step < 10 && runner.state.lastResults === null; step++) {
        vi.advanceTimersToNextTimer()
      }
      expect(runner.state.lastResults).not.toBeNull()
      expect(runner.state.gameState?.players.filter(player => player.chips > 0)).toHaveLength(1)
      expect((runner as any).autoStartTimer).not.toBeNull()

      vi.advanceTimersToNextTimer()
      expect(runner.state.gameState?.phase).toBe('waiting')
      expect(runner.state.sessionStats.totalHands).toBe(1)
      expect(runner.state.handReplays).toHaveLength(1)
      expect(runner.state.sessionHistory.filter(item => item.event.type === 'HandStarted')).toHaveLength(1)
    } finally {
      runner.cleanup()
    }
  })
})
