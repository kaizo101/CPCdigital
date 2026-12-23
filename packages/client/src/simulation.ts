// Bot archetype calibration across common table formats.
// Run with: npx tsx packages/client/src/simulation.ts

import { createHash } from 'node:crypto'
import { createSeededRandom, OMAHA_HIGH, PokerGame } from '@cpc/poker-engine'
import type { Player, PlayerAction, PublicGameState } from '@cpc/shared'
import {
  createBotStateFromIdentity,
  decideBotDecision,
} from './bot-tag'
import type { BotState, Position } from './bot-tag'
import { getCalibrationProfiles, type CalibrationProfile, type FormatConfig } from './calibration-profiles'
import { createBotContext, getPositionCategory } from './bot-context'
import { resetHandMemory } from './bot-memory'
import { DEFAULT_BOT_ROSTER } from './bot-identities'
import {
  CALIBRATION_METRIC_SCHEMA_VERSION,
  CalibrationHandAccumulator,
  summarizeShowdown,
} from './calibration-metrics'
import type { CalibrationRunEntry, CalibrationRunSnapshot } from './calibration-release-assessment'
import type { HandStrengthCategory } from './bot-variant-evaluation'
import { createStats, type SimulationStats } from './simulation-stats'
import { createRegressionEntry, printStats } from './simulation-reporting'
import { observeOpponentHistory, type OpponentObservationCursor } from './bot-opponent-observation'
import type { DecisionMetrics } from './bot-decision-metrics'
import { resolveTableFormat } from './bot-table-format'
import {
  CALIBRATION_SNAPSHOT_MARKER,
  CALIBRATION_ACTION_TRACE_MARKER,
} from './calibration-regression'
import { calibrationDealerIndex, calibrationHandSeeds } from './calibration-seeding'
import {
  CalibrationShowdownHandTracker,
} from './calibration-showdown-diagnostics'

const HANDS_PER_FORMAT = Number(process.env.CALIB_HANDS) || 10_000
const SEED_SALT = process.env.CALIB_SEED_SALT ?? ''
const BIG_BLIND = Number(process.env.CALIB_BIG_BLIND) || 20
const SMALL_BLIND = Number(process.env.CALIB_SMALL_BLIND) || BIG_BLIND / 2
const STARTING_CHIPS = Number(process.env.CALIB_STARTING_CHIPS) || BIG_BLIND * 100
const PRINT_CALIBRATION_DETAIL = process.env.CALIB_DETAIL === '1'
const PRINT_CALIBRATION_SNAPSHOT = process.env.CALIB_JSON === '1'
const PRINT_CALIBRATION_ACTION_TRACE = process.env.CALIB_ACTION_TRACE === '1'
const PRINT_CALIBRATION_PROGRESS = process.env.CALIB_PROGRESS === '1'
const PRINT_WTSD_DETAIL = process.env.CALIB_WTSD_DETAIL === '1'
const CALIB_VARIANT = process.env.CALIB_VARIANT || 'texas-holdem'
const CALIB_PROFILE = process.env.CALIB_PROFILE?.toLowerCase()
const CALIB_FORMAT = process.env.CALIB_FORMAT?.toLowerCase()

const CALIBRATION_PROFILES = getCalibrationProfiles(CALIB_VARIANT)

function createPlayers(playerCount: number): Player[] {
  return Array.from({ length: playerCount }, (_, index) => ({
    id: `bot-${index}`,
    name: `Bot ${index + 1}`,
    role: 'player',
    chips: STARTING_CHIPS,
    seatIndex: index,
    isConnected: true,
    isSittingOut: false,
    status: 'waiting',
    roundBet: 0,
  }))
}

function resetBotForHand(botState: BotState): void {
  resetHandMemory(botState.memory)
}

