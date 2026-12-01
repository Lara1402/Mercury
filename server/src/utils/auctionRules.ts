export type PlayerCategory = "MARQUEE" | "ELITE" | "CHALLENGER" | "RISING_STAR";

export const PLAYER_CATEGORIES: readonly PlayerCategory[] = [
  "MARQUEE",
  "ELITE",
  "CHALLENGER",
  "RISING_STAR",
];

export const CATEGORY_BASE_PRICE_KP: Record<PlayerCategory, number> = {
  MARQUEE: 4000,
  ELITE: 3000,
  CHALLENGER: 2000,
  RISING_STAR: 1000,
};

export const DEFAULT_INITIAL_OWNER_KP = 20000;
export const TEAM_MIN_SQUAD_SIZE = 4;
export const TEAM_MAX_SQUAD_SIZE = 5;
export const TEAM_MIN_FIRST_YEAR = 2;
export const TEAM_MIN_SECOND_YEAR = 1;

export const BID_INCREMENT_THRESHOLD_KP = 5000;
export const LOW_BID_INCREMENT_KP = 250;
export const HIGH_BID_INCREMENT_KP = 500;

export function getBasePriceForCategory(category: PlayerCategory): number {
  return CATEGORY_BASE_PRICE_KP[category];
}

export function deriveCategoryFromRating(rating: number | null | undefined): PlayerCategory {
  const val = rating ?? 0;
  if (val >= 2000) return "MARQUEE";
  if (val >= 1800) return "ELITE";
  if (val >= 1550) return "CHALLENGER";
  return "RISING_STAR";
}

/**
 * Dynamic bidding increment rule:
 * - Below 5,000 KP: configured increment (250 KP default)
 * - 5,000 KP and above: at least 500 KP
 */
export function getRequiredBidIncrement(currentBid: number, configuredIncrement: number): number {
  if (currentBid >= BID_INCREMENT_THRESHOLD_KP) {
    return Math.max(configuredIncrement, HIGH_BID_INCREMENT_KP);
  }
  return configuredIncrement;
}

/**
 * Validates that placing a bid on a player with `incomingYear` still leaves
 * enough remaining roster slots to satisfy >=2 first-year and >=1 second-year
 * within `maxRosterSize` (default 5).
 */
export function validateTeamCompositionOnBid(params: {
  maxRosterSize: number;
  acquiredCount: number;
  acquiredYears: Array<number | null | undefined>;
  activeLeadYears: Array<number | null | undefined>;
  incomingYear: number | null | undefined;
}): string | null {
  const { maxRosterSize, acquiredCount, acquiredYears, activeLeadYears, incomingYear } = params;
  const committedBase = Math.max(acquiredCount, acquiredYears.length);
  const totalCommitted = committedBase + activeLeadYears.length;

  if (totalCommitted >= maxRosterSize) {
    return `Team roster limit reached (max ${maxRosterSize} players)`;
  }

  // Only enforce 2x 1st-year + 1x 2nd-year composition when maxRosterSize can accommodate them (>= 3)
  if (maxRosterSize < TEAM_MIN_FIRST_YEAR + TEAM_MIN_SECOND_YEAR) {
    return null;
  }

  const allYears = [...acquiredYears, ...activeLeadYears];
  const firstYearCount = allYears.filter((y) => y === 1).length + (incomingYear === 1 ? 1 : 0);
  const secondYearCount = allYears.filter((y) => y === 2).length + (incomingYear === 2 ? 1 : 0);

  const newTotal = totalCommitted + 1;
  const remainingSlots = maxRosterSize - newTotal;
  const neededFirstYears = Math.max(0, TEAM_MIN_FIRST_YEAR - firstYearCount);
  const neededSecondYears = Math.max(0, TEAM_MIN_SECOND_YEAR - secondYearCount);

  if (neededFirstYears + neededSecondYears > remainingSlots) {
    return `Squad composition rule: must reserve remaining ${remainingSlots} slot(s) for at least ${TEAM_MIN_FIRST_YEAR} first-year and ${TEAM_MIN_SECOND_YEAR} second-year players`;
  }

  return null;
}
