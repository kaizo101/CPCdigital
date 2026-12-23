// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type {
  ActiveGamePhase,
  Card,
  DecisionActionHistoryEvent,
  DecisionSnapshot,
  HandEvent,
  HandResult,
  Player,
  PlayerAction,
  PlayerGameView,
  PlayerId,
  PublicGameState,
} from '@cpc/shared'
import { createDeck, dealCards, shuffleDeck } from './deck'
import { resolveShowdownAwards } from './showdown'
import {
  blindPositions,
  buildBettingContext,
  hasRaiseRights,
  openingActionQueue,
  postflopActionQueue,
  reopenActionQueue,
} from './betting-round'
import {
  advanceDealerIndex,
  dealerIndexInHand,
  removeWaitingPlayer,
  resolveInitialDealerIndex,
  upsertWaitingPlayer,
} from './table-players'
import { createSeededRandom, secureRandom, type RandomSeed, type RandomSource } from './random'
import { calculateSidePots } from './side-pot'
import {
  cloneGameVariant,
  validateGameVariant,
  type BettingPhaseDefinition,
  type GameVariant,
} from './game-variant'
import { TEXAS_HOLDEM } from './variants/texas-holdem'

const RANK_VALUE: Record<string, number> = {
  '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8,
  '9': 9, 'T': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14,
}

function byRankDesc(a: Card, b: Card): number {
  return (RANK_VALUE[b.rank] ?? 0) - (RANK_VALUE[a.rank] ?? 0)
}

function hasWholeCents(amount: number): boolean {
  const cents = amount * 100
  return Number.isSafeInteger(Math.round(cents))
    && Math.abs(cents - Math.round(cents)) < 1e-7
}

export interface GameConfig {
  bigBlind: number
  smallBlind: number
  variant?: GameVariant
  /** Dealer for the first hand. Later hands continue rotating from this seat. */
  initialDealerIndex?: number
  /** Deterministic deck stream for tests and reproducible sessions. Never expose a live seed to players. */
  seed?: RandomSeed
  /** Explicit random source for advanced tests. Mutually exclusive with seed. */
  random?: RandomSource
}

/**
 * Core Texas Hold'em state machine. Pure logic — no IO.
 *
 * Lifecycle:
 *   new PokerGame(players, config)
 *   game.startHand()          → deals cards, posts blinds, sets currentPlayerId
 *   game.applyAction(id, act) → validates + advances state
 *   ... repeat until phase === 'waiting'
 *   game.startHand()          → next hand
 */
export class PokerGame {
  private deck: Card[] = []
  private holeCards = new Map<PlayerId, Card[]>()
  private handHistory: HandEvent[] = []
  private decisionSnapshots: DecisionSnapshot[] = []
  private lastHandResults: HandResult[] = []

  // Betting round internals (not exposed in PublicGameState)
  private currentBet = 0
  private minRaise = 0
  private roundBets = new Map<PlayerId, number>()    // reset each street
  private totalHandBets = new Map<PlayerId, number>() // accumulates whole hand (for side pots)
  private voluntaryHandBets = new Map<PlayerId, number>() // excludes forced blinds
  private foldedPlayers = new Set<PlayerId>()
  private allInPlayers = new Set<PlayerId>()
  private lastActionBet = new Map<PlayerId, number>()
  private lastActionMinRaise = new Map<PlayerId, number>()
  private bettingQueue: PlayerId[] = []              // ordered queue: next to act = [0]
  private random: RandomSource
  private config: GameConfig
  private variant: GameVariant
  private initialDealerIndex: number | null
  private fullRaisesThisRound = 0

  private state: PublicGameState

