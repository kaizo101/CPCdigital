// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { BettingContext, Player, PlayerId, PublicGameState } from '@cpc/shared'
import type { BettingPhaseDefinition, GameVariant } from './game-variant'

const roundCents = (amount: number): number => Math.round(amount * 100) / 100

export function blindPositions(
  playerCount: number,
  dealerIndex: number,
): {
  smallBlindIndex: number
  bigBlindIndex: number
  firstActorIndex: number
} {
  if (playerCount === 2) {
    return {
      smallBlindIndex: dealerIndex,
      bigBlindIndex: (dealerIndex + 1) % 2,
      firstActorIndex: dealerIndex,
    }
  }
  return {
    smallBlindIndex: (dealerIndex + 1) % playerCount,
    bigBlindIndex: (dealerIndex + 2) % playerCount,
    firstActorIndex: (dealerIndex + 3) % playerCount,
  }
}

export function openingActionQueue(
  inHand: readonly Player[],
  firstActorIndex: number,
  canBetSet: ReadonlySet<PlayerId>,
): PlayerId[] {
  const queue: PlayerId[] = []
  for (let i = 0; i < inHand.length; i++) {
    const player = inHand[(firstActorIndex + i) % inHand.length]
    if (canBetSet.has(player.id)) queue.push(player.id)
  }
  return queue
}

export function postflopActionQueue(
  state: PublicGameState,
  phase: BettingPhaseDefinition,
): PlayerId[] {
  if (phase.actionOrder !== 'left-of-dealer') {
    throw new Error(`Betting phase ${phase.id} uses an opening-only action order`)
  }
  const canBet = new Set(
    state.players
      .filter((player) => player.status === 'active' && player.chips > 0)
      .map((player) => player.id),
  )
  const queue: PlayerId[] = []
  // The physical button remains the anchor even if that player folded earlier.
  for (let i = 1; i <= state.players.length; i++) {
    const player = state.players[(state.dealerIndex + i) % state.players.length]
    if (canBet.has(player.id)) queue.push(player.id)
  }
  return queue
}

export function reopenActionQueue(
  state: PublicGameState,
  queue: readonly PlayerId[],
  roundBets: ReadonlyMap<PlayerId, number>,
  currentBet: number,
  raiserId: PlayerId,
): PlayerId[] {
  const canBet = new Set(
    state.players
      .filter((player) => player.status === 'active' && player.chips > 0)
      .map((player) => player.id),
  )
  canBet.delete(raiserId)
  const inQueue = new Set(queue)
  const raiserIndex = state.players.findIndex((player) => player.id === raiserId)
  const playerCount = state.players.length
  const needToReact = state.players
    .filter((player) => player.status === 'active' || player.status === 'all-in')
    .filter(
      (player) =>
        !inQueue.has(player.id) &&
        player.id !== raiserId &&
        canBet.has(player.id) &&
        (roundBets.get(player.id) ?? 0) < currentBet,
    )
    .sort((left, right) => {
      const leftIndex = state.players.findIndex((player) => player.id === left.id)
      const rightIndex = state.players.findIndex((player) => player.id === right.id)
      const leftDistance = (leftIndex - raiserIndex + playerCount) % playerCount
      const rightDistance = (rightIndex - raiserIndex + playerCount) % playerCount
      return leftDistance - rightDistance
    })
    .map((player) => player.id)
  return [...queue, ...needToReact]
}

export function hasRaiseRights(
  playerId: PlayerId,
  currentBet: number,
  minRaise: number,
  lastActionBet: ReadonlyMap<PlayerId, number>,
  lastActionMinRaise: ReadonlyMap<PlayerId, number>,
): boolean {
  const betAtLastAction = lastActionBet.get(playerId)
  if (betAtLastAction == null) return true
  const fullRaiseRequired = lastActionMinRaise.get(playerId) ?? minRaise
  const raiseFacedSinceLastAction = roundCents(currentBet - betAtLastAction)
  return raiseFacedSinceLastAction >= fullRaiseRequired
}

function maximumRaiseTo(
  variant: GameVariant,
  stackRaiseTo: number,
  potRaiseTo: number,
  minRaiseTo: number,
): number {
  switch (variant.bettingStructure.type) {
    case 'no-limit':
      return stackRaiseTo
    case 'pot-limit':
      return roundCents(Math.min(stackRaiseTo, potRaiseTo))
    case 'fixed-limit':
      return roundCents(Math.min(stackRaiseTo, minRaiseTo))
  }
}

