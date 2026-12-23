// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { Player, PlayerId, PublicGameState } from '@cpc/shared'

interface TablePlayersUpdate {
  state: PublicGameState
  initialDealerIndex: number | null
}

/** Apply a waiting-state seat change while preserving dealer anchors by player id. */
export function upsertWaitingPlayer(
  state: PublicGameState,
  initialDealerIndex: number | null,
  player: Player,
): TablePlayersUpdate {
  const dealerId = state.players[state.dealerIndex]?.id
  const initialDealerId = initialDealerIndex == null ? null : state.players[initialDealerIndex]?.id
  const exists = state.players.some((p) => p.id === player.id)
  const players = (
    exists
      ? state.players.map((p) =>
          p.id === player.id ? { ...player, status: 'waiting' as const, roundBet: 0 } : p,
        )
      : [...state.players, { ...player, status: 'waiting' as const, roundBet: 0 }]
  ).sort((left, right) => left.seatIndex - right.seatIndex)
  return {
    initialDealerIndex:
      initialDealerId == null
        ? initialDealerIndex
        : players.findIndex((candidate) => candidate.id === initialDealerId),
    state: {
      ...state,
      players,
      dealerIndex:
        dealerId == null ? 0 : players.findIndex((candidate) => candidate.id === dealerId),
    },
  }
}

export function removeWaitingPlayer(
  state: PublicGameState,
  initialDealerIndex: number | null,
  playerId: PlayerId,
): TablePlayersUpdate {
  const priorPlayers = state.players
  const removed = priorPlayers.find((player) => player.id === playerId)
  if (!removed) return { state, initialDealerIndex }
  const dealerId = priorPlayers[state.dealerIndex]?.id
  const initialDealerId = initialDealerIndex == null ? null : priorPlayers[initialDealerIndex]?.id
  const players = priorPlayers.filter((player) => player.id !== playerId)
  const nextSeat = players.findIndex((player) => player.seatIndex > removed.seatIndex)
  const successorIndex = nextSeat >= 0 ? nextSeat : 0
  const dealerIndex =
    players.length === 0
      ? 0
      : dealerId === playerId
        ? (successorIndex - 1 + players.length) % players.length
        : players.findIndex((player) => player.id === dealerId)
  const nextInitialDealerIndex =
    initialDealerId === playerId
      ? players.length === 0
        ? null
        : successorIndex
      : initialDealerId != null
        ? players.findIndex((player) => player.id === initialDealerId)
        : initialDealerIndex
  return {
    state: { ...state, players, dealerIndex },
    initialDealerIndex: nextInitialDealerIndex,
  }
}

export function dealerIndexInHand(state: PublicGameState, inHand: readonly Player[]): number {
  const dealer = state.players[state.dealerIndex]
  if (!dealer) return 0
  const idx = inHand.findIndex((p) => p.id === dealer.id)
  return idx >= 0 ? idx : 0
}

export function advanceDealerIndex(state: PublicGameState, eligible: readonly Player[]): number {
  const eligibleIds = new Set(eligible.map((p) => p.id))
  const n = state.players.length
  for (let i = 1; i <= n; i++) {
    const idx = (state.dealerIndex + i) % n
    if (eligibleIds.has(state.players[idx].id)) return idx
  }
  return state.dealerIndex
}

export function resolveInitialDealerIndex(
  state: PublicGameState,
  eligible: readonly Player[],
  preferredIndex: number,
): number {
  const eligibleIds = new Set(eligible.map((player) => player.id))
  const playerCount = state.players.length
  for (let offset = 0; offset < playerCount; offset++) {
    const index = (preferredIndex + offset) % playerCount
    if (eligibleIds.has(state.players[index].id)) return index
  }
  return preferredIndex
}
