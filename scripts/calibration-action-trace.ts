import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  CALIBRATION_ACTION_TRACE_MARKER,
  exactCalibrationDifferences,
} from '../packages/client/src/calibration-regression'

const HANDS_PER_FORMAT = 20
const BASELINE_PATH = join(process.cwd(), 'calibration', 'v0.8.3-pre-refactor-20-hand-actions.json')
const UPDATE_BASELINE = process.argv.includes('--update')

interface ActionTraceEntry {
  variant: 'texas-holdem' | 'omaha-high'
  archetype: string
  format: string
  hands: string[]
}

interface ActionTraceSnapshot {
  schemaVersion: number
  handsPerFormat: number
  entries: ActionTraceEntry[]
}

function runVariant(variant: ActionTraceEntry['variant']): ActionTraceSnapshot {
  const result = spawnSync(process.execPath, [
    '--import',
    'tsx',
    join(process.cwd(), 'packages/client/src/simulation.ts'),
  ], {
    cwd: process.cwd(),
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    env: {
      ...process.env,
      CALIB_VARIANT: variant,
      CALIB_HANDS: String(HANDS_PER_FORMAT),
      CALIB_SEED_SALT: '',
      CALIB_BIG_BLIND: '20',
      CALIB_SMALL_BLIND: '10',
      CALIB_STARTING_CHIPS: '2000',
      CALIB_PROFILE: '',
      CALIB_FORMAT: '',
      CALIB_JSON: '0',
      CALIB_DETAIL: '0',
      CALIB_TRACE: '0',
      CALIB_ACTION_TRACE: '1',
    },
  })

  if (result.error || result.status !== 0) {
    process.stdout.write(result.stdout)
    process.stderr.write(result.stderr)
    throw new Error(`${variant} action trace failed: ${result.error?.message ?? `exit status ${result.status}`}`)
  }
  const line = result.stdout.split(/\r?\n/).find(value => value.startsWith(CALIBRATION_ACTION_TRACE_MARKER))
  if (!line) throw new Error(`${variant} did not emit an action trace`)
  return JSON.parse(line.slice(CALIBRATION_ACTION_TRACE_MARKER.length)) as ActionTraceSnapshot
}

console.log(`Running deterministic ${HANDS_PER_FORMAT}-hand action traces...`)
const nlhe = runVariant('texas-holdem')
console.log('  NLHE: 12 combinations completed')
const plo = runVariant('omaha-high')
console.log('  PLO:  12 combinations completed')

const current: ActionTraceSnapshot = {
  schemaVersion: nlhe.schemaVersion,
  handsPerFormat: HANDS_PER_FORMAT,
  entries: [...nlhe.entries, ...plo.entries],
}
if (current.entries.length !== 24 || current.entries.some(entry => entry.hands.length !== HANDS_PER_FORMAT)) {
  throw new Error('Incomplete action trace; expected 24 combinations with 20 hands each')
}

if (UPDATE_BASELINE) {
  writeFileSync(BASELINE_PATH, `${JSON.stringify(current, null, 2)}\n`)
  console.log(`Updated action trace baseline: ${BASELINE_PATH}`)
} else {
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as ActionTraceSnapshot
  const differences = exactCalibrationDifferences(baseline, current)
  for (const difference of differences) console.error(`ERROR ${difference}`)
  console.log(`Action trace regression: ${current.entries.length} combinations, ${differences.length} reported differences.`)
  if (differences.length > 0) process.exitCode = 1
}
