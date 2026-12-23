import { describe, expect, it } from 'vitest'
import type { Player } from '@cpc/shared'
import { PokerGame } from './game'
import { TEXAS_HOLDEM } from './variants/texas-holdem'
import {
  blindPositions,
  hasRaiseRights,
  postflopActionQueue,
  reopenActionQueue,
} from './betting-round'

const players: Player[] = Array.from({ length: 4 }, (_, index) => ({
  id: `p${index}`,
  name: `p${index}`,
  role: 'player',
  chips: 1000,
  seatIndex: index,
  isConnected: true,
  isSittingOut: false,
  status: 'active',
  roundBet: 0,
}))

const state = new PokerGame(players, { smallBlind: 10, bigBlind: 20 }).getPublicState()

describe('betting-round boundary', () => {
  it('keeps the dealer/small blind first heads-up and acts after the big blind multiway', () => {
    expect(blindPositions(2, 1)).toEqual({
      smallBlindIndex: 1,
      bigBlindIndex: 0,
      firstActorIndex: 1,
    })
    expect(blindPositions(6, 2)).toEqual({
      smallBlindIndex: 3,
      bigBlindIndex: 4,
      firstActorIndex: 5,
    })
  })

  it('anchors postflop order to the folded physical dealer', () => {
    const phase = TEXAS_HOLDEM.phases[1]
    if (phase.kind !== 'betting') throw new Error('Expected betting phase')
    const withFoldedDealer = {
      ...state,
      dealerIndex: 2,
      players: players.map((player) => ({
        ...player,
        status: player.id === 'p2' ? ('folded' as const) : ('active' as const),
      })),
    }
    expect(postflopActionQueue(withFoldedDealer, phase)).toEqual(['p3', 'p0', 'p1'])
  })

  it('appends only players still owing a response and reopens exactly at a full raise', () => {
    expect(
      reopenActionQueue(
        { ...state, players },
        ['p3'],
        new Map([
          ['p0', 20],
          ['p1', 60],
          ['p2', 40],
          ['p3', 20],
        ]),
        60,
        'p1',
      ),
    ).toEqual(['p3', 'p2', 'p0'])
    const lastBet = new Map([['p0', 20]])
    const lastMinimum = new Map([['p0', 40]])
    expect(hasRaiseRights('p0', 59, 20, lastBet, lastMinimum)).toBe(false)
    expect(hasRaiseRights('p0', 60, 20, lastBet, lastMinimum)).toBe(true)
    expect(hasRaiseRights('p1', 60, 20, lastBet, lastMinimum)).toBe(true)
  })
})