function simulateFormat(
  profile: CalibrationProfile,
  format: FormatConfig,
  numHands = HANDS_PER_FORMAT,
  onProgress?: (completedHands: number) => void,
): SimulationStats {
  const players = createPlayers(format.playerCount)
  const seedNamespace = `${profile.seed}:${format.name}${SEED_SALT ? `:${SEED_SALT}` : ''}`
  const identities = DEFAULT_BOT_ROSTER.identities
    .filter(identity => identity.archetypeId === profile.archetypeId && !identity.maniac)
  const botStates = new Map<string, BotState>(
    players.map((player, index) => {
      const identity = identities[index % identities.length]
      const sessionRandom = createSeededRandom(
        `${seedNamespace}:session:${player.id}:${identity.id}`,
      )
      return [
        player.id,
        createBotStateFromIdentity(identity, profile.personality, sessionRandom),
      ]
    })
  )
  const stats = createStats(PRINT_CALIBRATION_ACTION_TRACE)
  const startedAt = Date.now()
  const observationCursors = new Map<string, OpponentObservationCursor>()
  onProgress?.(0)
  let lastProgressAt = Date.now()

  for (let handNumber = 0; handNumber < numHands; handNumber++) {
    for (const player of players) resetBotForHand(botStates.get(player.id)!)

    const handSeeds = calibrationHandSeeds(seedNamespace, handNumber)
    const decisionRandom = createSeededRandom(handSeeds.decisions)
    const game = new PokerGame(players, {
      bigBlind: BIG_BLIND,
      smallBlind: SMALL_BLIND,
      seed: handSeeds.deck,
      initialDealerIndex: calibrationDealerIndex(handNumber, format.playerCount),
      ...(CALIB_VARIANT === 'omaha-high' ? { variant: OMAHA_HIGH } : {}),
    })

    game.startHand()
    stats.handsPlayed++
    observationCursors.clear()
    for (const player of players) {
      observationCursors.set(player.id, { eventCount: 0, vpipPlayers: new Set() })
    }

    const initialState = game.getPublicState()
    const positions = new Map<string, Position>()
    for (const player of initialState.players.filter(candidate => candidate.status === 'active')) {
      const position = getPosition(initialState, player.id)
      positions.set(player.id, position)
      stats.positions[position].hands++
      stats.playerHands++
    }

    const metricAccumulator = new CalibrationHandAccumulator()
    const showdownTracker = new CalibrationShowdownHandTracker()
    const flopSeenPlayers = new Set<string>()
    const turnSeenPlayers = new Set<string>()
    const riverSeenPlayers = new Set<string>()
    let pfa: string | null = null
    let actionCount = 0
    const maxActions = format.playerCount * 30

    let state = game.getPublicState()
    while (state.phase !== 'waiting') {
      if (!state.currentPlayerId) throw new Error(`${format.name}: hand ${handNumber + 1} has no current player`)
      if (++actionCount > maxActions) throw new Error(`${format.name}: hand ${handNumber + 1} exceeded ${maxActions} actions`)

      const botId = state.currentPlayerId
      const player = state.players.find(candidate => candidate.id === botId)
      const botView = game.getPlayerView(botId)
      const holeCards = botView.ownCards
      const botState = botStates.get(botId)
      const activeOpponentsAtDecision = Math.max(0, state.players.filter(candidate => (
        candidate.status === 'active' || candidate.status === 'all-in'
      )).length - 1)
      if (!player || !holeCards || !botState) throw new Error(`${format.name}: missing state for ${botId}`)

      observeOpponentHistory(
        botId,
        botState,
        game.getPublicHandHistory(),
        observationCursors.get(botId)!,
        profile.archetypeId,
      )

      let action: PlayerAction
      let handCategory: HandStrengthCategory | null = null
      let handShape = 'unknown'
      let decisionMetrics: DecisionMetrics | null = null
      let nutPotential: string | null = null
      let selection: ReturnType<typeof decideBotDecision>['decisionResult']['selectionDiagnostics'] | null = null
      let aggressionDepth = 0
      try {
        const botContext = createBotContext(botId, botView, game.getPublicHandHistory(), profile.archetypeId)
        const decision = decideBotDecision(botContext, botState, decisionRandom)
        action = decision.action
        handCategory = decision.evaluation.handAssessment.category
        handShape = `${handCategory}:${decision.evaluation.handAssessment.made ? 'made' : 'unmade'}:${decision.evaluation.handAssessment.drawTypes.length > 0 ? 'draw' : 'no-draw'}`
        nutPotential = decision.evaluation.handAssessment.nutPotential
        decisionMetrics = decision.metrics
        selection = decision.decisionResult.selectionDiagnostics
        const analyzedStreet = decision.decisionResult.objectiveStreetAnalysis
        const decisionStreet = state.phase as 'preflop' | 'flop' | 'turn' | 'river'
        aggressionDepth = analyzedStreet?.streetAggression?.[decisionStreet]?.aggressiveActionCount ?? 0
        game.applyAction(botId, action)
      } catch {
        stats.actionErrors++
        const ctx = game.getPublicState().bettingContext
        action = ctx?.legalActions.check ? { type: 'check' } : { type: 'fold' }
        game.applyAction(botId, action)
      }

      stats.actions[action.type]++
      if (
        action.type === 'all-in'
        && state.phase === 'preflop'
        && state.currentBet <= state.bigBlind
        && (state.bettingContext?.legalActions.allInAmount ?? 0) > state.currentBet
        && (
          (decisionMetrics?.playerStartingStackBb ?? 0) >= 40
          || (
            (decisionMetrics?.playerStartingStackBb ?? 0) >= 25
            && handCategory !== 'premium'
          )
        )
      ) {
        stats.deepOpenShoves++
      }
      const aggressiveAllIn = action.type === 'all-in'
        && (state.bettingContext?.legalActions.allInAmount ?? 0) > state.currentBet
      if (aggressiveAllIn && decisionMetrics) {
        const unopenedOrLimped = state.currentBet <= state.bigBlind
        const nonShortOpenShove = unopenedOrLimped
          && decisionMetrics.potCommitment < 0.25
          && (
            decisionMetrics.playerStartingStackBb >= 40
            || (
              decisionMetrics.playerStartingStackBb >= 25
              && handCategory !== 'premium'
            )
          )
        const uncommittedSingleRaiseShove = !unopenedOrLimped
          && aggressionDepth <= 1
          && decisionMetrics.playerStartingStackBb >= 40
          && decisionMetrics.potCommitment < (handCategory === 'premium' ? 0.2 : 0.25)
        const uncommittedPreflop = state.phase === 'preflop' && (
          nonShortOpenShove
          || uncommittedSingleRaiseShove
          || (decisionMetrics.playerStartingStackBb >= 100 && decisionMetrics.potCommitment < 0.2)
          || (
            decisionMetrics.playerStartingStackBb >= 40
            && handCategory !== 'premium'
            && decisionMetrics.potCommitment < 0.25
          )
        )
        const uncommittedPostflop = state.phase !== 'preflop'
          && decisionMetrics.spr >= 6
          && decisionMetrics.effectiveStackBb >= 100
          && decisionMetrics.potCommitment < 0.25
          && nutPotential !== 'nuts'
        if (uncommittedPreflop || uncommittedPostflop) stats.uncommittedDeepShoves++
      }
      const metricDelta = metricAccumulator.recordAction({
        phase: state.phase,
        playerId: botId,
        action,
        currentBet: state.currentBet,
        allInAmount: state.bettingContext?.legalActions.allInAmount,
      })
      pfa = metricDelta.preflopAggressorId
      showdownTracker.recordAction({
        playerId: botId,
        phase: state.phase,
        action,
        role: botId === pfa ? 'pfa' : 'non-pfa',
        category: handCategory,
        potOdds: decisionMetrics?.potOdds ?? state.bettingContext?.potOdds ?? 0,
        activeOpponents: activeOpponentsAtDecision,
      })

      if (metricDelta.threeBetOpportunity && handCategory) {
        stats.threeBetByCategory[handCategory].opportunities++
      }
      if (metricDelta.threeBet && handCategory) {
        stats.threeBetByCategory[handCategory].threeBets++
      }
      if (process.env.CALIB_TRACE === '1' && metricDelta.threeBetOpportunity) {
        const position = positions.get(botId) ?? 'unknown'
        const values = stats.threeBetByPosition[position]
          ?? (stats.threeBetByPosition[position] = { opportunities: 0, threeBets: 0 })
        values.opportunities++
        if (metricDelta.threeBet) values.threeBets++
      }

      if (process.env.CALIB_TRACE === '1') {
        const streetKey = state.phase as string
        const roleKey = botId === pfa ? 'pfa' : 'non-pfa'
        const pressureKey = (state.bettingContext?.toCall ?? 0) > 0 ? 'facing-bet' : 'open-action'
        const catKey = process.env.CALIB_CONTEXT_TRACE === '1' && state.phase !== 'preflop'
          ? `${handCategory ?? 'unknown'}:${roleKey}:${pressureKey}`
          : handCategory ?? 'unknown'
        const actKey = action.type as string
        const byCat = stats.decisionTrace![streetKey] ?? (stats.decisionTrace![streetKey] = {})
        const byAct = byCat[catKey] ?? (byCat[catKey] = {})
        byAct[actKey] = (byAct[actKey] ?? 0) + 1

        if (selection) {
          const selectionKey = [
            state.variantId,
            profile.archetypeId,
            resolveTableFormat(format.playerCount),
            state.phase,
            handCategory ?? 'unknown',
            `depth-${aggressionDepth}`,
          ].join(':')
          const trace = stats.selectionTrace![selectionKey] ?? (stats.selectionTrace![selectionKey] = {
            samples: 0,
            plausibleCandidates: 0,
            utilityGapTotal: 0,
            utilityGapSamples: 0,
            forcedSingleCandidate: 0,
          })
          trace.samples++
          trace.plausibleCandidates += selection.plausibleCandidateCount
          if (selection.utilityGap != null) {
            trace.utilityGapTotal += selection.utilityGap
            trace.utilityGapSamples++
          }
          if (selection.plausibleCandidateCount <= 1) trace.forcedSingleCandidate++
        }
      }

      // Postflop tracking
      if (state.phase !== 'preflop') {
        const activePlayers = state.players.filter(candidate => (
          candidate.status === 'active' || candidate.status === 'all-in'
        )).length
        stats.postflop.activeOpponentTotal += Math.max(0, activePlayers - 1)
        stats.postflop.activeOpponentSamples++

        if (state.communityCards.length >= 3) {
          for (const candidate of state.players) {
            if (candidate.status === 'active' || candidate.status === 'all-in') {
              flopSeenPlayers.add(candidate.id)
              showdownTracker.recordFlopSeen(
                candidate.id,
                candidate.id === pfa ? 'pfa' : 'non-pfa',
                Math.max(0, activePlayers - 1),
              )
              if (state.communityCards.length >= 4) turnSeenPlayers.add(candidate.id)
              if (state.communityCards.length >= 5) riverSeenPlayers.add(candidate.id)
            }
          }
        }

        if (metricDelta.cBetOpportunity) {
          const pos = positions.get(botId)
          if (pos) stats.positions[pos].cBetOpps++
          if (metricDelta.cBet && pos) {
            stats.positions[pos].cBets++
          }
        }

        if (metricDelta.foldToCBetOpportunity) {
          stats.postflop.foldToCBetOpps++
          if (metricDelta.foldToCBet) stats.postflop.foldToCBets++
          if (process.env.CALIB_TRACE === '1') {
            const depthKey = String(aggressionDepth)
            const depth = stats.postflop.foldToCBetByAggressionDepth[depthKey]
              ?? (stats.postflop.foldToCBetByAggressionDepth[depthKey] = { opportunities: 0, folds: 0 })
            depth.opportunities++
            if (metricDelta.foldToCBet) depth.folds++
            const categoryKey = handCategory ?? 'unknown'
            const category = stats.postflop.foldToCBetByCategory[categoryKey]
              ?? (stats.postflop.foldToCBetByCategory[categoryKey] = { opportunities: 0, folds: 0 })
            category.opportunities++
            if (metricDelta.foldToCBet) category.folds++
            const shape = stats.postflop.foldToCBetByHandShape[handShape]
              ?? (stats.postflop.foldToCBetByHandShape[handShape] = { opportunities: 0, folds: 0 })
            shape.opportunities++
            if (metricDelta.foldToCBet) shape.folds++
            const price = decisionMetrics?.toCallPotRatio ?? 0
            const priceKey = price < 0.25 ? '<25%' : price < 0.4 ? '25-40%' : price < 0.6 ? '40-60%' : '>=60%'
            const priceBand = stats.postflop.foldToCBetByPrice[priceKey]
              ?? (stats.postflop.foldToCBetByPrice[priceKey] = { opportunities: 0, folds: 0 })
            priceBand.opportunities++
            if (metricDelta.foldToCBet) priceBand.folds++
          }
        }

        // Turn C-Bet: the flop c-bettor can continue on an unled turn.
        if (metricDelta.turnCBetOpportunity) {
          stats.postflop.turnCBetOpps++
          if (handCategory) stats.postflop.turnCBetByCategory[handCategory].opportunities++
          if (metricDelta.turnCBet) {
            stats.postflop.turnCBets++
            if (handCategory) stats.postflop.turnCBetByCategory[handCategory].bets++
          }
        }

        // AF: postflop aggression
        const aggressionClass = metricDelta.aggressionClass
        if (aggressionClass === 'aggressive') {
          stats.postflop.betsAndRaises++
        }
        if (aggressionClass === 'call') {
          stats.postflop.calls++
        }
        const street = state.phase as 'flop' | 'turn' | 'river'
        const role = metricDelta.aggressionRole ?? 'non-pfa'
        const pressure = (state.bettingContext?.toCall ?? 0) > 0
          ? 'facing-bet'
          : 'open-action'
        if (aggressionClass === 'aggressive') {
          stats.postflop.aggressionByStreet[street].aggressive++
          stats.postflop.aggressionByRole[role].aggressive++
          stats.postflop.aggressionByPressure[pressure].aggressive++
        } else if (aggressionClass === 'call') {
          stats.postflop.aggressionByStreet[street].calls++
          stats.postflop.aggressionByRole[role].calls++
          stats.postflop.aggressionByPressure[pressure].calls++
        }
      }

      state = game.getPublicState()
    }

    stats.vpipHands += metricAccumulator.vpipPlayers.size
    stats.pfrHands += metricAccumulator.pfrPlayers.size
    stats.threeBets += metricAccumulator.threeBetPlayers.size
    stats.threeBetOpportunities += metricAccumulator.threeBetOpportunityPlayers.size

    for (const playerId of metricAccumulator.vpipPlayers) {
      const position = positions.get(playerId)
      if (position) stats.positions[position].vpipHands++
    }
    for (const playerId of metricAccumulator.pfrPlayers) {
      const position = positions.get(playerId)
      if (position) stats.positions[position].pfrHands++
    }

    // C-Bet opportunities: last preflop aggressor could open flop betting.

    // Showdown tracking: hand reached showdown
    const results = game.getLastHandResults()
    const history = game.getPublicHandHistory()
    if (stats.handHistoryDigests) {
      stats.handHistoryDigests.push(createHash('sha256').update(JSON.stringify(history)).digest('hex'))
    }
    for (const [botId, botState] of botStates) {
      observeOpponentHistory(
        botId,
        botState,
        history,
        observationCursors.get(botId)!,
        profile.archetypeId,
      )
    }
    const revealedPlayerIds = history
      .filter((event): event is Extract<(typeof history)[number], { type: 'CardsRevealed' }> => event.type === 'CardsRevealed')
      .map(event => event.playerId)
    const showdown = summarizeShowdown(flopSeenPlayers, revealedPlayerIds)
    stats.showdownDiagnostics.recordHand(showdownTracker.summarize(revealedPlayerIds, pfa))
    stats.postflop.handsSeenFlop += showdown.handsSeenFlop
    stats.postflop.wentToShowdown += showdown.wentToShowdown
    const reachedTurn = history.some(event => event.type === 'CommunityCardDealt' && event.phase === 'turn')
    const reachedRiver = history.some(event => event.type === 'CommunityCardDealt' && event.phase === 'river')
    if (reachedTurn) {
      for (const playerId of revealedPlayerIds) turnSeenPlayers.add(playerId)
    }
    if (reachedRiver) {
      for (const playerId of revealedPlayerIds) riverSeenPlayers.add(playerId)
    }
    stats.postflop.handsSeenTurn += turnSeenPlayers.size
    stats.postflop.handsSeenRiver += riverSeenPlayers.size
    if (showdown.wentToShowdown > 0) {
      stats.postflop.wonAtShowdown += new Set(
        results.filter(result => result.amount > 0).map(result => result.playerId),
      ).size
    }
    if (onProgress && (handNumber + 1 === numHands || Date.now() - lastProgressAt >= 10_000)) {
      onProgress(handNumber + 1)
      lastProgressAt = Date.now()
    }
  }

  stats.durationMs = Date.now() - startedAt
  return stats
}

