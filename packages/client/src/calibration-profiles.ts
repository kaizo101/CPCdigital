import {
  CALLING_STATION_PERSONALITY,
  LAG_PERSONALITY,
  NIT_PERSONALITY,
  TAG_PERSONALITY,
} from './bot-tag'
import type { BotPersonality } from './bot-tag'
import type { BotArchetypeId } from './bot-archetypes'

export interface FormatConfig {
  name: string
  playerCount: number
  target: {
    vpip: [number, number]
    pfr: [number, number]
    threeBet: [number, number]
    cBet?: [number, number]
    aggressionFactor?: [number, number]
    wtsd?: [number, number]
    foldToCBet?: [number, number]
    turnCBet?: [number, number]
  }
}

export interface CalibrationProfile {
  name: string
  seed: string
  archetypeId: BotArchetypeId
  personality: BotPersonality
  formats: FormatConfig[]
}


const TAG_FORMATS: FormatConfig[] = [
  {
    name: 'Full Ring (9-max)',
    playerCount: 9,
    target: { vpip: [15, 21], pfr: [12, 18], threeBet: [6, 13], cBet: [60, 70], aggressionFactor: [2.0, 3.8], foldToCBet: [40, 52], turnCBet: [45, 54] },
  },
  {
    name: '6-max',
    playerCount: 6,
    target: { vpip: [22, 29], pfr: [18, 25], threeBet: [8, 15], cBet: [64, 74], aggressionFactor: [2.0, 3.8], foldToCBet: [38, 48], turnCBet: [48, 58] },
  },
  {
    name: 'Heads-up',
    playerCount: 2,
    target: { vpip: [45, 65], pfr: [35, 55], threeBet: [12, 22], cBet: [70, 80], aggressionFactor: [2.5, 10.0], foldToCBet: [40, 55], turnCBet: [42, 55] },
  },
]

const NIT_FORMATS: FormatConfig[] = [
  {
    name: 'Full Ring (9-max)',
    playerCount: 9,
    target: { vpip: [9, 15], pfr: [7, 12], threeBet: [3, 9], cBet: [50, 62], aggressionFactor: [2.0, 3.5], foldToCBet: [45, 60], turnCBet: [35, 42] },
  },
  {
    name: '6-max',
    playerCount: 6,
    target: { vpip: [13, 19], pfr: [10, 15], threeBet: [4, 10], cBet: [50, 62], aggressionFactor: [2.0, 3.5], foldToCBet: [55, 65], turnCBet: [38, 46] },
  },
  {
    name: 'Heads-up',
    playerCount: 2,
    target: { vpip: [30, 45], pfr: [16, 35], threeBet: [6, 13], cBet: [54, 64], aggressionFactor: [2.5, 8.0], foldToCBet: [50, 65], turnCBet: [35, 48] },
  },
]

const LAG_FORMATS: FormatConfig[] = [
  {
    name: 'Full Ring (9-max)',
    playerCount: 9,
    target: { vpip: [22, 31], pfr: [17, 26], threeBet: [8, 18], cBet: [65, 80], aggressionFactor: [1.8, 4.2], foldToCBet: [40, 48], turnCBet: [52, 62] },
  },
  {
    name: '6-max',
    playerCount: 6,
    target: { vpip: [28, 40], pfr: [22, 33], threeBet: [10, 20], cBet: [65, 80], aggressionFactor: [2.0, 4.2], foldToCBet: [38, 46], turnCBet: [55, 65] },
  },
  {
    name: 'Heads-up',
    playerCount: 2,
    target: { vpip: [65, 87], pfr: [45, 68], threeBet: [14, 28], cBet: [88, 98], aggressionFactor: [3.0, 10.0], foldToCBet: [30, 45], turnCBet: [50, 65] },
  },
]

const CALLING_STATION_FORMATS: FormatConfig[] = [
  {
    name: 'Full Ring (9-max)',
    playerCount: 9,
    target: { vpip: [28, 43], pfr: [5, 14], threeBet: [1, 8], cBet: [44, 54], aggressionFactor: [0.5, 2.0], foldToCBet: [28, 42], turnCBet: [28, 35] },
  },
  {
    name: '6-max',
    playerCount: 6,
    target: { vpip: [38, 56], pfr: [7, 17], threeBet: [2, 9], cBet: [44, 54], aggressionFactor: [0.5, 2.0], foldToCBet: [30, 40], turnCBet: [30, 38] },
  },
  {
    name: 'Heads-up',
    playerCount: 2,
    target: { vpip: [62, 85], pfr: [15, 36], threeBet: [2, 13], cBet: [38, 48], aggressionFactor: [1.0, 3.0], foldToCBet: [25, 40], turnCBet: [25, 38] },
  },
]

// Omaha (PLO) targets — higher VPIP, lower AF, more calling
const PLO_TAG_FORMATS: FormatConfig[] = [
  {
    name: 'Full Ring (9-max)',
    playerCount: 9,
    target: { vpip: [22, 33], pfr: [12, 20], threeBet: [5, 11], cBet: [35, 55], aggressionFactor: [1.5, 3.5], wtsd: [22, 32], foldToCBet: [45, 52], turnCBet: [40, 48] },
  },
  {
    name: '6-max',
    playerCount: 6,
    target: { vpip: [28, 39], pfr: [15, 24], threeBet: [7, 13], cBet: [35, 55], aggressionFactor: [1.5, 3.5], wtsd: [22, 32], foldToCBet: [42, 50], turnCBet: [42, 50] },
  },
  {
    name: 'Heads-up',
    playerCount: 2,
    target: { vpip: [45, 65], pfr: [30, 48], threeBet: [10, 20], cBet: [40, 60], aggressionFactor: [2.0, 5.0], wtsd: [22, 32], foldToCBet: [38, 52], turnCBet: [38, 52] },
  },
]

