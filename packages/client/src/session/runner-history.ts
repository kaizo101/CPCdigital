import type { PokerGame } from '@cpc/poker-engine'
import type { Card } from '@cpc/shared'
import type {
  CompactBotDebugDecisionV4,
  CompactDecisionSnapshot,
  SessionDebugHandV4,
  SessionHistoryEvent,
} from './session-debug-record'

/** Owns incremental hand recording; the runner retains session and timer control. */
export class RunnerHistoryRecorder {
  private sessionEvents: SessionHistoryEvent[] = []
  private snapshots: CompactDecisionSnapshot[] = []
  private hands: SessionDebugHandV4[] = []
  private previousSnapshotActionCountPerHand = new Map<number, number>()
  private capturedHandEventCount = 0
  private capturedDecisionSnapshotCount = 0

  get sessionHistory(): readonly SessionHistoryEvent[] {
    return this.sessionEvents
  }

  get decisionSnapshots(): readonly CompactDecisionSnapshot[] {
    return this.snapshots
  }

  get debugHands(): readonly SessionDebugHandV4[] {
    return this.hands
  }

  resetSession(): void {
    this.sessionEvents = []
    this.snapshots = []
    this.hands = []
    this.previousSnapshotActionCountPerHand.clear()
    this.capturedHandEventCount = 0
    this.capturedDecisionSnapshotCount = 0
  }

  prepareHand(): void {
    this.capturedHandEventCount = 0
    this.capturedDecisionSnapshotCount = 0
    this.snapshots = []
    this.previousSnapshotActionCountPerHand.clear()
  }

  startHand(handNumber: number, privateCards: Record<string, Card[]>): void {
    this.hands.push({
      recordType: 'hand',
      handNumber,
      privateCards,
      events: [],
      botDecisions: [],
    })
  }

  recordBotDecision(decision: CompactBotDebugDecisionV4): void {
    this.hands.at(-1)?.botDecisions.push(decision)
  }

  captureSessionHistory(game: PokerGame | null, handNumber: number): void {
    if (!game || handNumber === 0) return
    const handEvents = game.getPublicHandHistory()
    for (const event of handEvents.slice(this.capturedHandEventCount)) {
      this.sessionEvents.push({ handNumber, event })
      this.hands.at(-1)?.events.push(event)
    }
    this.capturedHandEventCount = handEvents.length
  }

  captureDecisionSnapshots(game: PokerGame | null, handNumber: number): void {
    if (!game || handNumber === 0) return
    const snapshots = game.getPrivateDecisionSnapshots()
    let previousCount = this.previousSnapshotActionCountPerHand.get(handNumber) ?? 0

    for (const snapshot of snapshots.slice(this.capturedDecisionSnapshotCount)) {
      const currentActionHistoryLength = snapshot.actionHistory.length
      const newEvents = snapshot.actionHistory.slice(previousCount)

      this.snapshots.push({
        decisionIndex: snapshot.decisionIndex,
        handNumber,
        playerId: snapshot.playerId,
        visibleState: snapshot.visibleState,
        ownCards: snapshot.ownCards,
        bettingContext: snapshot.bettingContext,
        position: snapshot.position,
        newActionHistoryEvents: newEvents,
        chosenAction: snapshot.chosenAction,
        source: snapshot.source,
      })

      previousCount = currentActionHistoryLength
    }

    this.previousSnapshotActionCountPerHand.set(handNumber, previousCount)
    this.capturedDecisionSnapshotCount = snapshots.length
  }
}
