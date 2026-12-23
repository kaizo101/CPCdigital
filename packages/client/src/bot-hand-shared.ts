// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

/** Rank conversion shared by NLHE and PLO; variant hand-selection rules stay separate. */
export function cardRankValue(rank: string): number {
  const values: Record<string, number> = {
    '2': 2,
    '3': 3,
    '4': 4,
    '5': 5,
    '6': 6,
    '7': 7,
    '8': 8,
    '9': 9,
    T: 10,
    J: 11,
    Q: 12,
    K: 13,
    A: 14,
  }
  return values[rank] ?? 0
}