const PLO_NIT_FORMATS: FormatConfig[] = [
  {
    name: 'Full Ring (9-max)',
    playerCount: 9,
    target: { vpip: [14, 22], pfr: [8, 14], threeBet: [3, 7], cBet: [30, 50], aggressionFactor: [1.5, 3.5], wtsd: [22, 28], foldToCBet: [55, 65], turnCBet: [32, 40] },
  },
  {
    name: '6-max',
    playerCount: 6,
    target: { vpip: [18, 28], pfr: [10, 17], threeBet: [4, 9], cBet: [30, 50], aggressionFactor: [1.5, 4.0], wtsd: [22, 28], foldToCBet: [52, 62], turnCBet: [35, 42] },
  },
  {
    name: 'Heads-up',
    playerCount: 2,
    target: { vpip: [30, 45], pfr: [15, 30], threeBet: [6, 12], cBet: [35, 55], aggressionFactor: [2.0, 4.5], wtsd: [22, 28], foldToCBet: [45, 60], turnCBet: [32, 45] },
  },
]

const PLO_LAG_FORMATS: FormatConfig[] = [
  {
    name: 'Full Ring (9-max)',
    playerCount: 9,
    target: { vpip: [29, 40], pfr: [18, 28], threeBet: [8, 16], cBet: [40, 60], aggressionFactor: [2.0, 4.2], wtsd: [28, 34], foldToCBet: [38, 46], turnCBet: [45, 54] },
  },
  {
    name: '6-max',
    playerCount: 6,
    target: { vpip: [35, 48], pfr: [22, 32], threeBet: [9, 18], cBet: [40, 60], aggressionFactor: [2.0, 4.2], wtsd: [28, 34], foldToCBet: [36, 44], turnCBet: [48, 58] },
  },
  {
    name: 'Heads-up',
    playerCount: 2,
    target: { vpip: [50, 70], pfr: [35, 52], threeBet: [12, 24], cBet: [45, 65], aggressionFactor: [3.0, 8.0], wtsd: [28, 34], foldToCBet: [30, 45], turnCBet: [42, 58] },
  },
]

const PLO_CS_FORMATS: FormatConfig[] = [
  {
    name: 'Full Ring (9-max)',
    playerCount: 9,
    target: { vpip: [32, 48], pfr: [5, 14], threeBet: [0.5, 7], cBet: [20, 41], aggressionFactor: [0.5, 2.0], wtsd: [28, 45], foldToCBet: [30, 40], turnCBet: [22, 30] },
  },
  {
    name: '6-max',
    playerCount: 6,
    target: { vpip: [42, 60], pfr: [7, 17], threeBet: [1, 8], cBet: [20, 40], aggressionFactor: [0.5, 2.1], wtsd: [28, 45], foldToCBet: [28, 38], turnCBet: [25, 32] },
  },
  {
    name: 'Heads-up',
    playerCount: 2,
    target: { vpip: [60, 82], pfr: [15, 32], threeBet: [3, 12], cBet: [25, 45], aggressionFactor: [0.8, 2.5], wtsd: [28, 45], foldToCBet: [25, 42], turnCBet: [25, 38] },
  },
]

export const getCalibrationProfiles = (variant: string): CalibrationProfile[] => variant === 'omaha-high' ? [
  {
    name: 'TAG (PLO)',
    seed: 'tag-plo-calibration-v1',
    archetypeId: 'tag',
    personality: TAG_PERSONALITY,
    formats: PLO_TAG_FORMATS,
  },
  {
    name: 'Nit (PLO)',
    seed: 'nit-plo-calibration-v1',
    archetypeId: 'nit',
    personality: NIT_PERSONALITY,
    formats: PLO_NIT_FORMATS,
  },
  {
    name: 'LAG (PLO)',
    seed: 'lag-plo-calibration-v1',
    archetypeId: 'lag',
    personality: LAG_PERSONALITY,
    formats: PLO_LAG_FORMATS,
  },
  {
    name: 'Calling Station (PLO)',
    seed: 'cs-plo-calibration-v1',
    archetypeId: 'calling-station',
    personality: CALLING_STATION_PERSONALITY,
    formats: PLO_CS_FORMATS,
  },
] : [
  {
    name: 'TAG',
    seed: 'tag-calibration-v1',
    archetypeId: 'tag',
    personality: TAG_PERSONALITY,
    formats: TAG_FORMATS,
  },
  {
    name: 'Nit',
    seed: 'nit-calibration-v1',
    archetypeId: 'nit',
    personality: NIT_PERSONALITY,
    formats: NIT_FORMATS,
  },
  {
    name: 'LAG',
    seed: 'lag-calibration-v1',
    archetypeId: 'lag',
    personality: LAG_PERSONALITY,
    formats: LAG_FORMATS,
  },
  {
    name: 'Calling Station',
    seed: 'calling-station-calibration-v1',
    archetypeId: 'calling-station',
    personality: CALLING_STATION_PERSONALITY,
    formats: CALLING_STATION_FORMATS,
  },
]
