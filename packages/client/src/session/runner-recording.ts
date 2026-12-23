import type { PokerGame } from '@cpc/poker-engine'
import type { Card, HandResult, Player, PlayerAction, TableOptions } from '@cpc/shared'
import { getOpponentStats } from '../bot-tag'
import type { BotState } from '../bot-tag'
import type { BotDebugDecision, BotDebugProfile } from '../bot-debug'
import type { BotIdentity } from '../bot-identities'
import type { DisplayCurrency } from '../utils/format'
import { buildReplayFromSession, type HandReplay, type HandReplayMetadata } from './hand-replay'
import {
  SESSION_DEBUG_SCHEMA_VERSION_V4,
  createSessionDebugEncodingV4,
  type SessionDebugExportV4,
  type SessionDebugHandV4,
} from './session-debug-record'

interface RunnerDebugExportInput {
  appVersion: string
  displayCurrency: DisplayCurrency
  sessionOptions: TableOptions | null
  sessionStartedAt: string | null
  sessionId: string | null
  sessionTimeZone: string | null
  sessionUtcOffsetMinutes: number | null
  currentHandNumber: number
  players: readonly Player[]
  game: PokerGame | null
  lastResults: readonly HandResult[] | null
  pendingRebuyPlayerIds: Iterable<string>
  botStates: ReadonlyMap<string, BotState>
  botIdentities: ReadonlyMap<string, BotIdentity>
  rebuysUsed: ReadonlyMap<string, number>
  hands: readonly SessionDebugHandV4[]
}

/** Build the v4 export from runner-owned state without exposing private data to UI state. */
export function createRunnerDebugExport(input: RunnerDebugExportInput): SessionDebugExportV4 {
  if (!input.sessionOptions || !input.sessionStartedAt) {
    throw new Error('Cannot export a debug record before a session has started')
  }
  const exportedAt = new Date().toISOString()
  const hands = input.hands.map(hand => ({
    ...hand,
    events: [...hand.events],
    botDecisions: [...hand.botDecisions],
  }))

  const header: SessionDebugExportV4['header'] = {
    recordType: 'session',
    schema: 'cpcdigital.session-debug',
    schemaVersion: SESSION_DEBUG_SCHEMA_VERSION_V4,
    app: { name: 'CPCdigital', version: input.appVersion },
    exportedAt,
    session: {
      id: input.sessionId ?? undefined,
      startedAt: input.sessionStartedAt,
      timeZone: input.sessionTimeZone ?? undefined,
      utcOffsetMinutes: input.sessionUtcOffsetMinutes ?? undefined,
      currentHandNumber: input.currentHandNumber,
      displayCurrency: input.displayCurrency,
      config: { ...input.sessionOptions },
      players: input.players.map(player => ({ ...player })),
      currentGameState: input.game ? input.game.getPublicState() : null,
      lastResults: input.lastResults?.map(result => ({ ...result })) ?? null,
      pendingRebuyPlayerIds: [...input.pendingRebuyPlayerIds],
    },
    botProfiles: [...input.botStates.entries()].map(([playerId, botState]) => ({
      playerId,
      profile: createBotDebugProfile(botState),
    })),
    botIdentities: [...input.botIdentities.entries()].map(([playerId, identity]) => ({
      playerId,
      identity: {
        ...identity,
        rebuysRemaining: (identity.rebuyPolicy?.maxRebuys ?? 0) - (input.rebuysUsed.get(playerId) ?? 0),
      },
    })),
    encoding: createSessionDebugEncodingV4(),
  }
  return {
    header,
    hands,
    end: {
      recordType: 'end',
      handCount: hands.length,
      decisionCount: hands.reduce((sum, hand) => sum + hand.botDecisions.length, 0),
    },
  }
}

