// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { Card, HandEvent, HandResult, Player, PlayerId, SidePot } from '@cpc/shared'
import { describeWinningHand, findWinnerIndices } from './hand-evaluator'

type PotAwardEvent = Extract<HandEvent, { type: 'PotAwarded' }>

export interface ShowdownAwards {
  awards: HandResult[]
  awardEvents: PotAwardEvent[]
}

/** Calculate awards without mutating stacks or the authoritative hand history. */
export function resolveShowdownAwards(
  sidePots: readonly SidePot[],
  holeCards: ReadonlyMap<PlayerId, Card[]>,
  community: Card[],
  players: readonly Player[],
  dealerIndex: number,
): ShowdownAwards {
  const awards: HandResult[] = []
  const awardEvents: PotAwardEvent[] = []

  for (const [potIndex, pot] of sidePots.entries()) {
    const { eligiblePlayerIds, amount } = pot
    if (eligiblePlayerIds.length === 0) {
      throw new Error('Cannot award a side pot without eligible players')
    }

    if (eligiblePlayerIds.length === 1) {
      const award = { playerId: eligiblePlayerIds[0], amount, handName: '' }
      awards.push(award)
      awardEvents.push({
        type: 'PotAwarded',
        potIndex,
        potType: potIndex === 0 ? 'main' : 'side',
        ...award,
        isSplit: false,
      })
      continue
    }

    const handsToEval = eligiblePlayerIds.map((id) => ({
      holeCards: holeCards.get(id)!,
      communityCards: community,
    }))
    const winnerIdxs = findWinnerIndices(handsToEval)
    const amountCents = Math.round(roundCents(amount) * 100)
    const shareCents = Math.floor(amountCents / winnerIdxs.length)
    let remainderCents = amountCents - shareCents * winnerIdxs.length
    const winnerPlayerIds = orderPlayerIdsLeftOfDealer(
      winnerIdxs.map((index) => eligiblePlayerIds[index]),
      players,
      dealerIndex,
    )

    for (const pid of winnerPlayerIds) {
      const losingHoleCards = eligiblePlayerIds
        .filter((opponentId) => !winnerPlayerIds.includes(opponentId))
        .map((opponentId) => holeCards.get(opponentId)!)
      const handName = describeWinningHand(holeCards.get(pid)!, community, losingHoleCards)
      const awardCents = shareCents + (remainderCents > 0 ? 1 : 0)
      remainderCents = Math.max(0, remainderCents - 1)
      const amount = awardCents / 100
      const award = { playerId: pid, amount, handName }
      awards.push(award)
      awardEvents.push({
        type: 'PotAwarded',
        potIndex,
        potType: potIndex === 0 ? 'main' : 'side',
        ...award,
        isSplit: winnerPlayerIds.length > 1,
      })
    }
  }

  return { awards, awardEvents }
}

function orderPlayerIdsLeftOfDealer(
  playerIds: PlayerId[],
  players: readonly Player[],
  dealerIndex: number,
): PlayerId[] {
  const playerCount = players.length
  return [...playerIds].sort((leftId, rightId) => {
    const leftIndex = players.findIndex((player) => player.id === leftId)
    const rightIndex = players.findIndex((player) => player.id === rightId)
    const leftDistance = (leftIndex - dealerIndex + playerCount) % playerCount || playerCount
    const rightDistance = (rightIndex - dealerIndex + playerCount) % playerCount || playerCount
    return leftDistance - rightDistance
  })
}

function roundCents(amount: number): number {
  return Math.round(amount * 100) / 100
}
