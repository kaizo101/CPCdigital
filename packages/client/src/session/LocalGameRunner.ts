import {
  createSeededRandom,
  secureRandom,
  PokerGame,
  TEXAS_HOLDEM,
  OMAHA_HIGH,
  type RandomSource,
} from '@cpc/poker-engine'
import type {
  Player,
  PlayerAction,
  PublicGameState,
  Card,
  TableOptions,
  HandResult,
  HandEvent,
} from '@cpc/shared'
import {
  createSessionStats,
  recordHand,
  exportSessionLog,
  type SessionStatsData,
} from './session-stats'
import {
  createBotStateFromIdentity,
  decideBotDecision,
  recordHandResult,
  resetHandMemory,
  updateMentalState,
} from '../bot-tag'
import type { BotState, MentalEvent } from '../bot-tag'
import { getPlayerActionLabel, type PlayerActionLabel } from '../action-display'
import { createBotContext } from '../bot-context'
import { assessDecisionComplexity } from '../bot-decision-complexity'
import type { DecisionComplexity } from '../bot-decision-complexity'
import type { BotContext } from '../bot-context'
import type { BotDecision } from '../bot-tag'
import type { BotDebugDecision } from '../bot-debug'
import { getRunoutRevealStages, getRunoutStageDelay } from '../community-runout'
import { getBotArchetype } from '../bot-archetypes'
import {
  loadPersistentRoster,
  recordSession,
  selectReturningSessionIdentities,
  type SessionLogEntry,
} from '../bot-roster-store'
import type {
  BotIdentity,
} from '../bot-identities'
import { DEFAULT_BOT_ROSTER } from '../bot-identities'
import { habitIdsToActiveHabits } from '../bot-habits'
import type { ActiveHabit } from '../bot-habits'
import type { BotArchetypeId } from '../bot-archetypes'
import { observeOpponentHistory } from '../bot-opponent-observation'

function identityArchetypeId(botState: BotState): BotArchetypeId {
  const name = botState.personality.archetype.name
  if (name === 'Nit') return 'nit'
  if (name === 'LAG') return 'lag'
  if (name === 'Calling Station') return 'calling-station'
  return 'tag'
}
import type {
  CompactDecisionSnapshot,
  SessionDebugExportV4,
  SessionHistoryEvent,
} from './session-debug-record'
import {
  compactBotDebugDecisionV4,
} from './session-debug-record'
import type { DisplayCurrency } from '../utils/format'
import {
  appendHandReplayToArchive,
  loadHandReplayArchive,
  MAX_ARCHIVED_HANDS,
} from './hand-replay'
import type { HandReplay } from './hand-replay'
import { buildRunnerReplay, createBotDebugProfile, createRunnerDebugExport } from './runner-recording'
import { RunnerHistoryRecorder } from './runner-history'
import { RunnerBotTiming } from './runner-bot-timing'
import { BotRebuyManager } from './bot-rebuy-manager'
import type { RebuyRequestStatus } from './bot-rebuy-manager'
import {
  captureTimestamp,
  createSessionId,
  type CapturedTimestamp,
} from './session-export-metadata'

export type { SessionDecisionSnapshot, SessionHistoryEvent } from './session-debug-record'

export type Listener = () => void

export const SHOWDOWN_DISPLAY_MS = 6000
const UNCONTESTED_RESULT_DISPLAY_MS = 3000
export const BOT_DEBUG_DECISION_LIMIT = 50

export function retainRecentBotDebugDecision(
  decisions: BotDebugDecision[],
  decision: BotDebugDecision,
): void {
  decisions.push(decision)
  if (decisions.length > BOT_DEBUG_DECISION_LIMIT) decisions.splice(
    0,
    decisions.length - BOT_DEBUG_DECISION_LIMIT,
  )
}

export interface LocalGameState {
  gameState: PublicGameState | null
  myCards: Card[] | null
  lastResults: HandResult[] | null
  isMyTurn: boolean
  playerAvatarKeys: Readonly<Record<string, string>>
  playerActionLabels: Readonly<Record<string, PlayerActionLabel>>
  showdownCards: Readonly<Record<string, Card[]>>
  sessionHistory: readonly SessionHistoryEvent[]
  pendingRebuyPlayerIds: readonly string[]
  handReplays: readonly HandReplay[]
  archivedHandReplays: readonly HandReplay[]
  sessionStats: Readonly<SessionStatsData>
}