  constructor(players: Player[], config: GameConfig) {
    if (!Number.isFinite(config.bigBlind) || config.bigBlind <= 0) throw new Error('Big blind must be positive')
    if (!Number.isFinite(config.smallBlind) || config.smallBlind <= 0) throw new Error('Small blind must be positive')
    if (config.smallBlind > config.bigBlind) throw new Error('Small blind cannot exceed big blind')
    if (!hasWholeCents(config.smallBlind) || !hasWholeCents(config.bigBlind)) {
      throw new Error('Blinds must be whole cents')
    }
    if (players.some(player => !Number.isFinite(player.chips) || player.chips < 0)) {
      throw new Error('Player chips must be finite and non-negative')
    }
    if (players.some(player => !hasWholeCents(player.chips))) {
      throw new Error('Player chips must be whole cents')
    }
    if (players.some(player => !Number.isInteger(player.seatIndex) || player.seatIndex < 0)
      || new Set(players.map(player => player.seatIndex)).size !== players.length
      || new Set(players.map(player => player.id)).size !== players.length) {
      throw new Error('Players must have unique ids and non-negative, unique seat indices')
    }
    if (config.seed !== undefined && config.random !== undefined) {
      throw new Error('GameConfig cannot specify both seed and random')
    }
    if (
      config.initialDealerIndex !== undefined
      && (
        !Number.isInteger(config.initialDealerIndex)
        || config.initialDealerIndex < 0
        || config.initialDealerIndex >= players.length
      )
    ) {
      throw new Error('Initial dealer index must reference an existing player')
    }
    this.config = { ...config }
    this.variant = cloneGameVariant(config.variant ?? TEXAS_HOLDEM)
    validateGameVariant(this.variant)
    if (this.variant.holeCardsPerPlayer !== 2 && this.variant.holeCardsPerPlayer !== 4) {
      throw new Error('PokerGame currently supports variants with 2 or 4 hole cards')
    }
    const initialDealerId = config.initialDealerIndex == null
      ? null
      : players[config.initialDealerIndex].id
    const orderedPlayers = [...players].sort((left, right) => left.seatIndex - right.seatIndex)
    this.random = config.random ?? (config.seed !== undefined ? createSeededRandom(config.seed) : secureRandom)
    this.initialDealerIndex = initialDealerId == null
      ? null
      : orderedPlayers.findIndex(player => player.id === initialDealerId)
    this.state = {
      variantId: this.variant.id,
      phase: 'waiting',
      players: orderedPlayers.map(p => ({ ...p, status: 'waiting', roundBet: 0 })),
      communityCards: [],
      pot: 0,
      sidePots: [],
      currentPlayerId: null,
      dealerIndex: this.initialDealerIndex ?? 0,
      bigBlind: config.bigBlind,
      smallBlind: config.smallBlind,
      currentBet: 0,
      minRaise: this.getMinimumBetSize(this.getOpeningBettingPhase()),
      canRaise: false,
      bettingContext: null,
      turnDeadline: null,
    }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  getPublicState(): PublicGameState { return this.clonePublicState() }

  getPlayerView(playerId: PlayerId): PlayerGameView {
    if (!this.state.players.some(player => player.id === playerId)) {
      throw new Error(`Unknown player ${playerId}`)
    }
    const cards = this.holeCards.get(playerId)
    return {
      state: this.clonePublicState(),
      ownCards: cards ? cards.map(card => ({ ...card })).sort(byRankDesc) as Card[] : null,
    }
  }

  getPublicHandHistory(): readonly HandEvent[] {
    return this.handHistory.map(event => this.cloneHandEvent(event))
  }

  /** Private per-actor analysis records; never include these in a public broadcast. */
  getPrivateDecisionSnapshots(): readonly DecisionSnapshot[] { return this.decisionSnapshots }

  getRevealedCards(): Readonly<Record<PlayerId, Card[]>> {
    const revealed: Record<PlayerId, Card[]> = {}
    for (const event of this.handHistory) {
      if (event.type === 'CardsRevealed') {
        revealed[event.playerId] = event.cards.map(card => ({ ...card })).sort(byRankDesc) as Card[]
      }
    }
    return revealed
  }

  getLastHandResults(): HandResult[] { return this.lastHandResults.map(result => ({ ...result })) }

  forceFold(playerId: PlayerId): void {
    if (this.state.phase === 'waiting' || this.state.phase === 'showdown') return
    const phase = this.state.phase
    const player = this.findPlayer(playerId)
    if (!player || player.status !== 'active') return
    const totalBet = this.roundBets.get(playerId) ?? 0
    const toCall = this.roundCents(Math.max(0, this.currentBet - totalBet))

    this.foldedPlayers.add(playerId)
    this.setStatus(playerId, 'folded')
    this.bettingQueue = this.bettingQueue.filter(id => id !== playerId)
    this.lastActionBet.delete(playerId)
    this.lastActionMinRaise.delete(playerId)

    const snapshot = this.state.bettingContext?.playerId === playerId
      ? this.createDecisionSnapshot(playerId, { type: 'fold' }, 'forced')
      : null
    if (snapshot) this.decisionSnapshots.push(snapshot)

    this.handHistory.push({
      type: 'PlayerActed',
      phase,
      playerId,
      action: { type: 'fold' },
      amount: 0,
      totalBet,
      toCall,
      currentBetBefore: this.currentBet,
      potAfter: this.getLivePotTotal(),
      source: 'forced',
    })

    if (this.getInHandPlayers().length === 1) {
      this.awardUncontestedPot()
      return
    }

    if (this.bettingQueue.length === 0) {
      this.endBettingRound()
      return
    }

    this.syncCurrentPlayer()
  }

  setPlayerChips(playerId: PlayerId, chips: number): void {
    if (this.state.phase !== 'waiting') throw new Error('Cannot change chips during a hand')
    if (!Number.isFinite(chips) || chips < 0) throw new Error('Chips must be finite and non-negative')
    if (!hasWholeCents(chips)) throw new Error('Chips must be whole cents')
    this.mutatePlayer(playerId, p => ({ ...p, chips }))
  }

  setPlayerSittingOut(playerId: PlayerId, sittingOut: boolean): void {
    this.mutatePlayer(playerId, p => ({ ...p, isSittingOut: sittingOut }))
  }

  upsertPlayer(player: Player): void {
    if (this.state.phase !== 'waiting') throw new Error('Cannot modify players during a hand')
    if (!Number.isFinite(player.chips) || player.chips < 0) throw new Error('Chips must be finite and non-negative')
    if (!hasWholeCents(player.chips)) throw new Error('Chips must be whole cents')
    if (!Number.isInteger(player.seatIndex) || player.seatIndex < 0) {
      throw new Error('Seat index must be a non-negative integer')
    }
    if (this.state.players.some(existing => existing.id !== player.id && existing.seatIndex === player.seatIndex)) {
      throw new Error('Seat index must be unique')
    }
    const update = upsertWaitingPlayer(this.state, this.initialDealerIndex, player)
    this.initialDealerIndex = update.initialDealerIndex
    this.state = update.state
  }

  removePlayer(playerId: PlayerId): void {
    if (this.state.phase !== 'waiting') throw new Error('Cannot remove players during a hand')
    const update = removeWaitingPlayer(this.state, this.initialDealerIndex, playerId)
    this.initialDealerIndex = update.initialDealerIndex
    this.state = update.state
  }

  startHand(): void {
    if (this.state.phase !== 'waiting') throw new Error('Hand already in progress')
    const eligible = this.state.players.filter(p => p.chips > 0 && !p.isSittingOut)
    if (eligible.length < 2) throw new Error('Need at least 2 players with chips')
    const communityCardCount = this.variant.phases.reduce((count, phase) =>
      count + (phase.kind === 'betting' ? phase.dealBefore?.count ?? 0 : 0), 0)
    if (eligible.length * this.variant.holeCardsPerPlayer + communityCardCount > 52) {
      throw new Error('Deck has insufficient cards for all players and community cards')
    }

    this.deck = shuffleDeck(createDeck(), this.random)
    this.holeCards.clear()
    this.handHistory = []
    this.decisionSnapshots = []
    this.lastHandResults = []
    this.foldedPlayers.clear()
    this.allInPlayers.clear()
    this.lastActionBet.clear()
    this.lastActionMinRaise.clear()
    this.roundBets.clear()
    this.totalHandBets.clear()
    this.voluntaryHandBets.clear()
    this.currentBet = 0
    const openingPhase = this.getOpeningBettingPhase()
    this.minRaise = this.getMinimumBetSize(openingPhase)
    this.fullRaisesThisRound = 0

    const newDealerIndex = this.initialDealerIndex == null
      ? advanceDealerIndex(this.state, eligible)
      : resolveInitialDealerIndex(this.state, eligible, this.initialDealerIndex)
    this.initialDealerIndex = null

    this.state = {
      ...this.state,
      variantId: this.variant.id,
      phase: openingPhase.id,
      communityCards: [],
      pot: 0,
      sidePots: [],
      currentBet: 0,
      minRaise: this.minRaise,
      bettingContext: null,
      dealerIndex: newDealerIndex,
      players: this.state.players.map(p => ({
        ...p,
        status: p.chips > 0 && !p.isSittingOut ? 'active' as const : 'waiting' as const,
        roundBet: 0,
      })),
    }

    const dealer = this.state.players[newDealerIndex]
    this.handHistory.push({
      type: 'HandStarted',
      variantId: this.variant.id,
      dealerId: dealer.id,
      smallBlind: this.config.smallBlind,
      bigBlind: this.config.bigBlind,
      players: this.state.players
        .filter(player => player.status === 'active')
        .map(player => ({
          playerId: player.id,
          seatIndex: player.seatIndex,
          startingChips: player.chips,
        })),
    })

    for (const player of this.getInHandPlayers()) {
      const [cards, remaining] = dealCards(this.deck, this.variant.holeCardsPerPlayer)
      this.holeCards.set(player.id, cards)
      this.deck = remaining
    }

    this.postBlinds()
  }

  applyAction(playerId: PlayerId, action: PlayerAction, source: 'player' | 'forced' = 'player'): void {
    if (this.state.phase === 'waiting' || this.state.phase === 'showdown') {
      throw new Error('No active betting round')
    }
    if (this.state.currentPlayerId !== playerId) throw new Error('Not your turn')
    if (!action || !['fold', 'check', 'call', 'raise', 'all-in'].includes(action.type)) {
      throw new Error('Invalid action type')
    }
    const phase = this.state.phase

    const player = this.findPlayer(playerId)
    if (!player) throw new Error('Player not found')
    if (this.foldedPlayers.has(playerId)) throw new Error('Already folded')
    if (this.allInPlayers.has(playerId)) throw new Error('Already all-in')

    const alreadyBet = this.roundBets.get(playerId) ?? 0
    const currentBetBefore = this.currentBet
    const toCall = this.roundCents(this.currentBet - alreadyBet)
    const chipsBeforeAction = player.chips
    const decisionSnapshot = this.createDecisionSnapshot(playerId, action, source)

    switch (action.type) {
      case 'fold': {
        if (toCall <= 0) throw new Error('Cannot fold — check is available')
        this.foldedPlayers.add(playerId)
        this.setStatus(playerId, 'folded')
        break
      }
      case 'check': {
        if (toCall > 0) throw new Error('Cannot check — there is a bet to call')
        break
      }
      case 'call': {
        if (toCall <= 0) throw new Error('Nothing to call — use check')
        const callAmt = Math.min(toCall, player.chips)
        this.placeBet(playerId, callAmt, true)
        if (this.findPlayer(playerId)!.chips === 0) {
          this.allInPlayers.add(playerId)
          this.setStatus(playerId, 'all-in')
        }
        break
      }
      case 'raise': {
        const amount = this.roundCents(action.amount) // total round bet after raise
        if (!Number.isFinite(amount)) throw new Error('Invalid raise amount')
        if (!this.playerHasRaiseRights(playerId)) throw new Error('Action is not reopened for a raise')
        const minRaiseTo = this.roundCents(this.currentBet + this.minRaise)
        if (amount < minRaiseTo) {
          throw new Error(`Minimum raise to ${minRaiseTo}`)
        }
        const maximumRaiseTo = this.state.bettingContext?.legalActions.raise?.maxAmount
        if (maximumRaiseTo == null || amount > maximumRaiseTo) {
          throw new Error(`Maximum raise to ${maximumRaiseTo ?? this.currentBet}`)
        }
        const additional = this.roundCents(amount - alreadyBet)
        if (additional > player.chips) throw new Error('Not enough chips')
        const raiseSize = this.roundCents(amount - this.currentBet)
        if (this.variant.bettingStructure.type !== 'fixed-limit') this.minRaise = raiseSize
        this.fullRaisesThisRound++
        this.currentBet = amount
        this.placeBet(playerId, additional, true)
        if (this.findPlayer(playerId)!.chips === 0) {
          this.allInPlayers.add(playerId)
          this.setStatus(playerId, 'all-in')
        }
        this.reopenBettingAfterRaise(playerId)
        break
      }
      case 'all-in': {
        const chips = player.chips
        const newTotal = this.roundCents(alreadyBet + chips)
        if (!this.playerHasRaiseRights(playerId) && newTotal > this.currentBet) {
          throw new Error('Action is not reopened for a raise')
        }
        if (this.state.bettingContext?.legalActions.allInAmount !== newTotal) {
          throw new Error('All-in is not legal for this betting structure')
        }
        if (newTotal > this.currentBet) {
          const raiseSize = this.roundCents(newTotal - this.currentBet)
          const isFullRaise = raiseSize >= this.minRaise
          if (isFullRaise) {
            if (this.variant.bettingStructure.type !== 'fixed-limit') this.minRaise = raiseSize
            this.fullRaisesThisRound++
          }
          this.currentBet = newTotal
          this.reopenBettingAfterRaise(playerId)
        }
        this.placeBet(playerId, chips, true)
        this.allInPlayers.add(playerId)
        this.setStatus(playerId, 'all-in')
        break
      }
    }

    this.recordPlayerAction(playerId)
    if (decisionSnapshot) this.decisionSnapshots.push(decisionSnapshot)
    const playerAfterAction = this.findPlayer(playerId)!
    this.handHistory.push({
      type: 'PlayerActed',
      phase,
      playerId,
      action: { ...action },
      amount: this.roundCents(chipsBeforeAction - playerAfterAction.chips),
      totalBet: this.roundBets.get(playerId) ?? alreadyBet,
      toCall,
      currentBetBefore,
      potAfter: this.getLivePotTotal(),
      source,
    })
    this.advanceAction()
  }

  // ---------------------------------------------------------------------------
  // Blinds
  // ---------------------------------------------------------------------------

  private postBlinds(): void {
    const openingPhase = this.getOpeningBettingPhase()
    const inHand = this.getInHandPlayers()
    const n = inHand.length
    const dealerIdx = dealerIndexInHand(this.state, inHand)

    const { smallBlindIndex: sbIdx, bigBlindIndex: bbIdx, firstActorIndex: firstActIdx } =
      blindPositions(n, dealerIdx)

    const sb = inHand[sbIdx]
    const bb = inHand[bbIdx]

    const sbAmt = Math.min(this.config.smallBlind, sb.chips)
    this.placeBet(sb.id, sbAmt, false)
    if (this.findPlayer(sb.id)!.chips === 0) { this.allInPlayers.add(sb.id); this.setStatus(sb.id, 'all-in') }
    this.handHistory.push({
      type: 'BlindPosted',
      phase: openingPhase.id,
      playerId: sb.id,
      amount: sbAmt,
      totalBet: this.roundBets.get(sb.id) ?? 0,
      blindType: 'small',
    })

    const bbAmt = Math.min(this.config.bigBlind, bb.chips)
    this.placeBet(bb.id, bbAmt, false)
    if (this.findPlayer(bb.id)!.chips === 0) { this.allInPlayers.add(bb.id); this.setStatus(bb.id, 'all-in') }
    // A short all-in big blind does not reduce the preflop bring-in.
    this.currentBet = this.config.bigBlind
    this.minRaise = this.getMinimumBetSize(openingPhase)
    this.handHistory.push({
      type: 'BlindPosted',
      phase: openingPhase.id,
      playerId: bb.id,
      amount: bbAmt,
      totalBet: this.roundBets.get(bb.id) ?? 0,
      blindType: 'big',
    })

    // Build queue: starts at firstActIdx, wraps around, ends with BB (who has option)
    const canBetSet = new Set(this.getCanBetPlayers().map(p => p.id))
    this.bettingQueue = openingActionQueue(inHand, firstActIdx, canBetSet)
    this.syncCurrentPlayer()
  }

  // ---------------------------------------------------------------------------
  // Action advancement
  // ---------------------------------------------------------------------------

  private advanceAction(): void {
    this.bettingQueue.shift()

    if (this.getInHandPlayers().length === 1) {
      this.awardUncontestedPot()
      return
    }

    if (this.bettingQueue.length === 0) {
      this.endBettingRound()
    } else {
      this.syncCurrentPlayer()
    }
  }

  private reopenBettingAfterRaise(raiserId: PlayerId): void {
    this.bettingQueue = reopenActionQueue(
      this.state, this.bettingQueue, this.roundBets, this.currentBet, raiserId,
    )
  }

  private endBettingRound(): void {
    this.returnUncalledBet()
    this.collectBetsIntoPot()

    if (this.getInHandPlayers().length === 1) {
      this.awardUncontestedPot()
      return
    }

    const everyoneAllIn = this.getCanBetPlayers().length <= 1

    const currentPhaseIndex = this.variant.phases.findIndex(phase => phase.id === this.state.phase)
    if (currentPhaseIndex < 0) throw new Error(`Unknown variant phase ${this.state.phase}`)
    const remainingPhases = this.variant.phases.slice(currentPhaseIndex + 1)
    if (remainingPhases.length === 0) {
      this.showdown()
      return
    }

    if (everyoneAllIn) {
      for (const phase of remainingPhases) {
        if (phase.kind !== 'betting') {
          throw new Error(`PokerGame cannot run out unsupported ${phase.kind} phase ${phase.id}`)
        }
        this.dealForBettingPhase(phase)
      }
      this.showdown()
      return
    }

    const nextPhase = remainingPhases[0]
    if (nextPhase.kind !== 'betting') {
      throw new Error(`PokerGame cannot execute unsupported ${nextPhase.kind} phase ${nextPhase.id}`)
    }
    this.dealForBettingPhase(nextPhase)
    this.startBettingRound(nextPhase)
  }

  private startBettingRound(phase: BettingPhaseDefinition): void {
    this.roundBets.clear()
    this.currentBet = 0
    this.minRaise = this.getMinimumBetSize(phase)
    this.fullRaisesThisRound = 0
    this.lastActionBet.clear()
    this.lastActionMinRaise.clear()

    this.state = {
      ...this.state,
      phase: phase.id,
      currentBet: 0,
      minRaise: this.minRaise,
      canRaise: false,
      bettingContext: null,
      players: this.state.players.map(p => ({ ...p, roundBet: 0 })),
    }

    const queue = postflopActionQueue(this.state, phase)

    if (queue.length === 0) { this.endBettingRound(); return }
    this.bettingQueue = queue
    this.syncCurrentPlayer()
  }

  // ---------------------------------------------------------------------------
  // Showdown & pot award
  // ---------------------------------------------------------------------------

  private showdown(): void {
    this.state = { ...this.state, phase: 'showdown', currentPlayerId: null, bettingContext: null }

    const sidePots = this.calculateHandSidePots()

    for (const player of this.getInHandPlayers()) {
      const cards = this.holeCards.get(player.id)
      if (cards) {
        this.handHistory.push({ type: 'CardsRevealed', playerId: player.id, cards: [...cards].sort(byRankDesc) as Card[] })
      }
    }

    const { awards, awardEvents } = resolveShowdownAwards(
      sidePots, this.holeCards, this.state.communityCards, this.state.players, this.state.dealerIndex,
    )

    for (const [index, award] of awards.entries()) {
      this.mutatePlayer(award.playerId, p => ({ ...p, chips: this.roundCents(p.chips + award.amount) }))
      this.handHistory.push(awardEvents[index])
    }

    this.lastHandResults = awards
    this.handHistory.push({
      type: 'HandEnded',
      reason: 'showdown',
      totalPot: this.roundCents(awards.reduce((sum, award) => sum + award.amount, 0)),
      results: awards.map(result => ({ ...result })),
    })
    this.endHand()
  }

  private awardUncontestedPot(): void {
    this.returnUncalledBet()
    this.collectBetsIntoPot()
    const awards: HandResult[] = []
    for (const [potIndex, pot] of this.calculateHandSidePots().entries()) {
      if (pot.eligiblePlayerIds.length !== 1) {
        throw new Error('Uncontested pot must have exactly one winner')
      }
      const playerId = pot.eligiblePlayerIds[0]
      const award = { playerId, amount: pot.amount, handName: '' }
      this.mutatePlayer(playerId, player => ({
        ...player,
        chips: this.roundCents(player.chips + pot.amount),
      }))
      awards.push(award)
      this.handHistory.push({
        type: 'PotAwarded',
        potIndex,
        potType: potIndex === 0 ? 'main' : 'side',
        ...award,
        isSplit: false,
      })
    }
    this.lastHandResults = awards
    this.handHistory.push({
      type: 'HandEnded',
      reason: 'uncontested',
      totalPot: this.roundCents(awards.reduce((sum, award) => sum + award.amount, 0)),
      results: awards.map(award => ({ ...award })),
    })
    this.endHand()
  }

  private calculateHandSidePots(): ReturnType<typeof calculateSidePots> {
    const foldOrder = new Map<PlayerId, number>()
    this.handHistory.forEach((event, index) => {
      if (event.type === 'PlayerActed' && event.action.type === 'fold') {
        foldOrder.set(event.playerId, index)
      }
    })
    return calculateSidePots(this.state.players
      .filter(player => player.status !== 'waiting')
      .map(player => ({
        playerId: player.id,
        totalBet: this.totalHandBets.get(player.id) ?? 0,
        inHand: !this.foldedPlayers.has(player.id),
        foldOrder: foldOrder.get(player.id),
      })))
  }

  private endHand(): void {
    this.state = {
      ...this.state,
      phase: 'waiting',
      pot: 0,
      sidePots: [],
      currentPlayerId: null,
      canRaise: false,
      bettingContext: null,
      players: this.state.players.map(p => ({ ...p, roundBet: 0 })),
    }
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private dealForBettingPhase(phase: BettingPhaseDefinition): void {
    if (!phase.dealBefore) return
    if (phase.dealBefore.target !== 'community') {
      throw new Error(`Unsupported deal target for phase ${phase.id}`)
    }
    this.dealCommunity(phase.dealBefore.count, phase.id)
  }

  private dealCommunity(count: number, phase: ActiveGamePhase): void {
    const [cards, remaining] = dealCards(this.deck, count)
    this.deck = remaining
    this.handHistory.push({ type: 'CommunityCardDealt', phase, cards })
    this.state = { ...this.state, communityCards: [...this.state.communityCards, ...cards] }
  }

  private roundCents(n: number): number {
    return Math.round(n * 100) / 100
  }

  private clonePublicState(): PublicGameState {
    const bettingContext = this.state.bettingContext
    return {
      ...this.state,
      players: this.state.players.map(player => ({ ...player })),
      communityCards: this.state.communityCards.map(card => ({ ...card })),
      sidePots: this.state.sidePots.map(sidePot => ({
        amount: sidePot.amount,
        eligiblePlayerIds: [...sidePot.eligiblePlayerIds],
      })),
      bettingContext: bettingContext ? {
        ...bettingContext,
        legalActions: {
          ...bettingContext.legalActions,
          raise: bettingContext.legalActions.raise
            ? { ...bettingContext.legalActions.raise }
            : null,
        },
      } : null,
    }
  }

  private cloneHandEvent(event: HandEvent): HandEvent {
    switch (event.type) {
      case 'HandStarted':
        return { ...event, players: event.players.map(player => ({ ...player })) }
      case 'BlindPosted':
      case 'UncalledBetReturned':
      case 'PotAwarded':
        return { ...event }
      case 'PlayerActed':
        return { ...event, action: { ...event.action } }
      case 'CommunityCardDealt':
        return { ...event, cards: event.cards.map(card => ({ ...card })) }
      case 'CardsRevealed':
        return { ...event, cards: event.cards.map(card => ({ ...card })) as Card[] }
      case 'HandEnded':
        return { ...event, results: event.results.map(result => ({ ...result })) }
    }
  }

  private getLivePotTotal(): number {
    return this.roundCents(
      this.state.pot + [...this.roundBets.values()].reduce((sum, amount) => sum + amount, 0)
    )
  }

  private createDecisionSnapshot(
    playerId: PlayerId,
    chosenAction: PlayerAction,
    source: 'player' | 'forced',
  ): DecisionSnapshot | null {
    const phase = this.state.phase
    if (phase === 'waiting' || phase === 'showdown') {
      throw new Error('Cannot capture a decision outside a betting round')
    }

    const player = this.findPlayer(playerId)
    const ownCards = this.holeCards.get(playerId)
    const bettingContext = this.state.bettingContext
    // Some low-level betting tests intentionally construct a round without a
    // dealt deck. That state cannot occur in a real hand and has no private
    // cards from which a complete decision record could be built.
    if (!ownCards) return null
    if (!player || !bettingContext || bettingContext.playerId !== playerId) {
      throw new Error(`Cannot capture decision context for player ${playerId}`)
    }

    const playersInHand = this.state.players
      .filter(candidate => candidate.status !== 'waiting')
      .sort((left, right) => left.seatIndex - right.seatIndex)
    const positionIndex = playersInHand.findIndex(candidate => candidate.id === playerId)
    const dealerId = this.state.players[this.state.dealerIndex]?.id
    const dealerPositionIndex = playersInHand.findIndex(candidate => candidate.id === dealerId)
    if (positionIndex < 0 || dealerPositionIndex < 0 || !dealerId) {
      throw new Error(`Cannot determine table position for player ${playerId}`)
    }

    const actionHistory = this.handHistory
      .filter((event): event is DecisionActionHistoryEvent =>
        event.type === 'BlindPosted' || event.type === 'PlayerActed'
      )
      .map(event => event.type === 'PlayerActed'
        ? { ...event, action: { ...event.action } }
        : { ...event })

    return {
      decisionIndex: this.decisionSnapshots.length,
      playerId,
      visibleState: {
        variantId: this.variant.id,
        phase,
        communityCards: this.state.communityCards.map(card => ({ ...card })),
        players: this.state.players.map(candidate => ({
          playerId: candidate.id,
          seatIndex: candidate.seatIndex,
          chips: candidate.chips,
          roundBet: candidate.roundBet,
          status: candidate.status,
          isDealer: candidate.id === dealerId,
        })),
        sidePots: this.state.sidePots.map(sidePot => ({
          amount: sidePot.amount,
          eligiblePlayerIds: [...sidePot.eligiblePlayerIds],
        })),
        dealerId,
        pot: bettingContext.totalPot,
        currentBet: this.state.currentBet,
        smallBlind: this.state.smallBlind,
        bigBlind: this.state.bigBlind,
      },
      ownCards: ownCards.map(card => ({ ...card })).sort(byRankDesc) as Card[],
      bettingContext: {
        ...bettingContext,
        legalActions: {
          ...bettingContext.legalActions,
          raise: bettingContext.legalActions.raise
            ? { ...bettingContext.legalActions.raise }
            : null,
        },
      },
      position: {
        seatIndex: player.seatIndex,
        dealerSeatIndex: this.state.players[this.state.dealerIndex].seatIndex,
        positionsFromDealer: (positionIndex - dealerPositionIndex + playersInHand.length) % playersInHand.length,
        tableSize: playersInHand.length,
      },
      actionHistory,
      chosenAction: { ...chosenAction },
      source,
    }
  }

  private placeBet(playerId: PlayerId, amount: number, voluntary: boolean): void {
    const player = this.findPlayer(playerId)!
    const actual = this.roundCents(Math.min(amount, player.chips))
    const newRound = this.roundCents((this.roundBets.get(playerId) ?? 0) + actual)
    const newTotal = this.roundCents((this.totalHandBets.get(playerId) ?? 0) + actual)
    this.roundBets.set(playerId, newRound)
    this.totalHandBets.set(playerId, newTotal)
    if (voluntary) {
      const newVoluntary = this.roundCents((this.voluntaryHandBets.get(playerId) ?? 0) + actual)
      this.voluntaryHandBets.set(playerId, newVoluntary)
    }
    this.mutatePlayer(playerId, p => ({ ...p, chips: this.roundCents(p.chips - actual), roundBet: newRound }))
  }

  private collectBetsIntoPot(): void {
    const total = this.roundCents([...this.roundBets.values()].reduce((a, b) => a + b, 0))
    this.roundBets.clear()
    this.state = {
      ...this.state,
      pot: this.roundCents(this.state.pot + total),
      players: this.state.players.map(p => ({ ...p, roundBet: 0 })),
    }
  }

  private returnUncalledBet(): void {
    const bets = this.state.players
      .map(player => ({ playerId: player.id, amount: this.roundBets.get(player.id) ?? 0 }))
      .filter(bet => bet.amount > 0)
      .sort((a, b) => b.amount - a.amount)

    const highest = bets[0]
    if (!highest) return

    const matchedAmount = bets[1]?.amount ?? 0
    const refund = this.roundCents(highest.amount - matchedAmount)
    if (refund <= 0) return

    if (this.state.phase !== 'waiting' && this.state.phase !== 'showdown') {
      this.handHistory.push({
        type: 'UncalledBetReturned',
        phase: this.state.phase,
        playerId: highest.playerId,
        amount: refund,
      })
    }

    this.roundBets.set(highest.playerId, matchedAmount)
    this.totalHandBets.set(
      highest.playerId,
      this.roundCents((this.totalHandBets.get(highest.playerId) ?? 0) - refund)
    )
    this.voluntaryHandBets.set(
      highest.playerId,
      this.roundCents(Math.max(0, (this.voluntaryHandBets.get(highest.playerId) ?? 0) - refund)),
    )
    this.allInPlayers.delete(highest.playerId)
    this.mutatePlayer(highest.playerId, player => ({
      ...player,
      chips: this.roundCents(player.chips + refund),
      roundBet: matchedAmount,
      status: player.status === 'all-in' ? 'active' : player.status,
    }))
  }

  private syncCurrentPlayer(): void {
    const currentPlayerId = this.bettingQueue[0] ?? null
    const currentPlayer = currentPlayerId ? this.findPlayer(currentPlayerId) : undefined
    const currentRoundBet = currentPlayerId ? (this.roundBets.get(currentPlayerId) ?? 0) : 0
    const bettingContext = currentPlayer ? buildBettingContext({
      state: this.state,
      variant: this.variant,
      player: currentPlayer,
      currentRoundBet,
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      fullRaisesThisRound: this.fullRaisesThisRound,
      totalHandBets: this.totalHandBets,
      voluntaryHandBets: this.voluntaryHandBets,
      lastActionBet: this.lastActionBet,
      lastActionMinRaise: this.lastActionMinRaise,
    }) : null
    this.state = {
      ...this.state,
      currentPlayerId,
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      canRaise: bettingContext?.legalActions.raise != null,
      bettingContext,
    }
  }

  private getOpeningBettingPhase(): BettingPhaseDefinition {
    const phase = this.variant.phases[0]
    if (phase.kind !== 'betting') throw new Error('Variant opening phase must be a betting phase')
    return phase
  }

  private getMinimumBetSize(phase: BettingPhaseDefinition): number {
    return this.roundCents(this.config.bigBlind * phase.minimumBetBigBlinds)
  }

  private playerHasRaiseRights(playerId: PlayerId): boolean {
    return hasRaiseRights(
      playerId, this.currentBet, this.minRaise, this.lastActionBet, this.lastActionMinRaise,
    )
  }

  private recordPlayerAction(playerId: PlayerId): void {
    this.lastActionBet.set(playerId, this.currentBet)
    this.lastActionMinRaise.set(playerId, this.minRaise)
  }

  private setStatus(playerId: PlayerId, status: Player['status']): void {
    this.mutatePlayer(playerId, p => ({ ...p, status }))
  }

  private mutatePlayer(playerId: PlayerId, fn: (p: Player) => Player): void {
    this.state = {
      ...this.state,
      players: this.state.players.map(p => p.id === playerId ? fn(p) : p),
    }
  }

  private findPlayer(playerId: PlayerId): Player | undefined {
    return this.state.players.find(p => p.id === playerId)
  }

  private getInHandPlayers(): Player[] {
    return this.state.players.filter(p => p.status === 'active' || p.status === 'all-in')
  }

  private getCanBetPlayers(): Player[] {
    return this.state.players.filter(p => p.status === 'active' && p.chips > 0)
  }

}