function getPosition(state: Readonly<PublicGameState>, playerId: string): Position {
  const players = state.players.filter(player => player.status !== 'waiting')
  const playerIndex = players.findIndex(player => player.id === playerId)
  const dealer = state.players[state.dealerIndex]
  const dealerIndex = players.findIndex(player => player.id === dealer?.id)
  if (playerIndex < 0 || dealerIndex < 0) return 'middle'

  const playerCount = players.length
  const positionsFromDealer = (playerIndex - dealerIndex + playerCount) % playerCount
  return getPositionCategory(positionsFromDealer, playerCount)
}

let structurallyFailed = false
const regressionEntries: CalibrationRunEntry[] = []
const actionTraceEntries: { variant: string; archetype: string; format: string; hands: string[] }[] = []
const selectedProfiles = CALIBRATION_PROFILES.filter(
  profile => !CALIB_PROFILE || profile.archetypeId === CALIB_PROFILE || profile.name.toLowerCase().includes(CALIB_PROFILE),
)
const cellCount = selectedProfiles.reduce((count, profile) => count + profile.formats.filter(
  format => !CALIB_FORMAT || format.name.toLowerCase().includes(CALIB_FORMAT),
).length, 0)
let cellIndex = 0
console.log(`\n=== CPCdigital Calibration — ${CALIB_VARIANT === 'omaha-high' ? 'Omaha High (PLO)' : 'Texas Hold\'em (NLHE)'} · metric schema v${CALIBRATION_METRIC_SCHEMA_VERSION} ===`)
for (const profile of selectedProfiles) {
  console.log(`\n${profile.name} simulation · ${HANDS_PER_FORMAT.toLocaleString('en-US')} hands per format`)
  for (const format of profile.formats.filter(
    format => !CALIB_FORMAT || format.name.toLowerCase().includes(CALIB_FORMAT),
  )) {
    cellIndex++
    const stats = simulateFormat(profile, format, HANDS_PER_FORMAT, PRINT_CALIBRATION_PROGRESS
      ? completedHands => console.error(
        `[calibration] Cell ${cellIndex}/${cellCount} · ${profile.name} / ${format.name}: ${completedHands.toLocaleString('en-US')}/${HANDS_PER_FORMAT.toLocaleString('en-US')} hands (${Math.round(completedHands / HANDS_PER_FORMAT * 100)}%)`,
      )
      : undefined)
    const regressionEntry = createRegressionEntry(profile, format, stats, CALIB_VARIANT)
    if (PRINT_CALIBRATION_ACTION_TRACE) {
      actionTraceEntries.push({
        variant: regressionEntry.variant,
        archetype: regressionEntry.archetype,
        format: regressionEntry.format,
        hands: stats.handHistoryDigests ?? [],
      })
    }
    // Test-only CLI hook: verify that a real process exits nonzero on structural failures.
    if (process.env.NODE_ENV === 'test' && process.env.CALIB_TEST_INJECT_STRUCTURAL === '1') {
      regressionEntry.invariants.invalidActions++
    }
    regressionEntries.push(regressionEntry)
    if (printStats(format, stats, regressionEntry, { detail: PRINT_CALIBRATION_DETAIL, wtsdDetail: PRINT_WTSD_DETAIL }).structuralViolations.length > 0) structurallyFailed = true
  }
}

if (PRINT_CALIBRATION_SNAPSHOT) {
  const snapshot: CalibrationRunSnapshot = {
    metricSchemaVersion: CALIBRATION_METRIC_SCHEMA_VERSION,
    handsPerFormat: HANDS_PER_FORMAT,
    seedSalt: SEED_SALT,
    entries: regressionEntries,
  }
  console.log(`${CALIBRATION_SNAPSHOT_MARKER}${JSON.stringify(snapshot)}`)
}

if (PRINT_CALIBRATION_ACTION_TRACE) {
  console.log(`${CALIBRATION_ACTION_TRACE_MARKER}${JSON.stringify({
    schemaVersion: 1,
    handsPerFormat: HANDS_PER_FORMAT,
    entries: actionTraceEntries,
  })}`)
}

if (structurallyFailed) throw new Error('Bot calibration has structural violations')
