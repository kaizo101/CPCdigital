import type { RandomSource } from '@cpc/poker-engine'
import type { DecisionComplexity } from '../bot-decision-complexity'
import {
  getBotTiming,
  planBotDecisionTiming,
  sampleTargetReactionMs,
  type BotDecisionTiming,
} from '../bot-timing'

/** Owns only the pending bot action delay; game state remains in the runner. */
export class RunnerBotTiming {
  private timer: ReturnType<typeof setTimeout> | null = null

  now(): number {
    return globalThis.performance?.now() ?? Date.now()
  }

  plan(
    random: RandomSource,
    complexity: Pick<DecisionComplexity, 'score' | 'difficultAllIn'>,
    variantId: string,
    decisionStartedAt: number,
  ): BotDecisionTiming {
    const timingPolicy = getBotTiming(variantId)
    const targetReactionMs = sampleTargetReactionMs(random, complexity, timingPolicy)
    return planBotDecisionTiming(targetReactionMs, this.now() - decisionStartedAt)
  }

  schedule(delayMs: number, action: () => void): void {
    this.timer = setTimeout(action, delayMs)
  }

  cancelPending(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}
