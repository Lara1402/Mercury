import { connectDB, disconnectDB, query } from "../config/db.js";
import { platformService } from "../services/platform-sync.service.js";

async function syncAll() {
  await connectDB();

  const { rows } = await query<{ id: string; participant_id: string; display_name: string }>(
    "SELECT id, participant_id, display_name FROM participant_profiles ORDER BY participant_id ASC"
  );

  console.log(`Syncing CP profiles for ${rows.length} participants...`);
  let syncedCount = 0;
  let errorCount = 0;

  // Process in batches of 4 to respect external API rate limits
  const batchSize = 4;
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (p) => {
        try {
          const results = await platformService.syncAllPlatformsForParticipant(
            p.id,
            ["CODEFORCES", "LEETCODE", "CODECHEF"],
            { bypassCache: true, timeoutMs: 8000 }
          );
          const ok = results.filter((r) => (r as { sync_status?: string }).sync_status === "SYNCED").length;
          if (ok > 0) syncedCount++;
          console.log(`[${p.participant_id}] ${p.display_name}: ${ok}/${results.length} platforms synced`);
        } catch (err) {
          errorCount++;
          console.warn(`[${p.participant_id}] ${p.display_name}: failed (${err instanceof Error ? err.message : String(err)})`);
        }
      })
    );
  }

  const summary = await query<{ platform: string; sync_status: string; count: string }>(
    `SELECT platform, sync_status, COUNT(*)::text AS count
     FROM platform_stats
     GROUP BY platform, sync_status
     ORDER BY platform, sync_status`
  );
  console.log(`Done. Participants with >=1 synced platform: ${syncedCount}/${rows.length}, errors: ${errorCount}`);
  console.table(summary.rows);

  await disconnectDB();
}

syncAll().catch((err) => {
  console.error("Sync failed:", err);
  process.exit(1);
});
