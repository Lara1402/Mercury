import type { FetchOptions, PlatformAdapter, PlatformFetchResult } from "../types.js";
import { env } from "../../config/env.js";

const CC_PROFILE_URL_RE = /^https:\/\/(www\.)?codechef\.com\/users\/[A-Za-z0-9_.-]+\/?$/;

/**
 * Fetches public CodeChef profile data when available outside test mode,
 * and falls back cleanly to UNAVAILABLE without fabricating stats.
 */
export class CodeChefAdapter implements PlatformAdapter {
  readonly platform = "CODECHEF" as const;

  validateProfileUrl(url: string): boolean {
    return CC_PROFILE_URL_RE.test(url.trim());
  }

  buildProfileUrl(handle: string): string {
    return `https://www.codechef.com/users/${encodeURIComponent(handle)}`;
  }

  async fetchProfile(handle: string, options?: FetchOptions): Promise<PlatformFetchResult> {
    const cleanHandle = handle.trim();
    if (!cleanHandle) {
      return {
        platform: this.platform,
        handle: "",
        profileUrl: "",
        syncStatus: "UNAVAILABLE",
        errorMessage: "No CodeChef handle configured",
      };
    }

    const profileUrl = this.buildProfileUrl(cleanHandle);

    if (env.nodeEnv === "test") {
      return {
        platform: this.platform,
        handle: cleanHandle,
        profileUrl,
        syncStatus: "UNAVAILABLE",
        errorMessage:
          "CodeChef public API is unavailable without official partner access; use manual Admin verification",
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options?.timeoutMs ?? 8000);

    try {
      const res = await fetch(profileUrl, {
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; KAIZEN-Auction/1.0)",
          Accept: "text/html,application/xhtml+xml",
        },
      });
      if (!res.ok) {
        return {
          platform: this.platform,
          handle: cleanHandle,
          profileUrl,
          syncStatus: "UNAVAILABLE",
          errorMessage: `CodeChef profile unavailable (HTTP ${res.status})`,
        };
      }

      const html = await res.text();
      const ratingMatch = html.match(/rating-number[^>]*>\s*(\d+)/);
      const highestMatch = html.match(/Highest Rating\s*(\d+)/i);
      const starsMatch = html.match(/(\d)&#9733;/) ?? html.match(/(\d)★/);
      const solvedMatch =
        html.match(/Total Problems Solved:\s*(\d+)/i) ??
        html.match(/Fully Solved\s*\((\d+)\)/i);

      if (!ratingMatch && !solvedMatch) {
        return {
          platform: this.platform,
          handle: cleanHandle,
          profileUrl,
          syncStatus: "UNAVAILABLE",
          errorMessage: "CodeChef profile stats not found on page",
        };
      }

      const currentRating = ratingMatch ? Number(ratingMatch[1]) : null;
      const highestRating = highestMatch ? Number(highestMatch[1]) : currentRating;
      const totalSolved = solvedMatch ? Number(solvedMatch[1]) : 0;
      const rank = starsMatch ? `${starsMatch[1]}★` : "";

      return {
        platform: this.platform,
        handle: cleanHandle,
        profileUrl,
        currentRating,
        highestRating,
        rank,
        totalSolved,
        syncStatus: "SYNCED",
        touchSyncedAt: true,
      };
    } catch (err) {
      return {
        platform: this.platform,
        handle: cleanHandle,
        profileUrl,
        syncStatus: "UNAVAILABLE",
        errorMessage: err instanceof Error ? err.message : "CodeChef fetch failed",
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
