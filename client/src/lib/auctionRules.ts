export type PlayerCategory = "MARQUEE" | "ELITE" | "CHALLENGER" | "RISING_STAR";

export const CATEGORY_LABELS: Record<PlayerCategory, string> = {
  MARQUEE: "Marquee",
  ELITE: "Elite",
  CHALLENGER: "Challenger",
  RISING_STAR: "Rising Star",
};

export const CATEGORY_BASE_PRICE_KP: Record<PlayerCategory, number> = {
  MARQUEE: 4000,
  ELITE: 3000,
  CHALLENGER: 2000,
  RISING_STAR: 1000,
};

export const TEAM_MIN_SQUAD_SIZE = 4;
export const TEAM_MAX_SQUAD_SIZE = 5;
export const TEAM_MIN_FIRST_YEAR = 2;
export const TEAM_MIN_SECOND_YEAR = 1;

export function formatYearLabel(year: number | null | undefined): string {
  if (!year) return "Year N/A";
  if (year === 1) return "1st Year";
  if (year === 2) return "2nd Year";
  if (year === 3) return "3rd Year";
  return `${year}th Year`;
}

export function getRequiredBidIncrement(currentBid: number, configuredIncrement: number): number {
  if (currentBid >= 5000) {
    return Math.max(configuredIncrement, 500);
  }
  return configuredIncrement;
}