export class LocalGameRunner {
  private game: PokerGame | null = null
  private players: Player[] = []
  private heroId: string = 'hero'
  private botIds: Set<string> = new Set()
  private botStates: Map<string, BotState> = new Map()
  private botIdentities: Map<string, BotIdentity> = new Map()
  private botHabits: Map<string, ActiveHabit[]> = new Map()
  private observedEventCountByBot = new Map<string, number>()
  private observedVpipPlayersByBot = new Map<string, Set<string>>()
  private listeners: Set<Listener> = new Set()
  private botTiming = new RunnerBotTiming()
  private autoStartTimer: ReturnType<typeof setTimeout> | null = null
  private runoutTimer: ReturnType<typeof setTimeout> | null = null
  private _lastResults: HandResult[] | null = null
  private playerActionLabels: Record<string, PlayerActionLabel> = {}
  private showdownCards: Record<string, Card[]> = {}
  private historyRecorder = new RunnerHistoryRecorder()
  private sessionStats: SessionStatsData = createSessionStats('texas-holdem', 20)
  private botDebugDecisions: BotDebugDecision[] = []
  private currentHandBotDebugDecisions: BotDebugDecision[] = []
  private nextBotDebugSequence = 1
  private rebuyManager: BotRebuyManager = new BotRebuyManager(
    null, [], new Set(), new Map(), new Map(), new Map(), new Map(), new Map(), new Map(), 0, true,
  )
  private handReplays: HandReplay[] = []
  private archivedHandReplays: HandReplay[] = []
  private memoryArchivedHandReplays: HandReplay[] = []
  private memorySessionLog: SessionLogEntry[] = []
  private persistLocalHistory = true
  private playerNames = new Map<string, string>()
  private runoutStartCardCount: number | null = null
  private visibleCommunityCardCount: number | null = null
  private currentHandNumber = 0
  private processedHandEndNumber = 0
  private botRandom: RandomSource = Math.random
  private identityRandom: RandomSource = Math.random
  private timingRandom: RandomSource = Math.random
  private sessionOptions: TableOptions | null = null
  private sessionStartedAt: string | null = null
  private sessionId: string | null = null
  private sessionTimeZone: string | null = null
  private sessionUtcOffsetMinutes: number | null = null
  private currentHandStartedAt: CapturedTimestamp | null = null