export interface BettingContextInput {
  state: PublicGameState
  variant: GameVariant
  player: Player
  currentRoundBet: number
  currentBet: number
  minRaise: number
  fullRaisesThisRound: number
  totalHandBets: ReadonlyMap<PlayerId, number>
  voluntaryHandBets: ReadonlyMap<PlayerId, number>
  lastActionBet: ReadonlyMap<PlayerId, number>
  lastActionMinRaise: ReadonlyMap<PlayerId, number>
}

/** Derive the legal price and action limits from authoritative hand contributions. */
export function buildBettingContext(input: BettingContextInput): BettingContext {
  const {
    state,
    variant,
    player,
    currentRoundBet,
    currentBet,
    minRaise,
    fullRaisesThisRound,
    totalHandBets,
    voluntaryHandBets,
    lastActionBet,
    lastActionMinRaise,
  } = input
  const totalPot = roundCents(
    state.pot + state.players.reduce((sum, candidate) => sum + candidate.roundBet, 0),
  )
  const toCall = roundCents(Math.max(0, currentBet - currentRoundBet))
  const callAmount = roundCents(Math.min(toCall, player.chips))
  const eligibleContributionCap = roundCents((totalHandBets.get(player.id) ?? 0) + callAmount)
  const eligiblePot = roundCents(
    [...totalHandBets.values()].reduce(
      (sum, contribution) => sum + Math.min(contribution, eligibleContributionCap),
      0,
    ),
  )
  const minRaiseTo = roundCents(currentBet + minRaise)
  const stackRaiseTo = roundCents(currentRoundBet + player.chips)
  const potRaiseTo = roundCents(currentRoundBet + totalPot + 2 * callAmount)
  const maxRaiseTo = maximumRaiseTo(variant, stackRaiseTo, potRaiseTo, minRaiseTo)
  const capAllowsRaise =
    variant.bettingStructure.type !== 'fixed-limit' ||
    fullRaisesThisRound < variant.bettingStructure.maxRaisesPerRound
  const hasResponsiveOpponent = state.players.some(
    (candidate) =>
      candidate.id !== player.id && candidate.status === 'active' && candidate.chips > 0,
  )
  const mayRaise =
    hasResponsiveOpponent &&
    hasRaiseRights(player.id, currentBet, minRaise, lastActionBet, lastActionMinRaise) &&
    capAllowsRaise &&
    stackRaiseTo > currentBet
  const fullRaise = mayRaise && maxRaiseTo >= minRaiseTo
  const opponents = state.players.filter(
    (candidate) =>
      candidate.id !== player.id &&
      (candidate.status === 'active' || candidate.status === 'all-in'),
  )
  const deepestOpponentStack = opponents.reduce((max, opponent) => Math.max(max, opponent.chips), 0)
  const effectiveStack = roundCents(Math.min(player.chips, deepestOpponentStack))
  const totalHandContribution = totalHandBets.get(player.id) ?? 0
  const playerStartingStack = roundCents(player.chips + totalHandContribution)
  const voluntaryHandContribution = voluntaryHandBets.get(player.id) ?? 0
  const canMoveAllIn =
    player.chips > 0 && (stackRaiseTo <= currentBet || (mayRaise && stackRaiseTo <= maxRaiseTo))

  return {
    playerId: player.id,
    totalPot,
    eligiblePot,
    toCall,
    callAmount,
    potOdds: callAmount > 0 ? callAmount / (eligiblePot + callAmount) : 0,
    toCallPotRatio: callAmount > 0 && eligiblePot > 0 ? callAmount / eligiblePot : 0,
    potRaiseTo,
    minRaiseTo,
    maxRaiseTo,
    playerStack: player.chips,
    playerStartingStack,
    voluntaryHandContribution,
    effectiveStack,
    spr: eligiblePot > 0 ? effectiveStack / eligiblePot : 0,
    legalActions: {
      fold: toCall > 0,
      check: toCall === 0,
      callAmount: toCall > 0 ? callAmount : null,
      raise: fullRaise ? { minAmount: minRaiseTo, maxAmount: maxRaiseTo } : null,
      allInAmount: canMoveAllIn ? stackRaiseTo : null,
    },
  }
}
