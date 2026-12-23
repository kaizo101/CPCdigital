import type { CalibrationProfile, FormatConfig } from './calibration-profiles'
import { calibrationPercentage, calibrationInvariantViolations } from './calibration-metrics'
import {
  assessCalibrationRelease,
  type CalibrationObservations,
  type CalibrationReleaseAssessment,
  type CalibrationRunEntry,
} from './calibration-release-assessment'
import { resolveTableFormat } from './bot-table-format'
import { HAND_STRENGTH_CATEGORIES, type SimulationStats } from './simulation-stats'

function targetLabel(value: number, target: [number, number], denominator: number): string {
  if (denominator === 0) return 'not evaluable'
  if (value < target[0]) return 'too tight'
  if (value > target[1]) return 'too loose'
  return 'in range'
}

function measured(value: number, denominator: number, digits: number): string {
  return denominator === 0 ? 'n/a' : value.toFixed(digits)
}

function measuredPercent(value: number, denominator: number, digits: number): string {
  return denominator === 0 ? 'n/a' : `${value.toFixed(digits)}%`
}

export function createRegressionEntry(
  profile: CalibrationProfile,
  format: FormatConfig,
  stats: SimulationStats,
  variantId: string,
): CalibrationRunEntry {
  let cBetOpportunities = 0
  let cBets = 0
  for (const position of ['early', 'middle', 'late', 'blinds'] as const) {
    cBetOpportunities += stats.positions[position].cBetOpps
    cBets += stats.positions[position].cBets
  }

  const postflop = stats.postflop
  const observations: CalibrationObservations = {
    vpip: { numerator: stats.vpipHands, denominator: stats.playerHands },
    pfr: { numerator: stats.pfrHands, denominator: stats.playerHands },
    threeBet: { numerator: stats.threeBets, denominator: stats.threeBetOpportunities },
    cBet: { numerator: cBets, denominator: cBetOpportunities },
    foldToCBet: { numerator: postflop.foldToCBets, denominator: postflop.foldToCBetOpps },
    turnCBet: { numerator: postflop.turnCBets, denominator: postflop.turnCBetOpps },
    wtsd: { numerator: postflop.wentToShowdown, denominator: postflop.handsSeenFlop },
    aggressionFactor: { numerator: postflop.betsAndRaises, denominator: postflop.calls },
  }
  return {
    variant: variantId === 'omaha-high' ? 'omaha-high' : 'texas-holdem',
    archetype: profile.archetypeId,
    format: resolveTableFormat(format.playerCount),
    hands: stats.handsPlayed,
    observations,
    targetRanges: format.target,
    metrics: {
      vpip: calibrationPercentage(stats.vpipHands, stats.playerHands),
      pfr: calibrationPercentage(stats.pfrHands, stats.playerHands),
      threeBet: calibrationPercentage(stats.threeBets, stats.threeBetOpportunities),
      cBet: calibrationPercentage(cBets, cBetOpportunities),
      foldToCBet: calibrationPercentage(postflop.foldToCBets, postflop.foldToCBetOpps),
      turnCBet: calibrationPercentage(postflop.turnCBets, postflop.turnCBetOpps),
      wtsd: calibrationPercentage(postflop.wentToShowdown, postflop.handsSeenFlop),
      aggressionFactor: postflop.calls > 0 ? postflop.betsAndRaises / postflop.calls : 0,
    },
    invariants: {
      invalidActions: stats.actionErrors,
      deepOpenShoves: stats.deepOpenShoves,
      uncommittedDeepShoves: stats.uncommittedDeepShoves,
      metricViolations: [
        ...calibrationInvariantViolations({
          threeBets: stats.threeBets,
          threeBetOpportunities: stats.threeBetOpportunities,
          cBets,
          cBetOpportunities,
          foldToCBets: postflop.foldToCBets,
          foldToCBetOpportunities: postflop.foldToCBetOpps,
          handsSeenFlop: postflop.handsSeenFlop,
          handsSeenTurn: postflop.handsSeenTurn,
          handsSeenRiver: postflop.handsSeenRiver,
          wentToShowdown: postflop.wentToShowdown,
          wonAtShowdown: postflop.wonAtShowdown,
        }),
        ...stats.showdownDiagnostics.violations(postflop.handsSeenFlop, postflop.wentToShowdown),
      ],
    },
  }
}

