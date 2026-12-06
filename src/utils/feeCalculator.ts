export const DEFAULT_TEAM_CREATION_FEE = 49000;
export const TEAM_CREATION_REF_BASE = 1000000;
export const DEFAULT_PROFIT_FEE_PERCENT = 5;

export interface MatchFeeBreakdown {
  totalCollected: number;
  pitchRentalFee: number;
  teamProfit: number;
  platformFeeRate: number;
  platformFee: number;
  ownerReceives: number;
  ownerWalletPayout: number;
}

/**
 * Exact Website Fee Formula:
 * - teamCreationFee = 49000 (one-time per team, no monthly fee, 4.9% ref on 1,000,000 VND)
 * - totalCollected = playerCount * playerFee (+ retained cancellation fees on settlement)
 * - teamProfit = totalCollected - pitchRentalFee
 * - platformFee = Math.max(0, teamProfit) * (platformFeeRate / 100) [default 5%, post-completion only]
 * - ownerReceives = teamProfit - platformFee
 */
export function calculateMatchFeeBreakdown(params: {
  totalCollected: number;
  pitchRentalFee: number;
  platformFeeRate?: number;
}): MatchFeeBreakdown {
  const totalCollected = Math.max(0, Math.round(Number(params.totalCollected) || 0));
  const pitchRentalFee = Math.max(0, Math.round(Number(params.pitchRentalFee) || 0));
  const rawRate = Number(params.platformFeeRate);
  const platformFeeRate =
    Number.isFinite(rawRate) && rawRate >= 0 && rawRate <= 100
      ? rawRate
      : DEFAULT_PROFIT_FEE_PERCENT;

  const teamProfit = totalCollected - pitchRentalFee;
  const platformFee = Math.round(Math.max(0, teamProfit) * (platformFeeRate / 100));
  const ownerReceives = teamProfit - platformFee;
  const ownerWalletPayout = Math.max(0, totalCollected - platformFee);

  return {
    totalCollected,
    pitchRentalFee,
    teamProfit,
    platformFeeRate,
    platformFee,
    ownerReceives,
    ownerWalletPayout,
  };
}

export function getTeamCreationRefRatioPercent(
  creationFee: number = DEFAULT_TEAM_CREATION_FEE
): string {
  const ratio = (Math.max(0, Number(creationFee) || 0) / TEAM_CREATION_REF_BASE) * 100;
  return ratio.toFixed(1).replace('.', ',');
}