export function createBotDebugProfile(botState: BotState): BotDebugProfile {
  return {
    archetype: botState.personality.archetype.name,
    personality: {
      preflopLooseness: botState.personality.preflopLooseness,
      aggression: botState.personality.aggression,
      bluffFrequency: botState.personality.bluffFrequency,
      riskTolerance: botState.personality.riskTolerance,
      patience: botState.personality.patience,
    },
    skill: { ...botState.skill },
    mentalState: {
      tilt: botState.mentalState.tilt,
      confidence: botState.mentalState.confidence,
      patience: botState.mentalState.patience,
      momentum: botState.mentalState.momentum,
    },
    memory: {
      handsPlayed: botState.memory.handsPlayed,
      handsWon: botState.memory.handsWon,
      raisedPreflop: botState.memory.hand.raisedPreflop,
      lastAction: botState.memory.hand.lastAction,
      betFoldStreet: botState.memory.hand.betFoldStreet,
    },
    reads: [...botState.reads.opponents.values()].map(read => ({
      playerId: read.playerId,
      handsSampled: read.handsSampled,
      ...getOpponentStats(read),
    })),
  }
}

interface RunnerReplayInput {
  game: PokerGame
  heroId: string
  handNumber: number
  botDecisions: readonly BotDebugDecision[]
  playerNames: Map<string, string>
  metadata: HandReplayMetadata
}

/** Convert the completed engine hand to a replay; archive ownership stays in the runner. */
export function buildRunnerReplay(input: RunnerReplayInput): HandReplay | null {
  const handEvents = input.game.getPublicHandHistory()
  const holeCards: Record<string, Card[]> = {}
  const revealed = input.game.getRevealedCards()
  for (const id of Object.keys(revealed)) {
    holeCards[id] = revealed[id]
  }
  const heroView = input.game.getPlayerView(input.heroId)
  if (heroView.ownCards) {
    holeCards[input.heroId] = heroView.ownCards
  }
  for (const decision of input.botDecisions) {
    if (decision.context.ownCards) {
      holeCards[decision.playerId] = decision.context.ownCards
    }
  }

  const botInfos = input.botDecisions.map(decision => ({
    playerId: decision.playerId,
    playerName: decision.playerName,
    sequence: decision.sequence,
    phase: decision.context.publicState.phase,
    archetype: decision.profile.archetype,
    skill: decision.profile.skill.level,
    action: formatDecisionAction(decision.decision.action),
    handCategory: decision.evaluation.handAssessment.category,
    handProfile: formatHandProfile(decision),
    chosenCandidateId: decision.decision.chosenCandidateId,
    scores: decision.decision.allActions.map(action => ({
      candidateId: action.candidateId,
      action: formatDecisionAction(action.action),
      utility: action.utility,
    })),
    topContributions: (decision.decision.allActions.find(action => (
      action.candidateId === decision.decision.chosenCandidateId
    ))?.contributions ?? [])
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
      .slice(0, 5)
      .map(contribution => `${contribution.label}: ${formatSignedDiagnostic(contribution.value)}`),
  }))

  return buildReplayFromSession(
    input.handNumber,
    handEvents.map(event => ({ event })),
    holeCards,
    input.game.getLastHandResults(),
    input.playerNames,
    botInfos,
    input.metadata,
  )
}

function formatDecisionAction(action: PlayerAction): string {
  return action.type === 'raise' ? `raise ${action.amount.toFixed(2)}` : action.type
}

function formatSignedDiagnostic(value: number): string {
  const rounded = Number(value.toFixed(1))
  return `${rounded > 0 ? '+' : ''}${rounded}`
}

function formatHandProfile(debug: BotDebugDecision): string {
  const hand = debug.decision.perceivedHandAssessment
  const chosen = debug.decision.allActions.find(candidate => (
    candidate.candidateId === debug.decision.chosenCandidateId
  ))
  const nlhe = hand as typeof hand & {
    pairType?: string
    kickerStrength?: string
  }
  const drawNames: Record<string, string> = {
    'open-ended-straight-draw': 'OESD',
    gutshot: 'Gutshot',
    'nut-flush-draw': 'Nut Flush Draw',
    'flush-draw': 'Flush Draw',
    'combo-draw': 'Combo Draw',
  }
  const parts: string[] = [hand.category]
  if (hand.madeHandProfile?.name) parts.push(hand.madeHandProfile.name)
  if (nlhe.pairType) parts.push(`${nlhe.pairType} pair`)
  if (nlhe.kickerStrength) parts.push(`${nlhe.kickerStrength} kicker`)
  for (const draw of hand.drawTypes) parts.push(drawNames[draw] ?? draw)
  if (hand.cleanOuts > 0) parts.push(`${hand.cleanOuts} outs`)
  if (chosen?.intent) parts.push(chosen.intent)
  return parts.join(' · ')
}
