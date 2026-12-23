import { describe, expect, it } from 'vitest'
import type { Card } from '@cpc/shared'
import { scoreActions } from './bot-action-scoring'
import { params } from './bot-params'
import type { DecisionContext } from './bot-decision-types'
import { createBotState } from './bot-state'
import { CALLING_STATION_PERSONALITY, TAG_PERSONALITY } from './bot-tag'
import { getNlheScores, getPloScores } from './bot-category-scores'
import { assessHand } from './nlhe-hand-evaluation'
import { selectionDiagnostics } from './bot-action-selection'
import { analyzePloPreflopFeatures } from './plo-preflop-features'
import { rangeFromScore } from './bot-range-estimation'

import { makeCtx } from './bot-scoring-test-helpers'

describe('continuation-bet defense calibration', () => {
  function defenseContext(flopAggressor: string): DecisionContext {
    return makeCtx({
      gameView: {
        ...makeCtx().gameView,
        phase: 'flop',
        board: [
          { rank: 'Q', suit: 'hearts' },
          { rank: '8', suit: 'hearts' },
          { rank: '2', suit: 'clubs' },
        ],
        currentBet: 30,
      },
      handAssessment: {
        ...makeCtx().handAssessment,
        category: 'air',
        made: false,
        drawTypes: ['flush-draw'],
      },
      metrics: {
        ...makeCtx().metrics,
        callAmount: 30,
        potOdds: 30 / 130,
        toCallPotRatio: 0.3,
      },
      legalActions: {
        fold: true,
        check: false,
        callAmount: 30,
        raise: { minAmount: 90, maxAmount: 1000 },
        allInAmount: null,
      },
      streetAnalysis: {
        preflopAggressor: 'opp',
        preflopRaiseCount: 1,
        streetAggressor: { preflop: 'opp', flop: flopAggressor, turn: null, river: null },
        iAmPreflopAggressor: false,
        opponentLines: new Map(),
        activeOpponents: 1,
        opponentShowedWeakness: false,
        opponentCheckRaised: false,
        street: 'flop',
        actionCountThisStreet: 1,
      },
    })
  }

  it('includes drawing air against a real flop c-bet', () => {
    const actions = scoreActions(defenseContext('opp'))
    const labels = actions.flatMap((action) => action.contributions.map((item) => item.label))

    expect(labels).toContain('C-Bet defense — continue with realizable equity')
    expect(labels).toContain('Defend C-Bet with a raise — apply pressure back')
  })

  it('does not apply c-bet calibration against a non-PFA flop lead', () => {
    const actions = scoreActions(defenseContext('donk-bettor'))
    const labels = actions.flatMap((action) => action.contributions.map((item) => item.label))

    expect(labels.some((label) => label.includes('C-Bet defense'))).toBe(false)
    expect(labels.some((label) => label.includes('Defend C-Bet'))).toBe(false)
  })

  it('does not reapply c-bet defense after the defender raised and the PFA reraised', () => {
    const repeated = defenseContext('opp')
    repeated.streetAnalysis = {
      ...repeated.streetAnalysis!,
      streetAggression: {
        preflop: {
          aggressiveActionCount: 1,
          openingAggressor: 'opp',
          lastAggressor: 'opp',
          orderedAggressors: ['opp'],
        },
        flop: {
          aggressiveActionCount: 3,
          openingAggressor: 'opp',
          lastAggressor: 'opp',
          orderedAggressors: ['opp', 'bot', 'opp'],
        },
        turn: {
          aggressiveActionCount: 0,
          openingAggressor: null,
          lastAggressor: null,
          orderedAggressors: [],
        },
        river: {
          aggressiveActionCount: 0,
          openingAggressor: null,
          lastAggressor: null,
          orderedAggressors: [],
        },
      },
    }

    const raise = scoreActions(repeated).find((candidate) => candidate.action.type === 'raise')!
    const labels = raise.contributions.map((contribution) => contribution.label)
    expect(labels.some((label) => label.includes('C-Bet'))).toBe(false)
    expect(labels).toContain('Reraise spot (3-bet) — tighten range')
  })

  it('mixes a bounded amount of heads-up dead-air defense only for loose NLHE archetypes', () => {
    const deadAir = defenseContext('opp')
    deadAir.handAssessment = {
      ...deadAir.handAssessment,
      drawTypes: [],
      blockerValue: 0,
    }
    const withArchetype = (name: 'TAG' | 'LAG' | 'Calling Station', tableSize = 2) =>
      scoreActions({
        ...deadAir,
        tableSize,
        botState: {
          ...deadAir.botState,
          personality: {
            ...deadAir.botState.personality,
            archetype: { name } as any,
          },
        },
      }).flatMap((action) => action.contributions)

    expect(
      withArchetype('TAG').some(
        (item) =>
          item.label === 'C-Bet defense — continue with realizable equity' ||
          item.label === 'Defend C-Bet with a raise — apply pressure back',
      ),
    ).toBe(false)
    expect(withArchetype('LAG')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'C-Bet defense — continue with realizable equity',
          value: 6,
        }),
        expect.objectContaining({ label: 'Defend C-Bet with a raise — apply pressure back' }),
      ]),
    )
    expect(withArchetype('Calling Station')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'C-Bet defense — continue with realizable equity',
          value: 70,
        }),
      ]),
    )
    expect(
      withArchetype('LAG', 6).some(
        (item) =>
          item.label === 'C-Bet defense — continue with realizable equity' ||
          item.label === 'Defend C-Bet with a raise — apply pressure back',
      ),
    ).toBe(false)
  })

  it('keeps weak made-hand LAG defense mixed instead of forcing the raise candidate', () => {
    const weakMade = defenseContext('opp')
    weakMade.tableSize = 6
    weakMade.handAssessment = {
      ...weakMade.handAssessment,
      category: 'weak',
      made: true,
      drawTypes: [],
      cleanOuts: 0,
    }
    weakMade.botState = {
      ...weakMade.botState,
      personality: {
        ...weakMade.botState.personality,
        archetype: { name: 'LAG' } as any,
        aggression: 80,
      },
    }

    const actions = scoreActions(weakMade)
    const diagnostics = selectionDiagnostics(actions)
    const raise = actions.find((candidate) => candidate.action.type === 'raise')!
    const fullBase = params.scoring.cbetDefenseRaiseBase.nlhe.lag['six-max']
    const raiseBonus = raise.contributions.find(
      (contribution) => contribution.label === 'Defend C-Bet with a raise — apply pressure back',
    )!

    expect(raiseBonus.value).toBeLessThan(fullBase)
    expect(
      diagnostics.plausibleCandidateCount,
      actions.map((candidate) => `${candidate.candidateId}:${candidate.utility}`).join(', '),
    ).toBeGreaterThanOrEqual(2)
  })

  it('dampens Calling Station c-bet bonuses for drawless unmade hands multiway', () => {
    const multiwayHighCard = defenseContext('opp')
    multiwayHighCard.tableSize = 6
    multiwayHighCard.handAssessment = {
      ...multiwayHighCard.handAssessment,
      category: 'weak',
      made: false,
      drawTypes: [],
      cleanOuts: 0,
      blockerValue: 0,
    }
    multiwayHighCard.streetAnalysis = {
      ...multiwayHighCard.streetAnalysis!,
      activeOpponents: 2,
    }
    multiwayHighCard.metrics = {
      ...multiwayHighCard.metrics,
      forcedAllInRatio: 1,
    }
    multiwayHighCard.botState = {
      ...multiwayHighCard.botState,
      personality: {
        ...multiwayHighCard.botState.personality,
        archetype: { name: 'Calling Station' } as any,
      },
    }

    const actions = scoreActions(multiwayHighCard)
    const call = actions.find((candidate) => candidate.action.type === 'call')!
    const raise = actions.find((candidate) => candidate.action.type === 'raise')!
    const callBonus = call.contributions.find(
      (contribution) => contribution.label === 'C-Bet defense — continue with realizable equity',
    )!
    const raiseBonus = raise.contributions.find(
      (contribution) => contribution.label === 'Defend C-Bet with a raise — apply pressure back',
    )!

    expect(callBonus.value).toBe(
      Math.round(params.scoring.cbetDefenseCallBonus.nlhe['calling-station']['six-max'] * 0.25),
    )
    expect(raiseBonus.value).toBeLessThan(
      params.scoring.cbetDefenseRaiseBase.nlhe['calling-station']['six-max'],
    )
  })

  it('keeps ordinary three-way and PLO Calling Station mixes unchanged', () => {
    const ordinaryMultiway = defenseContext('opp')
    ordinaryMultiway.tableSize = 6
    ordinaryMultiway.handAssessment = {
      ...ordinaryMultiway.handAssessment,
      category: 'weak',
      made: false,
      drawTypes: [],
      cleanOuts: 0,
      blockerValue: 0,
    }
    ordinaryMultiway.streetAnalysis = {
      ...ordinaryMultiway.streetAnalysis!,
      activeOpponents: 2,
    }
    ordinaryMultiway.botState = {
      ...ordinaryMultiway.botState,
      personality: {
        ...ordinaryMultiway.botState.personality,
        archetype: { name: 'Calling Station' } as any,
      },
    }

    const call = scoreActions(ordinaryMultiway).find(
      (candidate) => candidate.action.type === 'call',
    )!
    expect(call.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'C-Bet defense — continue with realizable equity',
          value: params.scoring.cbetDefenseCallBonus.nlhe['calling-station']['six-max'],
        }),
      ]),
    )

    const ploMultiway = {
      ...ordinaryMultiway,
      variantId: 'omaha-high' as const,
      metrics: { ...ordinaryMultiway.metrics, forcedAllInRatio: 1 },
      streetAnalysis: { ...ordinaryMultiway.streetAnalysis!, activeOpponents: 3 },
    }
    const ploCall = scoreActions(ploMultiway).find((candidate) => candidate.action.type === 'call')!
    expect(ploCall.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'C-Bet defense — continue with realizable equity',
          value: params.scoring.cbetDefenseCallBonus.plo['calling-station']['six-max'],
        }),
      ]),
    )
  })

  it('dampens PLO defense for weak made hands without a draw or clean outs', () => {
    const base = defenseContext('opp')
    base.variantId = 'omaha-high'
    base.tableSize = 6
    base.gameView = {
      ...base.gameView,
      board: [
        { rank: 'K', suit: 'spades' },
        { rank: 'K', suit: 'clubs' },
        { rank: '7', suit: 'spades' },
      ],
    }
    base.metrics = { ...base.metrics, toCallPotRatio: 0.44 }
    base.streetAnalysis = { ...base.streetAnalysis!, activeOpponents: 3 }
    base.botState = {
      ...base.botState,
      personality: { ...base.botState.personality, archetype: { name: 'Calling Station' } as any },
    }
    base.handAssessment = {
      ...base.handAssessment,
      category: 'weak',
      made: true,
      rank: 3,
      drawTypes: [],
      cleanOuts: 0,
    }

    const noEquity = scoreActions(base)
    const withDraw = scoreActions({
      ...base,
      handAssessment: { ...base.handAssessment, drawTypes: ['flush-draw'], cleanOuts: 8 },
    })
    const contribution = (actions: ReturnType<typeof scoreActions>, type: string, label: string) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((item) => item.label === label)?.value ?? 0

    expect(
      contribution(noEquity, 'call', 'C-Bet defense — continue with realizable equity'),
    ).toBeLessThan(
      contribution(withDraw, 'call', 'C-Bet defense — continue with realizable equity'),
    )
    expect(contribution(noEquity, 'fold', 'C-Bet defense — call with equity')).toBeGreaterThan(
      contribution(withDraw, 'fold', 'C-Bet defense — call with equity'),
    )
    expect(
      contribution(noEquity, 'fold', 'C-Bet defense mix — folding realizable equity too often'),
    ).toBeGreaterThan(
      contribution(withDraw, 'fold', 'C-Bet defense mix — folding realizable equity too often'),
    )

    const unpaired = scoreActions({
      ...base,
      gameView: {
        ...base.gameView,
        board: [
          { rank: 'K', suit: 'spades' },
          { rank: 'Q', suit: 'clubs' },
          { rank: '7', suit: 'spades' },
        ],
      },
    })
    expect(contribution(unpaired, 'call', 'C-Bet defense — continue with realizable equity')).toBe(
      contribution(withDraw, 'call', 'C-Bet defense — continue with realizable equity'),
    )

    const belowThreshold = scoreActions({
      ...base,
      metrics: { ...base.metrics, toCallPotRatio: 0.3999 },
    })
    const atThreshold = scoreActions({
      ...base,
      metrics: { ...base.metrics, toCallPotRatio: 0.4 },
    })
    expect(
      contribution(belowThreshold, 'call', 'C-Bet defense — continue with realizable equity'),
    ).toBe(contribution(withDraw, 'call', 'C-Bet defense — continue with realizable equity'))
    expect(
      contribution(atThreshold, 'call', 'C-Bet defense — continue with realizable equity'),
    ).toBe(contribution(noEquity, 'call', 'C-Bet defense — continue with realizable equity'))
  })

  it('separates Elin’s drawless pair from Juno’s bottom wrap on the wet multiway flop', () => {
    const base = defenseContext('opp')
    base.variantId = 'omaha-high'
    base.tableSize = 6
    base.boardTexture = 'wet'
    base.gameView = {
      ...base.gameView,
      board: [
        { rank: 'Q', suit: 'clubs' },
        { rank: 'T', suit: 'diamonds' },
        { rank: '9', suit: 'clubs' },
      ],
    }
    base.streetAnalysis = { ...base.streetAnalysis!, activeOpponents: 3 }
    base.botState = {
      ...base.botState,
      personality: { ...base.botState.personality, archetype: { name: 'Calling Station' } as any },
    }
    base.handAssessment = {
      ...base.handAssessment,
      category: 'weak',
      rank: 2,
      made: true,
      drawTypes: [],
      cleanOuts: 0,
      nutPotential: 'weak',
    }
    base.metrics = {
      ...base.metrics,
      totalPot: 0.5,
      callAmount: 0.22,
      potOdds: 0.22 / 0.72,
      toCallPotRatio: 0.22 / 0.5,
    }
    base.legalActions = {
      fold: true,
      check: false,
      callAmount: 0.22,
      raise: null,
      allInAmount: null,
    }

    const elin = scoreActions(base)
    const juno = scoreActions({
      ...base,
      botState: createBotState(TAG_PERSONALITY, 78, () => 0.5),
      handAssessment: {
        ...base.handAssessment,
        drawTypes: ['wrap-8+', 'bottom-wrap'],
      },
      metrics: {
        ...base.metrics,
        totalPot: 0.72,
        potOdds: 0.22 / 0.94,
        toCallPotRatio: 0.22 / 0.72,
      },
    })
    const contribution = (actions: ReturnType<typeof scoreActions>, type: string, label: string) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((item) => item.label === label)?.value ?? 0
    const fullBonus = params.scoring.cbetDefenseCallBonus.plo['calling-station']['six-max']
    const tagDrawBonus = params.scoring.cbetDefenseCallBonus.plo.tag['six-max']

    expect(contribution(elin, 'call', 'C-Bet defense — continue with realizable equity')).toBe(
      Math.round(fullBonus * 0.25),
    )
    expect(contribution(juno, 'call', 'C-Bet defense — continue with realizable equity')).toBe(
      tagDrawBonus,
    )
    expect(contribution(elin, 'fold', 'C-Bet defense — call with equity')).toBeGreaterThan(
      contribution(juno, 'fold', 'C-Bet defense — call with equity'),
    )
  })
})