  get state(): LocalGameState {
    if (!this.game) {
      return {
        gameState: null,
        myCards: null,
        lastResults: this._lastResults,
        isMyTurn: false,
        playerAvatarKeys: {},
        playerActionLabels: {},
        showdownCards: {},
        sessionHistory: [...this.historyRecorder.sessionHistory],
        pendingRebuyPlayerIds: [...this.rebuyManager.pendingRebuyPlayerIds],
        handReplays: [...this.handReplays],
        archivedHandReplays: [...this.archivedHandReplays],
        sessionStats: this.sessionStats,
      }
    }
    const playerView = this.game.getPlayerView(this.heroId)
    const sourceGameState = playerView.state
    const gs = this.visibleCommunityCardCount == null
      ? sourceGameState
      : {
          ...sourceGameState,
          communityCards: sourceGameState.communityCards.slice(0, this.visibleCommunityCardCount),
        }
    return {
      gameState: gs,
      myCards: playerView.ownCards,
      lastResults: this._lastResults,
      isMyTurn: gs.currentPlayerId === this.heroId,
      playerAvatarKeys: Object.fromEntries(
        [...this.botIdentities].map(([playerId, identity]) => [playerId, identity.avatarKey]),
      ),
      playerActionLabels: { ...this.playerActionLabels },
      showdownCards: { ...this.showdownCards },
      sessionHistory: [...this.historyRecorder.sessionHistory],
      pendingRebuyPlayerIds: [...this.rebuyManager.pendingRebuyPlayerIds],
      handReplays: [...this.handReplays],
      archivedHandReplays: [...this.archivedHandReplays],
      sessionStats: this.sessionStats,
    }
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Private debug/analysis data; deliberately excluded from public UI state. */
  getPrivateDecisionSnapshots(): readonly CompactDecisionSnapshot[] {
    return [...this.historyRecorder.decisionSnapshots]
  }

  /** Private local-only bot analysis; never included in public game state. */
  getBotDebugDecisions(): readonly BotDebugDecision[] {
    return this.botDebugDecisions.slice(-50)
  }

  getSessionId(): string | null {
    return this.sessionId
  }

  createSessionDebugRecord(appVersion: string, displayCurrency: DisplayCurrency): SessionDebugExportV4 {
    return createRunnerDebugExport({
      appVersion,
      displayCurrency,
      sessionOptions: this.sessionOptions,
      sessionStartedAt: this.sessionStartedAt,
      sessionId: this.sessionId,
      sessionTimeZone: this.sessionTimeZone,
      sessionUtcOffsetMinutes: this.sessionUtcOffsetMinutes,
      currentHandNumber: this.currentHandNumber,
      players: this.players,
      game: this.game,
      lastResults: this._lastResults,
      pendingRebuyPlayerIds: this.rebuyManager.pendingRebuyPlayerIds,
      botStates: this.botStates,
      botIdentities: this.botIdentities,
      rebuysUsed: this.rebuyManager.rebuysUsed,
      hands: this.historyRecorder.debugHands,
    })
  }

  private notify(): void {
    for (const l of this.listeners) l()
  }

  exportSessionLog(): string {
    return exportSessionLog(this.sessionStats, this.handReplays)
  }

  setupTable(
    options: TableOptions,
    botCount: number,
    rebuyEnabled = true,
    variantId = 'texas-holdem',
    persistLocalHistory = true,
  ): Player[] {
    this.cleanup()
    this.persistLocalHistory = persistLocalHistory

    if (!Number.isFinite(options.smallBlind) || options.smallBlind <= 0) throw new Error('Small blind must be positive')
    if (!Number.isFinite(options.bigBlind) || options.bigBlind <= 0) throw new Error('Big blind must be positive')
    if (options.smallBlind > options.bigBlind) throw new Error('Small blind cannot exceed big blind')
    if (!Number.isFinite(options.startingChips) || options.startingChips < options.bigBlind) {
      throw new Error('Starting chips must cover at least one big blind')
    }
    if (!Number.isInteger(options.maxPlayers) || options.maxPlayers < 2 || options.maxPlayers > 9) {
      throw new Error('Max players must be an integer from 2 to 9')
    }
    const effectiveBotCount = Math.min(
      Math.max(1, Math.floor(botCount)),
      options.maxPlayers - 1,
    )
    const seedNamespace = options.seed === undefined
      ? null
      : `${typeof options.seed}:${String(options.seed)}`
    this.botRandom = seedNamespace === null
      ? Math.random
      : createSeededRandom(`${seedNamespace}:bots`)
    this.identityRandom = seedNamespace === null
      ? Math.random
      : createSeededRandom(`${seedNamespace}:identities`)
    this.timingRandom = seedNamespace === null
      ? Math.random
      : createSeededRandom(`${seedNamespace}:timing`)

    const hero: Player = {
      id: this.heroId,
      name: 'You',
      role: 'admin',
      chips: options.startingChips,
      seatIndex: 0,
      isConnected: true,
      isSittingOut: false,
      status: 'waiting',
      roundBet: 0,
    }

    this.players = [hero]
    this.botIds.clear()
    this.botStates.clear()
    this.botIdentities.clear()
    this.botHabits.clear()
    this.observedEventCountByBot.clear()
    this.observedVpipPlayersByBot.clear()
    this.playerActionLabels = {}
    this.historyRecorder.resetSession()
    this.botDebugDecisions = []
    this.currentHandBotDebugDecisions = []
    this.nextBotDebugSequence = 1
    this.handReplays = []
    this.archivedHandReplays = persistLocalHistory
      ? loadHandReplayArchive()
      : [...this.memoryArchivedHandReplays]
    this.playerNames.clear()
    this.playerNames.set(this.heroId, 'You')
    this.runoutStartCardCount = null
    this.visibleCommunityCardCount = null
    this.currentHandNumber = 0
    this.processedHandEndNumber = 0
    this.sessionOptions = { ...options }
    const sessionTimestamp = captureTimestamp()
    this.sessionStartedAt = sessionTimestamp.iso
    this.sessionId = createSessionId(sessionTimestamp.iso)
    this.sessionTimeZone = sessionTimestamp.timeZone
    this.sessionUtcOffsetMinutes = sessionTimestamp.utcOffsetMinutes
    this.currentHandStartedAt = null

    const { roster, sessionLog } = persistLocalHistory
      ? loadPersistentRoster()
      : { roster: DEFAULT_BOT_ROSTER, sessionLog: this.memorySessionLog }
    const sessionIdentities = selectReturningSessionIdentities(
      roster,
      effectiveBotCount,
      sessionLog,
      this.identityRandom,
    )
    const identityIds: string[] = []
    for (let i = 0; i < effectiveBotCount; i++) {
      const botId = `bot-${i}`
      this.botIds.add(botId)
      const identity = sessionIdentities[i]
      const archetype = getBotArchetype(identity.archetypeId)
      const sessionRandom = seedNamespace === null
        ? Math.random
        : createSeededRandom(`${seedNamespace}:session:${identity.id}`)
      this.botIdentities.set(botId, identity)
      this.botStates.set(botId, createBotStateFromIdentity(identity, archetype, sessionRandom))
      this.botHabits.set(botId, habitIdsToActiveHabits(identity.identitySeed, identity.habitIds))
      identityIds.push(identity.id)
      this.playerNames.set(botId, identity.name)
      const bot: Player = {
        id: botId,
        name: identity.name,
        role: 'player',
        chips: options.startingChips,
        seatIndex: i + 1,
        isConnected: true,
        isSittingOut: false,
        status: 'waiting',
        roundBet: 0,
      }
      this.players.push(bot)
    }

    if (persistLocalHistory) {
      recordSession(identityIds)
    } else {
      this.memorySessionLog = [
        ...this.memorySessionLog,
        { sessionStartedAt: this.sessionStartedAt, identityIds },
      ].slice(-50)
    }

    const variant = variantId === 'omaha-high' ? OMAHA_HIGH : TEXAS_HOLDEM

    this.sessionStats = createSessionStats(variantId, options.bigBlind)
    this.sessionStats.heroPrevChips = options.startingChips

    const dealerRandom = seedNamespace === null
      ? secureRandom
      : createSeededRandom(`${seedNamespace}:dealer`)
    this.game = new PokerGame(this.players, {
      bigBlind: options.bigBlind,
      smallBlind: options.smallBlind,
      variant,
      initialDealerIndex: Math.floor(dealerRandom() * this.players.length),
      ...(seedNamespace === null ? {} : { seed: `${seedNamespace}:deck` }),
    })

    this.rebuyManager = new BotRebuyManager(
      this.game,
      this.players,
      this.botIds,
      this.botIdentities,
      this.botStates,
      this.botHabits,
      this.observedEventCountByBot,
      this.observedVpipPlayersByBot,
      this.playerNames,
      options.startingChips,
      rebuyEnabled,
      () => this.notify(),
      this.identityRandom,
      roster,
    )

    this.notify()
    return this.players
  }

  startHand(): void {
    if (!this.game) return
    if (this.game.getPublicState().phase !== 'waiting') return

    const heroChipsBeforePendingRebuy = this.players.find(player => player.id === this.heroId)?.chips
    this.rebuyManager.applyPendingRebuys()
    const heroChipsAfterPendingRebuy = this.players.find(player => player.id === this.heroId)?.chips
    if (
      heroChipsBeforePendingRebuy != null
      && heroChipsAfterPendingRebuy != null
      && heroChipsAfterPendingRebuy > heroChipsBeforePendingRebuy
    ) {
      this.sessionStats.heroPrevChips = heroChipsAfterPendingRebuy
    }

    const eligible = this.players.filter(p => p.chips > 0 && !p.isSittingOut)
    if (eligible.length < 2) {
      if (this.rebuyManager.rebuyEnabled && this.rebuyManager.leftTableBots.size > 0) {
        // Force immediate replacement so the table doesn't die
        this.rebuyManager.processReplacements(this.currentHandNumber)
        this.syncChips()
      }
      const retry = this.players.filter(p => p.chips > 0 && !p.isSittingOut)
      if (retry.length < 2) {
        // Hero busted and hasn't rebought yet — wait and retry
        const heroBusted = !this.players.find(p => p.id === this.heroId && p.chips > 0)
        if (heroBusted) {
          this.notify()
          if (this.autoStartTimer) clearTimeout(this.autoStartTimer)
          this.autoStartTimer = setTimeout(() => this.startHand(), 2000)
        }
        return
      }
    }

    this._lastResults = null
    this.runoutStartCardCount = null
    this.visibleCommunityCardCount = null
    this.playerActionLabels = {}
    this.showdownCards = {}
    this.observedEventCountByBot.clear()
    this.observedVpipPlayersByBot.clear()

    for (const botState of this.botStates.values()) {
      resetHandMemory(botState.memory)
    }

    for (const p of this.players) {
      if (p.chips > 0 && !p.isSittingOut) {
        this.game.setPlayerChips(p.id, p.chips)
        this.game.setPlayerSittingOut(p.id, false)
      } else {
        this.game.setPlayerSittingOut(p.id, true)
      }
    }

    this.currentHandNumber++
    this.historyRecorder.prepareHand()
    this.currentHandBotDebugDecisions = []
    this.currentHandStartedAt = captureTimestamp()
    this.game.startHand()
    this.historyRecorder.startHand(
      this.currentHandNumber,
      Object.fromEntries(
        this.players
          .filter(player => player.chips > 0 && !player.isSittingOut)
          .map(player => [player.id, [...(this.game?.getPlayerView(player.id).ownCards ?? [])]]),
      ),
    )
    this.captureSessionHistory()
    this.notify()
    this.scheduleBotAction()
  }

  playerAction(action: PlayerAction): void {
    if (!this.game) return
    try {
      this.applyAction(this.heroId, action)
      this.syncChips()
      this.notify()
      this.scheduleBotAction()
      this.checkHandEnd()
    } catch (err) {
      console.error('[LocalGameRunner] action failed:', (err as Error).message)
    }
  }

  private scheduleBotAction(): void {
    this.botTiming.cancelPending()

    if (!this.game) return
    const gs = this.game.getPublicState()
    if (gs.phase === 'waiting' || gs.phase === 'showdown') return
    if (!gs.currentPlayerId || !this.botIds.has(gs.currentPlayerId)) return

    const decisionStartedAt = this.botTiming.now()
    const botView = this.game.getPlayerView(gs.currentPlayerId)
    const currentGs = botView.state
    if (currentGs.currentPlayerId !== gs.currentPlayerId) return

    const botId = gs.currentPlayerId
    const holeCards = botView.ownCards
    const botState = this.botStates.get(botId)
    if (!holeCards || !botState) return

    this.updateOpponentReads(botId, botState)

    let action: PlayerAction
    let botContext: BotContext
    let decision: BotDecision
    let complexity: DecisionComplexity
    try {
      botContext = createBotContext(botId, botView, this.game.getPublicHandHistory(), identityArchetypeId(botState))
      decision = decideBotDecision(botContext, botState, this.botRandom, this.botHabits.get(botId))
      action = decision.action
      complexity = assessDecisionComplexity(botContext, decision.decisionResult)
    } catch (err) {
      console.error('[LocalGameRunner] bot decision failed:', (err as Error).message)
      this.game.forceFold(botId)
      this.captureSessionHistory()
      this.captureDecisionSnapshots()
      this.syncChips()
      this.notify()
      this.scheduleBotAction()
      this.checkHandEnd()
      return
    }

    const timing = this.botTiming.plan(
      this.timingRandom,
      complexity,
      botContext.publicState.variantId,
      decisionStartedAt,
    )
    const debugDecision: BotDebugDecision = {
      sequence: this.nextBotDebugSequence++,
      handNumber: this.currentHandNumber,
      playerId: botId,
      playerName: currentGs.players.find(player => player.id === botId)?.name ?? botId,
      profile: createBotDebugProfile(botState),
      context: botContext,
      evaluation: decision.evaluation,
      metrics: decision.metrics,
      decision: decision.decisionResult,
      complexity,
      timing,
    }
    retainRecentBotDebugDecision(this.botDebugDecisions, debugDecision)
    this.currentHandBotDebugDecisions.push(debugDecision)
    this.historyRecorder.recordBotDecision(compactBotDebugDecisionV4(debugDecision))
    this.notify()
    this.botTiming.schedule(timing.remainingDelayMs, () => {
      if (!this.game) return
      if (this.game.getPublicState().currentPlayerId !== botId) return
      try {
        this.applyAction(botId, action)
        this.syncChips()
        this.notify()
        this.scheduleBotAction()
        this.checkHandEnd()
      } catch (err) {
        console.error('[LocalGameRunner] bot action failed:', (err as Error).message)
        this.game.forceFold(botId)
        this.captureSessionHistory()
        this.captureDecisionSnapshots()
        this.syncChips()
        this.notify()
        this.scheduleBotAction()
        this.checkHandEnd()
      }
    })
  }

  private applyAction(playerId: string, action: PlayerAction): void {
    if (!this.game) return

    const stateBeforeAction = this.game.getPublicState()
    const phaseBeforeAction = stateBeforeAction.phase
    const label = getPlayerActionLabel(action, this.game.getPublicState().currentBet)
    this.game.applyAction(playerId, action)
    this.captureSessionHistory()
    this.captureDecisionSnapshots()
    const phaseAfterAction = this.game.getPublicState().phase
    const stateAfterAction = this.game.getPublicState()
    if (
      stateAfterAction.phase === 'waiting'
      && stateAfterAction.communityCards.length > stateBeforeAction.communityCards.length
    ) {
      this.runoutStartCardCount = stateBeforeAction.communityCards.length
      this.visibleCommunityCardCount = stateBeforeAction.communityCards.length
    }

    if (phaseAfterAction !== phaseBeforeAction) {
      this.playerActionLabels = {}
      return
    }

    if (label) this.playerActionLabels[playerId] = label
    else delete this.playerActionLabels[playerId]
  }

  private updateOpponentReads(botId: string, botState: BotState): void {
    const history = this.game?.getPublicHandHistory() ?? []
    const archetypeId = identityArchetypeId(botState)
    const observedVpipPlayers = this.observedVpipPlayersByBot.get(botId) ?? new Set<string>()
    this.observedVpipPlayersByBot.set(botId, observedVpipPlayers)
    const cursor = {
      eventCount: this.observedEventCountByBot.get(botId) ?? 0,
      vpipPlayers: observedVpipPlayers,
    }
    observeOpponentHistory(botId, botState, history, cursor, archetypeId)
    this.observedEventCountByBot.set(botId, cursor.eventCount)
  }

  private checkHandEnd(): void {
    if (!this.game) return
    const gs = this.game.getPublicState()
    if (gs.phase !== 'waiting') return
    if (this.processedHandEndNumber === this.currentHandNumber) return
    this.processedHandEndNumber = this.currentHandNumber

    const results = this.game.getLastHandResults()
    this.showdownCards = { ...this.game.getRevealedCards() }
    const bigBlind = this.game?.getPublicState().bigBlind ?? 20

    recordHand(
      this.sessionStats,
      this.heroId,
      gs.players.find(player => player.id === this.heroId)?.chips ?? 0,
      this.game.getPublicHandHistory(),
    )

    const revealStages = this.runoutStartCardCount == null
      ? []
      : getRunoutRevealStages(this.runoutStartCardCount, gs.communityCards.length)
    const savedState = revealStages.length > 0
      ? new Map(this.players.map(p => [p.id, { chips: p.chips, isSittingOut: p.isSittingOut }]))
      : null

    // Folded bots still observe actions that happened after their final decision.
    for (const [botId, botState] of this.botStates) {
      this.updateOpponentReads(botId, botState)
    }

    // Update mental state for all bots based on their actual net result.
    for (const [botId, botState] of this.botStates) {
      const event = detectMentalEventFromHand(
        botId,
        results,
        bigBlind,
        this.game.getPublicHandHistory(),
      )
      recordHandResult(
        botState.memory,
        results.some(result => result.playerId === botId && result.amount > 0),
      )
      if (event) {
        updateMentalState(botState.mentalState, botState.personality, event, bigBlind)
      }
    }

    try {
      this.captureHandReplay(gs)
      if (this.rebuyManager.rebuyEnabled) {
        this.rebuyManager.processAutoRebuys()
        this.rebuyManager.processCashOuts(this.currentHandNumber)
        this.rebuyManager.processReplacements(this.currentHandNumber)
      }
    } catch (err) {
      console.error('[LocalGameRunner] post-hand processing failed:', (err as Error).message)
    }

    const resultDisplayMs = Object.keys(this.showdownCards).length > 0
      ? SHOWDOWN_DISPLAY_MS
      : UNCONTESTED_RESULT_DISPLAY_MS

    if (revealStages.length > 0 && savedState) {
      this._lastResults = null
      this.notify()
      this.revealRunoutStages(
        revealStages,
        0,
        results,
        resultDisplayMs,
        getRunoutStageDelay(this.runoutStartCardCount ?? 0),
        savedState,
      )
      return
    }

    this.finishHandPresentation(results, resultDisplayMs)
  }

  private revealRunoutStages(
    stages: readonly number[],
    stageIndex: number,
    results: HandResult[],
    resultDisplayMs: number,
    stageDelayMs: number,
    savedState: Map<string, { chips: number; isSittingOut: boolean }>,
  ): void {
    if (this.runoutTimer) clearTimeout(this.runoutTimer)
    this.runoutTimer = setTimeout(() => {
      this.runoutTimer = null
      for (const [id, state] of savedState) {
        const p = this.players.find(pl => pl.id === id)
        if (p) { p.chips = state.chips; p.isSittingOut = state.isSittingOut }
      }
      this.visibleCommunityCardCount = stages[stageIndex]
      this.notify()

      if (stageIndex + 1 < stages.length) {
        this.revealRunoutStages(stages, stageIndex + 1, results, resultDisplayMs, stageDelayMs, savedState)
        return
      }

      this.finishHandPresentation(results, resultDisplayMs)
    }, stageDelayMs)
  }

  private finishHandPresentation(results: HandResult[], resultDisplayMs: number): void {
    this.visibleCommunityCardCount = null
    this.runoutStartCardCount = null
    this._lastResults = results
    this.syncChips()

    this.notify()

    if (this.autoStartTimer) clearTimeout(this.autoStartTimer)
    this.autoStartTimer = setTimeout(() => {
      this.startHand()
    }, resultDisplayMs)
  }

  private syncChips(): void {
    if (!this.game) return
    const gs = this.game.getPublicState()
    for (const p of this.players) {
      const updated = gs.players.find(gp => gp.id === p.id)
      if (updated) {
        p.chips = updated.chips
        p.isSittingOut = updated.isSittingOut
      }
    }
  }

  private captureHandReplay(gs: PublicGameState): void {
    if (!this.game || this.currentHandNumber <= 0) return
    // Only capture once per hand
    if (this.handReplays.length > 0 && this.handReplays[this.handReplays.length - 1]?.handNumber === this.currentHandNumber) return
    const replay = buildRunnerReplay({
      game: this.game,
      heroId: this.heroId,
      handNumber: this.currentHandNumber,
      botDecisions: this.currentHandBotDebugDecisions,
      playerNames: this.playerNames,
      metadata: {
        sessionId: this.sessionId ?? undefined,
        sessionStartedAt: this.sessionStartedAt ?? undefined,
        sessionTimeZone: this.sessionTimeZone ?? undefined,
        sessionUtcOffsetMinutes: this.sessionUtcOffsetMinutes ?? undefined,
        startedAt: this.currentHandStartedAt?.iso,
        timeZone: this.currentHandStartedAt?.timeZone,
        utcOffsetMinutes: this.currentHandStartedAt?.utcOffsetMinutes,
      },
    })
    if (replay) {
      this.handReplays.push(replay)
      this.archivedHandReplays = this.persistLocalHistory
        ? appendHandReplayToArchive(replay)
        : [...this.memoryArchivedHandReplays, replay].slice(-MAX_ARCHIVED_HANDS)
      if (!this.persistLocalHistory) this.memoryArchivedHandReplays = this.archivedHandReplays
    }
  }

  private captureSessionHistory(): void {
    this.historyRecorder.captureSessionHistory(this.game, this.currentHandNumber)
  }

  private captureDecisionSnapshots(): void {
    this.historyRecorder.captureDecisionSnapshots(this.game, this.currentHandNumber)
  }

  requestRebuy(playerId: string): RebuyRequestStatus {
    const status = this.rebuyManager.requestRebuy(playerId)
    if (status === 'applied' && playerId === this.heroId) {
      const heroPlayer = this.players.find(p => p.id === this.heroId)
      if (heroPlayer) this.sessionStats.heroPrevChips = heroPlayer.chips
    }
    return status
  }

  cleanup(): void {
    this.botTiming.cancelPending()
    if (this.autoStartTimer) clearTimeout(this.autoStartTimer)
    if (this.runoutTimer) clearTimeout(this.runoutTimer)
    this.autoStartTimer = null
    this.runoutTimer = null
    this.game = null
    this.rebuyManager.setGame(null)
    this._lastResults = null
    this.showdownCards = {}
    this.historyRecorder.resetSession()
    this.botDebugDecisions = []
    this.currentHandBotDebugDecisions = []
    this.nextBotDebugSequence = 1
    this.rebuyManager.reset()
    this.runoutStartCardCount = null
    this.visibleCommunityCardCount = null
    this.currentHandNumber = 0
    this.processedHandEndNumber = 0
    this.botStates.clear()
    this.botIdentities.clear()
    this.botHabits.clear()
    this.observedEventCountByBot.clear()
    this.observedVpipPlayersByBot.clear()
    this.botRandom = Math.random
    this.identityRandom = Math.random
    this.timingRandom = Math.random
    this.sessionOptions = null
    this.sessionStartedAt = null
    this.sessionId = null
    this.sessionTimeZone = null
    this.sessionUtcOffsetMinutes = null
    this.currentHandStartedAt = null
  }

  setSittingOut(sittingOut: boolean): void {
    if (!this.game) return
    const gs = this.game.getPublicState()
    if (gs.phase !== 'waiting') return
    this.game.setPlayerSittingOut(this.heroId, sittingOut)
    const p = this.players.find(p => p.id === this.heroId)
    if (p) p.isSittingOut = sittingOut
    this.notify()
  }
}

export function detectMentalEventFromHand(
  botId: string,
  results: readonly HandResult[],
  bigBlind: number,
  history: readonly HandEvent[],
): MentalEvent | null {
  let invested = 0
  for (const event of history) {
    if ((event.type === 'BlindPosted' || event.type === 'PlayerActed') && event.playerId === botId) {
      invested += event.amount
    } else if (event.type === 'UncalledBetReturned' && event.playerId === botId) {
      invested -= event.amount
    }
  }

  const awarded = results
    .filter(result => result.playerId === botId)
    .reduce((sum, result) => sum + result.amount, 0)
  const net = awarded - invested
  if (Math.abs(net) < 0.005) return null

  const potBb = Math.abs(net) / Math.max(bigBlind, 0.01)
  if (net > 0) return { type: 'won-small-pot', potBb }

  const opponentId = results.find(result => result.playerId !== botId && result.amount > 0)?.playerId
  return potBb > 20
    ? { type: 'lost-big-pot', potBb, opponentId }
    : { type: 'lost-small-pot', potBb, opponentId }
}