export function printStats(
  format: FormatConfig,
  stats: SimulationStats,
  regressionEntry: CalibrationRunEntry,
  options: { detail: boolean; wtsdDetail: boolean },
): CalibrationReleaseAssessment {
  const { vpip, pfr, threeBet } = regressionEntry.metrics

  console.log(`\n=== ${format.name} ===`)
  console.log(
    `Hands: ${stats.handsPlayed.toLocaleString('en-US')} · Player-hands: ${stats.playerHands.toLocaleString('en-US')} · ${stats.durationMs}ms`,
  )
  const averageActiveOpponents =
    stats.postflop.activeOpponentSamples > 0
      ? stats.postflop.activeOpponentTotal / stats.postflop.activeOpponentSamples
      : 0
  console.log(
    `Table format: ${resolveTableFormat(format.playerCount)} (${format.playerCount} seats) · ` +
      `Avg active opponents/postflop decision: ${averageActiveOpponents.toFixed(2)}`,
  )
  console.log(
    `VPIP: ${measuredPercent(vpip, stats.playerHands, 2)} (target ${format.target.vpip.join('–')}%, ${targetLabel(vpip, format.target.vpip, stats.playerHands)}; ${stats.vpipHands}/${stats.playerHands} player-hands)`,
  )
  console.log(
    `PFR:  ${measuredPercent(pfr, stats.playerHands, 2)} (target ${format.target.pfr.join('–')}%, ${targetLabel(pfr, format.target.pfr, stats.playerHands)}; ${stats.pfrHands}/${stats.playerHands} player-hands)`,
  )
  console.log(
    `3-bet: ${measuredPercent(threeBet, stats.threeBetOpportunities, 2)} ` +
      `(target ${format.target.threeBet.join('–')}%, ${targetLabel(threeBet, format.target.threeBet, stats.threeBetOpportunities)}; ` +
      `${stats.threeBets}/${stats.threeBetOpportunities} opportunities)`,
  )
  if (options.detail) {
    const categorySummary = HAND_STRENGTH_CATEGORIES.map((category) => {
      const values = stats.threeBetByCategory[category]
      return values.opportunities > 0
        ? `${category} ${values.threeBets}/${values.opportunities} ` +
            `(${calibrationPercentage(values.threeBets, values.opportunities).toFixed(1)}%)`
        : null
    })
      .filter((value): value is string => value !== null)
      .join(' · ')
    console.log(`3-bet by category: ${categorySummary}`)
  }

  if (options.wtsdDetail) {
    const diagnostics = stats.showdownDiagnostics
    const segmentLabel = (segment: { flopSeen: number; showdowns: number }) =>
      `${calibrationPercentage(segment.showdowns, segment.flopSeen).toFixed(1)}% ` +
      `(${segment.showdowns}/${segment.flopSeen})`
    console.log(
      `WTSD paths: all-in ${diagnostics.paths['all-in']} · ` +
        `call-down ${diagnostics.paths['call-down']} · ` +
        `aggressor ${diagnostics.paths['aggressor-to-showdown']} · ` +
        `check-down ${diagnostics.paths['check-down']}`,
    )
    console.log(
      `WTSD by role: PFA ${segmentLabel(diagnostics.byRole.pfa)} · ` +
        `non-PFA ${segmentLabel(diagnostics.byRole['non-pfa'])}`,
    )
    console.log(
      `WTSD by field: HU ${segmentLabel(diagnostics.byOpponents['heads-up'])} · ` +
        `3-way ${segmentLabel(diagnostics.byOpponents['three-way'])} · ` +
        `multiway ${segmentLabel(diagnostics.byOpponents.multiway)}`,
    )
    console.log('Fold exits (street|role|category|price|field):')
    for (const exit of diagnostics.foldExits()) console.log(`  ${exit.key}: ${exit.count}`)
  }

  console.log('Positions:')
  for (const position of ['early', 'middle', 'late', 'blinds'] as const) {
    const positionStats = stats.positions[position]
    if (positionStats.hands === 0) continue
    console.log(
      `  ${position.padEnd(7)} ${positionStats.hands.toString().padStart(6)} hands · ` +
        `VPIP ${calibrationPercentage(positionStats.vpipHands, positionStats.hands).toFixed(2).padStart(5)}% · ` +
        `PFR ${calibrationPercentage(positionStats.pfrHands, positionStats.hands).toFixed(2).padStart(5)}%`,
    )
  }

  const totalActions = Object.values(stats.actions).reduce((sum, count) => sum + count, 0)
  const actionSummary = Object.entries(stats.actions)
    .map(([action, count]) => `${action} ${calibrationPercentage(count, totalActions).toFixed(1)}%`)
    .join(' · ')
  console.log(`Actions: ${actionSummary}`)
  console.log(`Non-short open shoves: ${stats.deepOpenShoves}`)
  console.log(`Uncommitted deep shoves: ${stats.uncommittedDeepShoves}`)

  // Postflop metrics
  const pf = stats.postflop
  let totalCBetOpps = 0
  let totalCBets = 0
  for (const pos of ['early', 'middle', 'late', 'blinds'] as const) {
    totalCBetOpps += stats.positions[pos].cBetOpps
    totalCBets += stats.positions[pos].cBets
  }
  const { cBet, foldToCBet, turnCBet, aggressionFactor: af, wtsd } = regressionEntry.metrics
  const wssd = calibrationPercentage(pf.wonAtShowdown, pf.wentToShowdown)
  const invariantViolations = regressionEntry.invariants.metricViolations

  console.log(
    `C-Bet: ${measuredPercent(cBet, totalCBetOpps, 1)} (${totalCBets}/${totalCBetOpps} opportunities)` +
      (format.target.cBet
        ? ` (target ${format.target.cBet.join('–')}%, ${targetLabel(cBet, format.target.cBet, totalCBetOpps)})`
        : ''),
  )
  console.log(
    `Fold-to-CBet: ${measuredPercent(foldToCBet, pf.foldToCBetOpps, 1)} (${pf.foldToCBets}/${pf.foldToCBetOpps} opportunities)` +
      (format.target.foldToCBet
        ? ` (target ${format.target.foldToCBet.join('–')}%, ${targetLabel(foldToCBet, format.target.foldToCBet, pf.foldToCBetOpps)})`
        : ''),
  )
  console.log(
    `Turn C-Bet: ${measuredPercent(turnCBet, pf.turnCBetOpps, 1)} (${pf.turnCBets}/${pf.turnCBetOpps} opportunities)` +
      (format.target.turnCBet
        ? ` (target ${format.target.turnCBet.join('–')}%, ${targetLabel(turnCBet, format.target.turnCBet, pf.turnCBetOpps)})`
        : ''),
  )
  console.log(
    `AF: ${measured(af, pf.calls, 2)} (${pf.betsAndRaises} aggressive/${pf.calls} calls)` +
      (format.target.aggressionFactor
        ? ` (target ${format.target.aggressionFactor.join('–')}, ${targetLabel(af, format.target.aggressionFactor, pf.calls)})`
        : ''),
  )
  console.log(
    `WTSD: ${measuredPercent(wtsd, pf.handsSeenFlop, 1)} (${pf.wentToShowdown}/${pf.handsSeenFlop} flop-seen)` +
      (format.target.wtsd
        ? ` (target ${format.target.wtsd.join('–')}%, ${targetLabel(wtsd, format.target.wtsd, pf.handsSeenFlop)})`
        : ''),
  )
  console.log(`W$SD: ${wssd.toFixed(1)}%`)
  console.log(`Invalid-action fallbacks: ${stats.actionErrors}`)
  if (invariantViolations.length > 0) {
    console.log(`Metric invariant violations: ${invariantViolations.join('; ')}`)
  }

  const afLabel = (values: { aggressive: number; calls: number }) =>
    `${values.calls > 0 ? (values.aggressive / values.calls).toFixed(2) : 'n/a'} (${values.aggressive}/${values.calls})`
  console.log(
    `AF by street: flop ${afLabel(pf.aggressionByStreet.flop)} · ` +
      `turn ${afLabel(pf.aggressionByStreet.turn)} · river ${afLabel(pf.aggressionByStreet.river)}`,
  )
  console.log(
    `AF by role: PFA ${afLabel(pf.aggressionByRole.pfa)} · ` +
      `non-PFA ${afLabel(pf.aggressionByRole['non-pfa'])}`,
  )
  console.log(
    `AF by pressure: facing-bet ${afLabel(pf.aggressionByPressure['facing-bet'])} · ` +
      `open-action ${afLabel(pf.aggressionByPressure['open-action'])}`,
  )

  if (options.detail) {
    console.log(
      `Showdown funnel: flop ${pf.handsSeenFlop} · turn ${pf.handsSeenTurn} · ` +
        `river ${pf.handsSeenRiver} · showdown ${pf.wentToShowdown}`,
    )
  }

  if (process.env.CALIB_TRACE === '1' && stats.decisionTrace) {
    console.log('\n  3-Bet opportunities by acting position:')
    for (const [position, values] of Object.entries(stats.threeBetByPosition)) {
      console.log(`    ${position}: ${values.threeBets}/${values.opportunities}`)
    }
    console.log('\n  Fold-to-C-Bet opportunities by flop aggression depth:')
    for (const [depth, values] of Object.entries(pf.foldToCBetByAggressionDepth)) {
      console.log(`    depth ${depth}: ${values.folds}/${values.opportunities}`)
    }
    console.log('  Fold-to-C-Bet opportunities by objective hand category:')
    for (const [category, values] of Object.entries(pf.foldToCBetByCategory)) {
      console.log(`    ${category}: ${values.folds}/${values.opportunities}`)
    }
    console.log('  Fold-to-C-Bet opportunities by objective hand shape:')
    for (const [shape, values] of Object.entries(pf.foldToCBetByHandShape)) {
      console.log(`    ${shape}: ${values.folds}/${values.opportunities}`)
    }
    console.log('  Fold-to-C-Bet opportunities by call-to-pot price:')
    for (const [price, values] of Object.entries(pf.foldToCBetByPrice)) {
      console.log(`    ${price}: ${values.folds}/${values.opportunities}`)
    }
    console.log('\n  Turn C-Bet opportunities by objective hand category:')
    for (const category of HAND_STRENGTH_CATEGORIES) {
      const { opportunities, bets } = pf.turnCBetByCategory[category]
      if (opportunities > 0) console.log(`    ${category}: ${bets}/${opportunities}`)
    }
    for (const streetKey of ['preflop', 'flop', 'turn', 'river']) {
      const byCat = stats.decisionTrace[streetKey]
      if (!byCat) continue
      console.log(`\n  Trace ${streetKey}:`)
      for (const catKey of Object.keys(byCat)) {
        const acts = byCat[catKey]
        const total = Object.values(acts).reduce((sum, count) => sum + count, 0)
        if (total === 0) continue
        const parts = Object.entries(acts)
          .map(([a, c]) => `${a} ${((c / total) * 100).toFixed(0)}%`)
          .join(' · ')
        console.log(`    ${catKey.padEnd(9)} n=${total}  ${parts}`)
      }
    }
    if (stats.selectionTrace && Object.keys(stats.selectionTrace).length > 0) {
      console.log('\n  Selection plausibility (85% window):')
      for (const [key, trace] of Object.entries(stats.selectionTrace)) {
        const averagePlausible = trace.plausibleCandidates / Math.max(1, trace.samples)
        const averageGap =
          trace.utilityGapSamples > 0 ? trace.utilityGapTotal / trace.utilityGapSamples : 0
        const forcedRate = (trace.forcedSingleCandidate / Math.max(1, trace.samples)) * 100
        console.log(
          `    ${key} n=${trace.samples} · plausible ${averagePlausible.toFixed(2)} · ` +
            `gap ${averageGap.toFixed(2)} · single ${forcedRate.toFixed(1)}%`,
        )
      }
    }
  }

  const assessment = assessCalibrationRelease(
    regressionEntry,
    regressionEntry.targetRanges,
    regressionEntry.observations,
  )
  const outside = assessment.targetFindings.filter((finding) => finding.status === 'outside')
  const notEvaluable = assessment.targetFindings.filter(
    (finding) => finding.status === 'not-evaluable',
  )
  console.log(
    `Target corridor diagnostics: ${outside.length} outside, ${notEvaluable.length} not evaluable (non-blocking)`,
  )
  if (outside.length > 0) {
    console.log(
      `  Outside: ${outside.map((finding) => `${finding.metric} ${finding.value.toFixed(2)} vs ${finding.target.join('–')}`).join(' · ')}`,
    )
  }
  if (notEvaluable.length > 0)
    console.log(`  Not evaluable: ${notEvaluable.map((finding) => finding.metric).join(', ')}`)
  if (assessment.structuralViolations.length > 0) {
    console.log(`Structural violations (blocking): ${assessment.structuralViolations.join('; ')}`)
  }
  return assessment
}
