/** The ten Investability gates, each scored 0–5. */
export const GATE_KEYS = [
  'g1_moat', 'g2_owner_earnings', 'g3_capital_efficiency', 'g4_innovation',
  'g5_execution_track', 'g6_sector_winds', 'g7_governance', 'g8_supply_regulatory',
  'g9_market_cap', 'g10_capital_discipline',
] as const

export type GateKey = typeof GATE_KEYS[number]
export type GateScores = Record<GateKey, number>
