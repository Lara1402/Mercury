import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { env } from "../config/env.js";
import { query, withTransaction, type DbClient } from "../config/db.js";
import { getEventSettings, recordAudit } from "../services/settingsService.js";
import {
  requireAdmin,
  requireAuth,
  requireRole,
  type AuthenticatedRequest,
} from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { AppError, ERROR_CODES } from "../utils/errors.js";
import { getBasePriceForCategory } from "../utils/auctionRules.js";
import { adjustWalletBalance, createInitialWallet, reconcileWallets } from "../services/walletService.js";
import { closeAuction, type AuctionRow } from "../services/auctionEngine.js";
import { emitAuctionEvent } from "../socket.js";
import { normalizePlatformHandle } from "../utils/platforms.js";
import { platformService } from "../services/platform-sync.service.js";

const router = Router();
router.use(requireAuth);

router.get("/overview", requireAdmin, async (_req, res, next) => {
  try {
    const [pCounts, oCounts, aCounts, wSums, recentBids, settings] = await Promise.all([
      query<{ total: string; sold: string; available: string }>(
        `SELECT COUNT(*)::text AS total,
                COUNT(*) FILTER (WHERE auction_status = 'SOLD')::text AS sold,
                COUNT(*) FILTER (WHERE auction_status = 'AVAILABLE')::text AS available
         FROM participant_profiles`
      ),
      query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM users WHERE role = 'OWNER' AND is_active = TRUE"
      ),
      query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM auctions WHERE status IN ('LIVE', 'PAUSED')"
      ),
      query<{ allocated: string; reserved: string; spent: string }>(
        `SELECT COALESCE(SUM(initial_balance), 0)::text AS allocated,
                COALESCE(SUM(reserved_balance), 0)::text AS reserved,
                COALESCE(SUM(total_spent), 0)::text AS spent
         FROM owner_wallets`
      ),
      query(
        `SELECT b.id, b.amount, b.timestamp, u.name AS owner_name, u.owner_number,
                p.display_name AS participant_name, p.participant_id AS participant_code
         FROM bids b
         JOIN users u ON u.id = b.owner_id
         JOIN participant_profiles p ON p.id = b.participant_id
         ORDER BY b.timestamp DESC LIMIT 15`
      ),
      getEventSettings(),
    ]);

    res.json({
      totalParticipants: Number(pCounts.rows[0]?.total ?? 0),
      soldParticipants: Number(pCounts.rows[0]?.sold ?? 0),
      availableParticipants: Number(pCounts.rows[0]?.available ?? 0),
      totalOwners: Number(oCounts.rows[0]?.count ?? 0),
      activeAuctions: Number(aCounts.rows[0]?.count ?? 0),
      totalAllocatedKP: Number(wSums.rows[0]?.allocated ?? 0),
      totalReservedKP: Number(wSums.rows[0]?.reserved ?? 0),
      totalSpentKP: Number(wSums.rows[0]?.spent ?? 0),
      recentBids: recentBids.rows,
      eventSettings: settings,
    });
  } catch (err) {
    next(err);
  }
});

const createOwnerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
  ownerNumber: z.number().int().min(1),
  initialBalance: z.number().int().min(0).optional(),
});

router.post("/owners", requireAdmin, validateBody(createOwnerSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof createOwnerSchema>;
    const settings = await getEventSettings();
    const initialKP = body.initialBalance ?? settings.initialOwnerKP;
    const passwordHash = await bcrypt.hash(body.password, 10);

    const created = await withTransaction(async (tx) => {
      const userRes = await tx.query<{ id: string; name: string; email: string; owner_number: number }>(
        `INSERT INTO users (name, email, password_hash, role, owner_number, is_active)
         VALUES ($1, $2, $3, 'OWNER', $4, TRUE)
         RETURNING id, name, email, owner_number`,
        [body.name, body.email, passwordHash, body.ownerNumber]
      );
      const owner = userRes.rows[0];
      const wallet = await createInitialWallet(owner.id, initialKP, req.user!.id, tx);
      return { owner, wallet };
    });

    await recordAudit("OWNER_CREATED", req.user!.id, "User", created.owner.id, {
      ownerNumber: body.ownerNumber,
      initialKP,
    });

    emitAuctionEvent("leaderboard:update", {});
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

const adjustOwnerSchema = z.object({
  deltaKP: z.number().int().optional(),
  reason: z.string().trim().min(2).max(200).optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  isActive: z.boolean().optional(),
});

router.patch("/owners/:id", requireAdmin, validateBody(adjustOwnerSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { rows } = await query<{ id: string; name: string; is_active: boolean }>(
      "SELECT id, name, is_active FROM users WHERE id = $1 AND role = 'OWNER'",
      [req.params.id]
    );
    const owner = rows[0];
    if (!owner) throw new AppError("Owner not found", 404);

    const { deltaKP, reason, idempotencyKey, isActive } = req.body as z.infer<typeof adjustOwnerSchema>;
    if (typeof isActive === "boolean") {
      await query("UPDATE users SET is_active = $1, updated_at = NOW() WHERE id = $2", [
        isActive,
        owner.id,
      ]);
      owner.is_active = isActive;
    }

    let wallet = null;
    if (typeof deltaKP === "number" && deltaKP !== 0) {
      wallet = await adjustWalletBalance(
        owner.id,
        deltaKP,
        reason ?? "Admin adjustment",
        req.user!.id,
        "ADMIN_ADJUSTMENT",
        idempotencyKey ? { idempotencyKey } : undefined
      );
    }

    await recordAudit("OWNER_UPDATED", req.user!.id, "User", owner.id, { deltaKP, isActive, reason });
    res.json({ owner, wallet });
  } catch (err) {
    next(err);
  }
});

router.delete("/owners/:id", requireAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const ownerId = String(req.params.id ?? "");
    if (!ownerId) throw new AppError("Owner id is required", 400);

    const removed = await withTransaction(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        name: string;
        email: string;
        owner_number: number | null;
      }>("SELECT id, name, email, owner_number FROM users WHERE id = $1 AND role = 'OWNER' FOR UPDATE", [ownerId]);
      const owner = rows[0];
      if (!owner) throw new AppError("Owner not found", 404);

      const { rows: liveLeading } = await tx.query<{ id: string }>(
        "SELECT id FROM auctions WHERE status IN ('LIVE', 'PAUSED') AND current_bidder_id = $1 LIMIT 1",
        [ownerId]
      );
      if (liveLeading.length > 0) {
        throw new AppError(
          "Cannot remove an owner who currently holds the highest bid on a live or paused auction",
          409
        );
      }

      await tx.query(
        `UPDATE participant_profiles
         SET auction_status = 'AVAILABLE', owner_id = NULL, acquired_price = 0, updated_at = NOW()
         WHERE owner_id = $1`,
        [ownerId]
      );
      await tx.query("UPDATE auctions SET winner_id = NULL WHERE winner_id = $1", [ownerId]);
      await tx.query("UPDATE auctions SET current_bidder_id = NULL WHERE current_bidder_id = $1", [ownerId]);
      await tx.query("DELETE FROM wallet_transactions WHERE owner_id = $1", [ownerId]);
      await tx.query("UPDATE wallet_transactions SET actor_id = $2 WHERE actor_id = $1", [ownerId, req.user!.id]);
      await tx.query("DELETE FROM bids WHERE owner_id = $1", [ownerId]);
      await tx.query("DELETE FROM owner_wallets WHERE owner_id = $1", [ownerId]);
      await tx.query("UPDATE audit_logs SET actor_id = NULL WHERE actor_id = $1", [ownerId]);
      await tx.query("UPDATE auction_activity SET owner_id = NULL WHERE owner_id = $1", [ownerId]);
      await tx.query(
        "DELETE FROM owner_invites WHERE claimed_user_id = $1 OR invited_by = $1 OR LOWER(email) = LOWER($2)",
        [ownerId, owner.email]
      );
      await tx.query("DELETE FROM users WHERE id = $1", [ownerId]);

      return owner;
    });

    await recordAudit("OWNER_REMOVED", req.user!.id, "User", ownerId, {
      name: removed.name,
      email: removed.email,
      ownerNumber: removed.owner_number,
    });
    emitAuctionEvent("leaderboard:update", {});
    emitAuctionEvent("auction:state", {});
    res.json({ ok: true, id: ownerId });
  } catch (err) {
    next(err);
  }
});

const createParticipantSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128).optional().default("KaizenPlayer123!"),
  codeforcesHandle: z.string().trim().max(200).optional().default(""),
  codechefHandle: z.string().trim().max(200).optional().default(""),
  leetcodeHandle: z.string().trim().max(200).optional().default(""),
  hackerrankHandle: z.string().trim().max(200).optional().default(""),
  gfgHandle: z.string().trim().max(200).optional().default(""),
  githubUsername: z.string().trim().max(200).optional().default(""),
  year: z.number().int().min(1).max(4).optional().nullable(),
  category: z.enum(["MARQUEE", "ELITE", "CHALLENGER", "RISING_STAR"]).optional().default("RISING_STAR"),
  basePrice: z.number().int().min(0).optional(),
  bio: z.string().trim().max(500).optional().default(""),
  profileVerified: z.boolean().optional().default(true),
});

router.post(
  "/participants",
  requireAdmin,
  validateBody(createParticipantSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof createParticipantSchema>;
      const passwordHash = await bcrypt.hash(body.password, 10);
      const basePrice = body.basePrice ?? getBasePriceForCategory(body.category);
      const cfHandle = normalizePlatformHandle(body.codeforcesHandle, "codeforces");
      const ccHandle = normalizePlatformHandle(body.codechefHandle, "codechef");
      const lcHandle = normalizePlatformHandle(body.leetcodeHandle, "leetcode");
      const hrHandle = normalizePlatformHandle(body.hackerrankHandle, "hackerrank");
      const gfgHandle = normalizePlatformHandle(body.gfgHandle, "geeksforgeeks");
      const ghUser = normalizePlatformHandle(body.githubUsername, "github");

      const created = await withTransaction(async (tx) => {
        const userRes = await tx.query<{ id: string }>(
          `INSERT INTO users (name, email, password_hash, role, is_active)
           VALUES ($1, $2, $3, 'PARTICIPANT', TRUE) RETURNING id`,
          [body.name, body.email, passwordHash]
        );
        const maxRes = await tx.query<{ max_num: number }>(
          "SELECT COALESCE(MAX(CAST(SUBSTRING(participant_id FROM '([0-9]+)$') AS INT)), 0)::int AS max_num FROM participant_profiles WHERE participant_id ~ '[0-9]+$'"
        );
        const participantId = `KZ-${String(Number(maxRes.rows[0]?.max_num ?? 0) + 1).padStart(3, "0")}`;

        const profRes = await tx.query(
          `INSERT INTO participant_profiles (
             user_id, participant_id, display_name, bio,
             codeforces_handle, codechef_handle, leetcode_handle, hackerrank_handle, gfg_handle, github_username,
             year, category, base_price, profile_verified
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
          [
            userRes.rows[0].id,
            participantId,
            body.name,
            body.bio,
            cfHandle,
            ccHandle,
            lcHandle,
            hrHandle,
            gfgHandle,
            ghUser,
            body.year ?? null,
            body.category,
            basePrice,
            body.profileVerified,
          ]
        );
        return profRes.rows[0];
      });

      await recordAudit("PARTICIPANT_CREATED", req.user!.id, "ParticipantProfile", String(created.id), {
        participantId: created.participant_id,
      });
      res.status(201).json({ profile: created });
    } catch (err) {
      next(err);
    }
  }
);

const updateParticipantSchema = z.object({
  displayName: z.string().trim().min(2).max(100).optional(),
  bio: z.string().trim().max(500).optional(),
  codeforcesHandle: z.string().trim().max(200).optional(),
  codechefHandle: z.string().trim().max(200).optional(),
  leetcodeHandle: z.string().trim().max(200).optional(),
  hackerrankHandle: z.string().trim().max(200).optional(),
  gfgHandle: z.string().trim().max(200).optional(),
  githubUsername: z.string().trim().max(200).optional(),
  year: z.number().int().min(1).max(4).nullable().optional(),
  category: z.enum(["MARQUEE", "ELITE", "CHALLENGER", "RISING_STAR"]).optional(),
  basePrice: z.number().int().min(0).optional(),
  profileVerified: z.boolean().optional(),
});

router.patch(
  "/participants/:id",
  requireAdmin,
  validateBody(updateParticipantSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const participantId = String(req.params.id ?? "");
      const body = req.body as z.infer<typeof updateParticipantSchema>;

      const updated = await withTransaction(async (tx) => {
        const { rows } = await tx.query<{
          id: string;
          user_id: string;
          participant_id: string;
          display_name: string;
          bio: string;
          codeforces_handle: string;
          codechef_handle: string;
          leetcode_handle: string;
          hackerrank_handle: string;
          gfg_handle: string;
          github_username: string;
          year: number | null;
          category: "MARQUEE" | "ELITE" | "CHALLENGER" | "RISING_STAR";
          base_price: number;
          profile_verified: boolean;
        }>("SELECT * FROM participant_profiles WHERE id = $1 FOR UPDATE", [participantId]);
        const existing = rows[0];
        if (!existing) throw new AppError("Participant not found", 404);

        const nextCategory = body.category ?? existing.category;
        const nextBasePrice =
          body.basePrice !== undefined
            ? body.basePrice
            : body.category !== undefined
            ? getBasePriceForCategory(body.category)
            : existing.base_price;
        const nextName = body.displayName ?? existing.display_name;
        const nextBio = body.bio !== undefined ? body.bio : existing.bio;
        const nextYear = body.year !== undefined ? body.year : existing.year;
        const nextVerified = body.profileVerified ?? existing.profile_verified;
        const nextCf =
          body.codeforcesHandle !== undefined
            ? normalizePlatformHandle(body.codeforcesHandle, "codeforces")
            : existing.codeforces_handle;
        const nextCc =
          body.codechefHandle !== undefined
            ? normalizePlatformHandle(body.codechefHandle, "codechef")
            : existing.codechef_handle;
        const nextLc =
          body.leetcodeHandle !== undefined
            ? normalizePlatformHandle(body.leetcodeHandle, "leetcode")
            : existing.leetcode_handle;
        const nextHr =
          body.hackerrankHandle !== undefined
            ? normalizePlatformHandle(body.hackerrankHandle, "hackerrank")
            : existing.hackerrank_handle;
        const nextGfg =
          body.gfgHandle !== undefined
            ? normalizePlatformHandle(body.gfgHandle, "geeksforgeeks")
            : existing.gfg_handle;
        const nextGh =
          body.githubUsername !== undefined
            ? normalizePlatformHandle(body.githubUsername, "github")
            : existing.github_username;

        const { rows: profRows } = await tx.query(
          `UPDATE participant_profiles
           SET display_name = $1,
               bio = $2,
               codeforces_handle = $3,
               codechef_handle = $4,
               leetcode_handle = $5,
               hackerrank_handle = $6,
               gfg_handle = $7,
               github_username = $8,
               year = $9,
               category = $10,
               base_price = $11,
               profile_verified = $12,
               updated_at = NOW()
           WHERE id = $13
           RETURNING *`,
          [
            nextName,
            nextBio,
            nextCf,
            nextCc,
            nextLc,
            nextHr,
            nextGfg,
            nextGh,
            nextYear,
            nextCategory,
            nextBasePrice,
            nextVerified,
            participantId,
          ]
        );

        if (body.displayName) {
          await tx.query("UPDATE users SET name = $1, updated_at = NOW() WHERE id = $2", [
            nextName,
            existing.user_id,
          ]);
        }

        if (nextBasePrice !== existing.base_price) {
          await tx.query(
            `UPDATE auctions
             SET starting_bid = $1, updated_at = NOW()
             WHERE participant_id = $2 AND status IN ('CREATED', 'SCHEDULED')`,
            [nextBasePrice, participantId]
          );
        }

        return profRows[0];
      });

      await recordAudit("PARTICIPANT_UPDATED", req.user!.id, "ParticipantProfile", participantId, {
        participantId: updated.participant_id,
      });
      emitAuctionEvent("leaderboard:update", {});
      res.json({ profile: updated });
    } catch (err) {
      next(err);
    }
  }
);

router.delete("/participants/:id", requireAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const participantId = String(req.params.id ?? "");
    const deleted = await withTransaction(async (tx) => {
      const { rows } = await tx.query<{
        id: string;
        user_id: string;
        participant_id: string;
        display_name: string;
        auction_status: string;
      }>(
        "SELECT id, user_id, participant_id, display_name, auction_status FROM participant_profiles WHERE id = $1 FOR UPDATE",
        [participantId]
      );
      const existing = rows[0];
      if (!existing) throw new AppError("Participant not found", 404);
      if (existing.auction_status === "LIVE" || existing.auction_status === "SOLD") {
        throw new AppError(
          `Cannot delete a ${existing.auction_status} participant; close or rebid the auction first`,
          409
        );
      }

      const { rows: liveAuctions } = await tx.query<{ id: string }>(
        "SELECT id FROM auctions WHERE participant_id = $1 AND status IN ('LIVE', 'PAUSED') LIMIT 1",
        [participantId]
      );
      if (liveAuctions.length > 0) {
        throw new AppError("Cannot delete a participant with an active live or paused auction", 409);
      }

      await tx.query("UPDATE wallet_transactions SET participant_id = NULL WHERE participant_id = $1", [participantId]);
      await tx.query("UPDATE wallet_transactions SET actor_id = $2 WHERE actor_id = $1", [
        existing.user_id,
        req.user!.id,
      ]);
      await tx.query("UPDATE auction_activity SET participant_id = NULL WHERE participant_id = $1", [participantId]);
      await tx.query("UPDATE audit_logs SET actor_id = NULL WHERE actor_id = $1", [existing.user_id]);
      await tx.query("DELETE FROM bids WHERE participant_id = $1", [participantId]);
      await tx.query("DELETE FROM auctions WHERE participant_id = $1", [participantId]);
      await tx.query("DELETE FROM platform_stats WHERE participant_id = $1", [participantId]);
      await tx.query("DELETE FROM participant_profiles WHERE id = $1", [participantId]);
      await tx.query("DELETE FROM users WHERE id = $1 AND role = 'PARTICIPANT'", [existing.user_id]);
      return existing;
    });

    await recordAudit("PARTICIPANT_DELETED", req.user!.id, "ParticipantProfile", participantId, {
      participantId: deleted.participant_id,
      displayName: deleted.display_name,
    });
    emitAuctionEvent("leaderboard:update", {});
    res.json({ ok: true, id: participantId });
  } catch (err) {
    next(err);
  }
});

router.post("/participants/sync-all", requireRole("ADMIN", "OWNER"), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { rows } = await query<{ id: string }>(
      "SELECT id FROM participant_profiles ORDER BY participant_id ASC"
    );

    let syncedParticipants = 0;
    const batchSize = 4;
    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (p) => {
          const results = await platformService.syncAllPlatformsForParticipant(
            p.id,
            ["CODEFORCES", "LEETCODE", "CODECHEF"],
            { bypassCache: true, timeoutMs: 8000 }
          );
          if (results.some((r) => (r as { sync_status?: string }).sync_status === "SYNCED")) {
            syncedParticipants++;
          }
        })
      );
    }

    await recordAudit("PARTICIPANTS_BULK_SYNCED", req.user!.id, "ParticipantProfile", "all", {
      total: rows.length,
      syncedParticipants,
    });

    res.json({ ok: true, total: rows.length, syncedParticipants });
  } catch (err) {
    next(err);
  }
});

router.post("/participants/:id/verify", requireAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const verified = req.body?.verified !== false;
    const { rows } = await query(
      "UPDATE participant_profiles SET profile_verified = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
      [verified, req.params.id]
    );
    if (!rows[0]) throw new AppError("Participant not found", 404);
    await recordAudit("PARTICIPANT_VERIFIED", req.user!.id, "ParticipantProfile", String(rows[0].id), {
      verified,
    });
    res.json({ profile: rows[0] });
  } catch (err) {
    next(err);
  }
});

const statusSchema = z.object({
  auctionStatus: z.enum(["AVAILABLE", "LIVE", "SOLD", "UNSOLD", "WITHDRAWN"]),
});

router.post(
  "/participants/:id/status",
  requireAdmin,
  validateBody(statusSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { auctionStatus } = req.body as z.infer<typeof statusSchema>;
      const { rows } = await query(
        "UPDATE participant_profiles SET auction_status = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
        [auctionStatus, req.params.id]
      );
      if (!rows[0]) throw new AppError("Participant not found", 404);
      await recordAudit("PARTICIPANT_STATUS_CHANGED", req.user!.id, "ParticipantProfile", String(rows[0].id), {
        auctionStatus,
      });
      res.json({ profile: rows[0] });
    } catch (err) {
      next(err);
    }
  }
);

router.post("/participants/:id/reauction", requireAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const participantId = String(req.params.id ?? "");
    const settings = await getEventSettings();

    const result = await withTransaction(async (tx) => {
      const { rows: pRows } = await tx.query<{
        id: string;
        participant_id: string;
        auction_status: string;
        owner_id: string | null;
        acquired_price: number;
        base_price: number | null;
      }>(
        "SELECT id, participant_id, auction_status, owner_id, acquired_price, base_price FROM participant_profiles WHERE id = $1 FOR UPDATE",
        [participantId]
      );
      const participant = pRows[0];
      if (!participant) throw new AppError("Participant not found", 404);
      if (participant.auction_status === "LIVE") {
        throw new AppError("Cannot rebid a LIVE participant; pause or close the live auction first", 409);
      }

      let refundedOwnerId: string | null = null;
      let refundedAmount = 0;

      if (participant.auction_status === "SOLD" && participant.owner_id && participant.acquired_price > 0) {
        const wRes = await tx.query<{ balance: number; reserved_balance: number }>(
          `UPDATE owner_wallets
           SET balance = balance + $1,
               total_spent = GREATEST(0, total_spent - $1),
               acquired_count = GREATEST(0, acquired_count - 1),
               updated_at = NOW()
           WHERE owner_id = $2
           RETURNING balance, reserved_balance`,
          [participant.acquired_price, participant.owner_id]
        );
        const w = wRes.rows[0];
        if (w) {
          refundedOwnerId = participant.owner_id;
          refundedAmount = participant.acquired_price;
          await tx.query(
            `INSERT INTO wallet_transactions (
               owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved,
               participant_id, actor_id, reason, status
             ) VALUES ($1, 'REFUND', $2, $3, $4, $5, $5, $6, $7, 'Player returned for re-auction', 'COMPLETED')`,
            [
              participant.owner_id,
              participant.acquired_price,
              w.balance - participant.acquired_price,
              w.balance,
              w.reserved_balance,
              participant.id,
              req.user!.id,
            ]
          );
        }
      }

      await tx.query(
        `UPDATE participant_profiles
         SET auction_status = 'AVAILABLE', owner_id = NULL, acquired_price = 0, updated_at = NOW()
         WHERE id = $1`,
        [participant.id]
      );

      const { rows: existingActive } = await tx.query<AuctionRow>(
        "SELECT * FROM auctions WHERE participant_id = $1 AND status IN ('CREATED', 'SCHEDULED', 'LIVE', 'PAUSED') LIMIT 1",
        [participant.id]
      );

      let queuedAuction = existingActive[0] ?? null;
      if (!queuedAuction) {
        const maxQ = await tx.query<{ max_q: number }>(
          "SELECT COALESCE(MAX(queue_order), 0)::int AS max_q FROM auctions"
        );
        const nextOrder = (maxQ.rows[0]?.max_q ?? 0) + 1;
        const startingBid = participant.base_price ?? settings.defaultStartingBid;
        const ins = await tx.query<AuctionRow>(
          `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds, queue_order)
           VALUES ($1, 'SCHEDULED', $2, 0, $3, $4, $5)
           RETURNING *`,
          [
            participant.id,
            startingBid,
            settings.minimumIncrement,
            settings.auctionDurationSeconds,
            nextOrder,
          ]
        );
        queuedAuction = ins.rows[0];
      }

      return { participant, refundedOwnerId, refundedAmount, queuedAuction };
    });

    await recordAudit("PARTICIPANT_REAUCTION_QUEUED", req.user!.id, "ParticipantProfile", participantId, {
      previousStatus: result.participant.auction_status,
      refundedOwnerId: result.refundedOwnerId,
      refundedAmount: result.refundedAmount,
      auctionId: result.queuedAuction?.id ?? null,
    });
    if (result.refundedOwnerId) {
      emitAuctionEvent("wallet:update", { ownerId: result.refundedOwnerId });
    }
    emitAuctionEvent("leaderboard:update", {});
    emitAuctionEvent("auction:state", { auctionId: result.queuedAuction?.id, status: "SCHEDULED" });

    res.status(201).json({
      ok: true,
      refundedOwnerId: result.refundedOwnerId,
      refundedAmount: result.refundedAmount,
      auction: result.queuedAuction,
    });
  } catch (err) {
    next(err);
  }
});

const createAuctionSchema = z.object({
  participantId: z.string(),
  startingBid: z.number().int().min(0).optional(),
  minimumIncrement: z.number().int().min(1).optional(),
  durationSeconds: z.number().int().min(5).optional(),
  queueOrder: z.number().int().optional(),
});

router.post("/auction/create", requireAdmin, validateBody(createAuctionSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const body = req.body as z.infer<typeof createAuctionSchema>;
    const settings = await getEventSettings();
    const { rows: pRows } = await query<{
      id: string;
      participant_id: string;
      auction_status: string;
      base_price: number | null;
    }>(
      "SELECT id, participant_id, auction_status, base_price FROM participant_profiles WHERE id = $1",
      [body.participantId]
    );
    const participant = pRows[0];
    if (!participant) throw new AppError("Participant not found", 404);
    if (participant.auction_status === "SOLD" || participant.auction_status === "WITHDRAWN") {
      throw new AppError("Participant is not eligible for auction", 400);
    }

    const { rows: existing } = await query(
      "SELECT id FROM auctions WHERE participant_id = $1 AND status IN ('CREATED', 'SCHEDULED', 'LIVE', 'PAUSED')",
      [participant.id]
    );
    if (existing.length > 0) {
      throw new AppError("An active or queued auction already exists for this participant", 409);
    }

    const countRes = await query<{ count: string }>("SELECT COUNT(*)::text AS count FROM auctions");
    const { rows } = await query(
      `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds, queue_order)
       VALUES ($1, 'SCHEDULED', $2, 0, $3, $4, $5) RETURNING *`,
      [
        participant.id,
        body.startingBid ?? participant.base_price ?? settings.defaultStartingBid,
        body.minimumIncrement ?? settings.minimumIncrement,
        body.durationSeconds ?? settings.auctionDurationSeconds,
        body.queueOrder ?? Number(countRes.rows[0]?.count ?? 0) + 1,
      ]
    );

    await recordAudit("AUCTION_CREATED", req.user!.id, "Auction", String(rows[0].id), {
      participantId: participant.participant_id,
    });
    res.status(201).json({ auction: rows[0] });
  } catch (err) {
    next(err);
  }
});

async function activateAuctionInTx(
  tx: DbClient,
  auctionId: string | undefined,
  allowSimultaneous: boolean,
  previewSeconds?: number
): Promise<AuctionRow | null> {
  if (!allowSimultaneous) {
    const { rows: active } = await tx.query<{ id: string }>(
      "SELECT id FROM auctions WHERE status IN ('LIVE', 'PAUSED') LIMIT 1 FOR UPDATE"
    );
    if (active.length > 0) throw new AppError("Another auction is already LIVE or PAUSED", 409);
  }

  const { rows } = auctionId
    ? await tx.query<AuctionRow>("SELECT * FROM auctions WHERE id = $1 FOR UPDATE", [auctionId])
    : await tx.query<AuctionRow>(
        "SELECT * FROM auctions WHERE status IN ('CREATED', 'SCHEDULED') ORDER BY queue_order ASC LIMIT 1 FOR UPDATE"
      );

  const auction = rows[0];
  if (!auction) return null;
  if (auction.status !== "CREATED" && auction.status !== "SCHEDULED") {
    throw new AppError(`Cannot start auction in status ${auction.status}`, 400);
  }

  const now = new Date();
  const previewSec = previewSeconds ?? env.auctionPreviewSeconds;
  const previewEndsAt = previewSec > 0 ? new Date(now.getTime() + previewSec * 1000).toISOString() : null;
  const initialEndsAt = previewSec > 0 ? null : new Date(now.getTime() + auction.duration_seconds * 1000).toISOString();
  const updated = await tx.query<AuctionRow>(
    `UPDATE auctions SET status = 'LIVE', started_at = $1, preview_ends_at = $2, ends_at = $3, updated_at = NOW()
     WHERE id = $4 RETURNING *`,
    [now.toISOString(), previewEndsAt, initialEndsAt, auction.id]
  );
  await tx.query("UPDATE participant_profiles SET auction_status = 'LIVE', updated_at = NOW() WHERE id = $1", [
    auction.participant_id,
  ]);

  return updated.rows[0];
}

router.post("/auction/start", requireRole("ADMIN", "OWNER"), async (req: AuthenticatedRequest, res, next) => {
  try {
    const settings = await getEventSettings();
    const auctionId = req.body?.auctionId as string | undefined;
    const previewSeconds =
      typeof req.body?.previewSeconds === "number" && req.body.previewSeconds >= 0
        ? req.body.previewSeconds
        : undefined;

    const started = await withTransaction((tx) =>
      activateAuctionInTx(tx, auctionId, settings.allowSimultaneousAuctions, previewSeconds)
    );
    if (!started) throw new AppError("No scheduled auction found to start", 404);

    await recordAudit("AUCTION_STARTED", req.user!.id, "Auction", started.id);
    emitAuctionEvent("auction:state", {
      auctionId: started.id,
      status: "LIVE",
      previewEndsAt: (started as AuctionRow & { preview_ends_at?: string | null }).preview_ends_at ?? null,
      endsAt: started.ends_at,
    });
    emitAuctionEvent("activity:event", {
      type: "AUCTION_STARTED",
      message: "Live auction started",
      auctionId: started.id,
      timestamp: started.started_at ?? new Date().toISOString(),
    });

    res.json({ auction: started });
  } catch (err) {
    next(err);
  }
});

router.post("/auction/pause", requireRole("ADMIN", "OWNER"), async (req: AuthenticatedRequest, res, next) => {
  try {
    const auctionId = req.body?.auctionId as string | undefined;
    const { rows } = auctionId
      ? await query<AuctionRow & { preview_ends_at?: string | null }>("SELECT * FROM auctions WHERE id = $1", [auctionId])
      : await query<AuctionRow & { preview_ends_at?: string | null }>("SELECT * FROM auctions WHERE status = 'LIVE' LIMIT 1");

    const auction = rows[0];
    if (!auction || auction.status !== "LIVE") {
      throw new AppError("No LIVE auction found to pause", 404);
    }

    const nowMs = Date.now();
    const previewRemainingMs =
      !auction.ends_at && auction.preview_ends_at
        ? Math.max(0, new Date(auction.preview_ends_at).getTime() - nowMs)
        : 0;
    const remainingMs = auction.ends_at
      ? Math.max(1000, new Date(auction.ends_at).getTime() - nowMs)
      : previewRemainingMs;

    const updated = await query<AuctionRow>(
      "UPDATE auctions SET status = 'PAUSED', paused_remaining_ms = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
      [remainingMs, auction.id]
    );

    await recordAudit("AUCTION_PAUSED", req.user!.id, "Auction", auction.id);
    emitAuctionEvent("auction:state", {
      auctionId: auction.id,
      status: "PAUSED",
      pausedRemainingMs: remainingMs,
    });
    emitAuctionEvent("activity:event", {
      type: "AUCTION_PAUSED",
      message: "Auction paused by admin",
      auctionId: auction.id,
      timestamp: new Date().toISOString(),
    });

    res.json({ auction: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post("/auction/resume", requireRole("ADMIN", "OWNER"), async (req: AuthenticatedRequest, res, next) => {
  try {
    const auctionId = req.body?.auctionId as string | undefined;
    const { rows } = auctionId
      ? await query<AuctionRow & { preview_ends_at?: string | null }>("SELECT * FROM auctions WHERE id = $1", [auctionId])
      : await query<AuctionRow & { preview_ends_at?: string | null }>("SELECT * FROM auctions WHERE status = 'PAUSED' LIMIT 1");

    const auction = rows[0];
    if (!auction || auction.status !== "PAUSED") {
      throw new AppError("No PAUSED auction found to resume", 404);
    }

    const remainingMs = auction.paused_remaining_ms ?? 0;
    const hasActiveBiddingDeadline = Boolean(auction.ends_at);
    const inPreview = !hasActiveBiddingDeadline && remainingMs > 0;
    const nextEndsAt = hasActiveBiddingDeadline ? new Date(Date.now() + remainingMs).toISOString() : null;
    const nextPreviewEndsAt = inPreview ? new Date(Date.now() + remainingMs).toISOString() : auction.preview_ends_at ?? null;

    const updated = await query<AuctionRow>(
      "UPDATE auctions SET status = 'LIVE', ends_at = $1, preview_ends_at = $2, paused_remaining_ms = NULL, updated_at = NOW() WHERE id = $3 RETURNING *",
      [nextEndsAt, nextPreviewEndsAt, auction.id]
    );

    await recordAudit("AUCTION_RESUMED", req.user!.id, "Auction", auction.id);
    emitAuctionEvent("auction:state", {
      auctionId: auction.id,
      status: "LIVE",
      previewEndsAt: nextPreviewEndsAt,
      endsAt: nextEndsAt,
    });
    emitAuctionEvent("activity:event", {
      type: "AUCTION_RESUMED",
      message: "Auction resumed",
      auctionId: auction.id,
      timestamp: new Date().toISOString(),
    });

    res.json({ auction: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

const reorderSchema = z.object({
  auctionId: z.string().min(1),
  direction: z.enum(["UP", "DOWN"]),
});

router.post("/auction/reorder", requireAdmin, validateBody(reorderSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { auctionId, direction } = req.body as z.infer<typeof reorderSchema>;
    const result = await withTransaction(async (tx) => {
      const { rows: queued } = await tx.query<{ id: string; queue_order: number }>(
        "SELECT id, queue_order FROM auctions WHERE status IN ('CREATED', 'SCHEDULED') ORDER BY queue_order ASC, created_at ASC FOR UPDATE"
      );
      const idx = queued.findIndex((a) => a.id === auctionId);
      if (idx === -1) throw new AppError("Queued auction not found", 404);

      const targetIdx = direction === "UP" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= queued.length) {
        return { moved: false };
      }

      // Normalize queue_order sequentially first so swaps are always distinct and deterministic
      const reordered = [...queued];
      const [item] = reordered.splice(idx, 1);
      reordered.splice(targetIdx, 0, item);

      for (let i = 0; i < reordered.length; i++) {
        await tx.query("UPDATE auctions SET queue_order = $1, updated_at = NOW() WHERE id = $2", [
          i + 1,
          reordered[i].id,
        ]);
      }

      return { moved: true };
    });

    if (result.moved) {
      await recordAudit("AUCTION_QUEUE_REORDERED", req.user!.id, "Auction", auctionId, { direction });
      emitAuctionEvent("auction:state", { action: "QUEUE_REORDERED" });
    }
    res.json({ ok: true, moved: result.moved });
  } catch (err) {
    next(err);
  }
});

const timerAdjustSchema = z.object({
  auctionId: z.string().optional(),
  addSeconds: z.number().int().min(-300).max(600).optional(),
  setSeconds: z.number().int().min(3).max(600).optional(),
});

router.post("/auction/timer", requireAdmin, validateBody(timerAdjustSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { auctionId, addSeconds, setSeconds } = req.body as z.infer<typeof timerAdjustSchema>;
    if (addSeconds === undefined && setSeconds === undefined) {
      throw new AppError("Either addSeconds or setSeconds is required", 400);
    }

    const updated = await withTransaction(async (tx) => {
      const { rows } = auctionId
        ? await tx.query<AuctionRow & { preview_ends_at?: string | null }>(
            "SELECT * FROM auctions WHERE id = $1 FOR UPDATE",
            [auctionId]
          )
        : await tx.query<AuctionRow & { preview_ends_at?: string | null }>(
            "SELECT * FROM auctions WHERE status IN ('LIVE', 'PAUSED') ORDER BY queue_order ASC LIMIT 1 FOR UPDATE"
          );

      const auction = rows[0];
      if (!auction || (auction.status !== "LIVE" && auction.status !== "PAUSED")) {
        throw new AppError("No active LIVE or PAUSED auction found", 404);
      }

      const nowMs = Date.now();

      if (auction.status === "PAUSED") {
        const currentRemaining = auction.paused_remaining_ms ?? 0;
        const nextRemainingMs =
          setSeconds !== undefined
            ? setSeconds * 1000
            : Math.max(3000, currentRemaining + (addSeconds ?? 0) * 1000);
        const { rows: uRows } = await tx.query<AuctionRow & { preview_ends_at?: string | null }>(
          "UPDATE auctions SET paused_remaining_ms = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
          [nextRemainingMs, auction.id]
        );
        return uRows[0];
      }

      // LIVE auction
      const inBiddingCountdown = Boolean(auction.ends_at);
      const inPreview =
        !inBiddingCountdown &&
        Boolean(auction.preview_ends_at) &&
        new Date(auction.preview_ends_at!).getTime() > nowMs;

      if (inPreview) {
        const baseMs = new Date(auction.preview_ends_at!).getTime();
        const nextPreviewMs =
          setSeconds !== undefined
            ? nowMs + setSeconds * 1000
            : Math.max(nowMs + 3000, baseMs + (addSeconds ?? 0) * 1000);
        const nextPreviewIso = new Date(nextPreviewMs).toISOString();
        const { rows: uRows } = await tx.query<AuctionRow & { preview_ends_at?: string | null }>(
          "UPDATE auctions SET preview_ends_at = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
          [nextPreviewIso, auction.id]
        );
        return uRows[0];
      }

      // Active bidding countdown (or open bidding before first bid)
      const baseMs = auction.ends_at ? Math.max(nowMs, new Date(auction.ends_at).getTime()) : nowMs;
      const nextEndsMs =
        setSeconds !== undefined
          ? nowMs + setSeconds * 1000
          : Math.max(nowMs + 3000, baseMs + (addSeconds ?? 0) * 1000);
      const nextEndsIso = new Date(nextEndsMs).toISOString();
      const { rows: uRows } = await tx.query<AuctionRow & { preview_ends_at?: string | null }>(
        "UPDATE auctions SET ends_at = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
        [nextEndsIso, auction.id]
      );
      return uRows[0];
    });

    await recordAudit("AUCTION_TIMER_UPDATED", req.user!.id, "Auction", updated.id, {
      addSeconds,
      setSeconds,
    });
    emitAuctionEvent("auction:state", {
      auctionId: updated.id,
      status: updated.status,
      previewEndsAt: updated.preview_ends_at ?? null,
      endsAt: updated.ends_at ?? null,
      pausedRemainingMs: updated.paused_remaining_ms ?? null,
    });
    emitAuctionEvent("activity:event", {
      type: "AUCTION_TIMER_UPDATED",
      message: "Auction timer adjusted by admin",
      auctionId: updated.id,
      timestamp: new Date().toISOString(),
    });

    res.json({ auction: updated });
  } catch (err) {
    next(err);
  }
});

router.post("/auction/close", requireRole("ADMIN", "OWNER"), async (req: AuthenticatedRequest, res, next) => {
  try {
    const auctionId = req.body?.auctionId as string | undefined;
    const { rows } = auctionId
      ? await query<{ id: string }>("SELECT id FROM auctions WHERE id = $1", [auctionId])
      : await query<{ id: string }>("SELECT id FROM auctions WHERE status IN ('LIVE', 'PAUSED') LIMIT 1");

    if (!rows[0]) throw new AppError("No active auction found to close", 404);
    const closed = await closeAuction(rows[0].id, req.user!.id);
    res.json({ auction: closed });
  } catch (err) {
    next(err);
  }
});

router.post("/auction/cancel", requireRole("ADMIN", "OWNER"), async (req: AuthenticatedRequest, res, next) => {
  try {
    const auctionId = req.body?.auctionId as string | undefined;
    if (!auctionId) throw new AppError("auctionId is required", 400);

    const cancelled = await withTransaction(async (tx) => {
      const { rows } = await tx.query<AuctionRow>(
        "SELECT * FROM auctions WHERE id = $1 FOR UPDATE",
        [auctionId]
      );
      const auction = rows[0];
      if (!auction) throw new AppError("Auction not found", 404);
      if (auction.status === "COMPLETED" || auction.status === "CANCELLED") {
        throw new AppError("Auction already finalized", 400);
      }

      if (auction.current_bidder_id && auction.current_bid > 0) {
        const wRes = await tx.query<{ balance: number; reserved_balance: number }>(
          `UPDATE owner_wallets SET reserved_balance = reserved_balance - $1, updated_at = NOW()
           WHERE owner_id = $2 AND reserved_balance >= $1 RETURNING balance, reserved_balance`,
          [auction.current_bid, auction.current_bidder_id]
        );
        const w = wRes.rows[0];
        if (w) {
          await tx.query(
            `INSERT INTO wallet_transactions (
               owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved,
               participant_id, auction_id, actor_id, reason, status
             ) VALUES ($1, 'REFUND', $2, $3, $3, $4, $5, $6, $7, $8, 'Reservation released due to auction cancellation', 'COMPLETED')`,
            [
              auction.current_bidder_id,
              auction.current_bid,
              w.balance,
              w.reserved_balance + auction.current_bid,
              w.reserved_balance,
              auction.participant_id,
              auction.id,
              req.user!.id,
            ]
          );
        }
      }

      const upd = await tx.query<AuctionRow>(
        "UPDATE auctions SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1 RETURNING *",
        [auction.id]
      );
      await tx.query("UPDATE participant_profiles SET auction_status = 'AVAILABLE', updated_at = NOW() WHERE id = $1", [
        auction.participant_id,
      ]);
      return upd.rows[0];
    });

    await recordAudit("AUCTION_CANCELLED", req.user!.id, "Auction", auctionId);
    emitAuctionEvent("auction:state", { auctionId, status: "CANCELLED" });
    emitAuctionEvent("leaderboard:update", {});
    res.json({ auction: cancelled });
  } catch (err) {
    next(err);
  }
});

router.delete("/auction/:auctionId", requireAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    const auctionId = String(req.params.auctionId ?? "");
    if (!auctionId) throw new AppError("auctionId is required", 400);

    const deleted = await withTransaction(async (tx) => {
      const { rows } = await tx.query<AuctionRow>(
        "SELECT * FROM auctions WHERE id = $1 FOR UPDATE",
        [auctionId]
      );
      const auction = rows[0];
      if (!auction) throw new AppError("Auction not found", 404);

      if (auction.status === "COMPLETED" && auction.winner_id && auction.final_price && auction.final_price > 0) {
        const wRes = await tx.query<{ balance: number; reserved_balance: number }>(
          `UPDATE owner_wallets
           SET balance = balance + $1,
               total_spent = GREATEST(0, total_spent - $1),
               acquired_count = GREATEST(0, acquired_count - 1),
               updated_at = NOW()
           WHERE owner_id = $2
           RETURNING balance, reserved_balance`,
          [auction.final_price, auction.winner_id]
        );
        const w = wRes.rows[0];
        if (w) {
          await tx.query(
            `INSERT INTO wallet_transactions (
               owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved,
               participant_id, auction_id, actor_id, reason, status
             ) VALUES ($1, 'REFUND', $2, $3, $4, $5, $5, $6, $7, $8, 'Auction deleted for re-auction', 'COMPLETED')`,
            [
              auction.winner_id,
              auction.final_price,
              w.balance - auction.final_price,
              w.balance,
              w.reserved_balance,
              auction.participant_id,
              auction.id,
              req.user!.id,
            ]
          );
        }
      } else if ((auction.status === "LIVE" || auction.status === "PAUSED") && auction.current_bidder_id && auction.current_bid > 0) {
        await tx.query(
          `UPDATE owner_wallets
           SET reserved_balance = GREATEST(0, reserved_balance - $1), updated_at = NOW()
           WHERE owner_id = $2`,
          [auction.current_bid, auction.current_bidder_id]
        );
      }

      await tx.query(
        `UPDATE participant_profiles
         SET auction_status = 'AVAILABLE', owner_id = NULL, acquired_price = 0, updated_at = NOW()
         WHERE id = $1`,
        [auction.participant_id]
      );
      await tx.query("DELETE FROM bids WHERE auction_id = $1", [auctionId]);
      await tx.query("DELETE FROM auctions WHERE id = $1", [auctionId]);

      return auction;
    });

    await recordAudit("AUCTION_DELETED_FOR_REAUCTION", req.user!.id, "Auction", auctionId, {
      participantId: deleted.participant_id,
      previousStatus: deleted.status,
    });
    if (deleted.winner_id) {
      emitAuctionEvent("wallet:update", { ownerId: deleted.winner_id });
    } else if (deleted.current_bidder_id) {
      emitAuctionEvent("wallet:update", { ownerId: deleted.current_bidder_id });
    }
    emitAuctionEvent("leaderboard:update", {});
    emitAuctionEvent("auction:state", { auctionId, status: "CANCELLED" });

    res.json({ ok: true, participantId: deleted.participant_id });
  } catch (err) {
    next(err);
  }
});

router.post("/auction/next", requireRole("ADMIN", "OWNER"), async (req: AuthenticatedRequest, res, next) => {
  try {
    const settings = await getEventSettings();
    const { rows: active } = await query<{ id: string }>(
      "SELECT id FROM auctions WHERE status IN ('LIVE', 'PAUSED') LIMIT 1"
    );
    if (active[0]) {
      await closeAuction(active[0].id, req.user!.id);
    }

    const nextAuction = await withTransaction((tx) =>
      activateAuctionInTx(tx, undefined, settings.allowSimultaneousAuctions)
    );
    if (!nextAuction) {
      res.json({ auction: null, message: "No more scheduled auctions in queue" });
      return;
    }

    await recordAudit("AUCTION_NEXT_STARTED", req.user!.id, "Auction", nextAuction.id);
    emitAuctionEvent("auction:state", {
      auctionId: nextAuction.id,
      status: "LIVE",
      endsAt: nextAuction.ends_at,
    });

    res.json({ auction: nextAuction });
  } catch (err) {
    next(err);
  }
});

router.get("/event-settings", requireAdmin, async (_req, res, next) => {
  try {
    const settings = await getEventSettings();
    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

const settingsSchema = z.object({
  eventName: z.string().trim().min(2).max(120).optional(),
  eventStatus: z
    .enum(["REGISTRATION", "PROFILE_VERIFICATION", "AUCTION_PREPARATION", "LIVE_AUCTION", "COMPLETED"])
    .optional(),
  auctionEnabled: z.boolean().optional(),
  initialOwnerKP: z.number().int().min(0).optional(),
  defaultStartingBid: z.number().int().min(0).optional(),
  minimumIncrement: z.number().int().min(1).optional(),
  auctionDurationSeconds: z.number().int().min(5).optional(),
  maxParticipantsPerOwner: z.number().int().min(1).optional(),
  allowSimultaneousAuctions: z.boolean().optional(),
  revealOwnerToParticipant: z.boolean().optional(),
  revealAuctionStatusToParticipant: z.boolean().optional(),
  leaderboardSortBy: z.enum(["REMAINING_KP", "ACQUIRED_COUNT", "TOTAL_SPENT"]).optional(),
  antiSnipingSettings: z
    .object({
      enabled: z.boolean(),
      windowSeconds: z.number().int().min(1),
      extensionSeconds: z.number().int().min(1),
    })
    .optional(),
});

router.post("/event-settings", requireAdmin, validateBody(settingsSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const b = req.body as z.infer<typeof settingsSchema>;
    await query(
      `UPDATE event_settings SET
         event_name = COALESCE($1, event_name),
         event_status = COALESCE($2, event_status),
         auction_enabled = COALESCE($3, auction_enabled),
         initial_owner_kp = COALESCE($4, initial_owner_kp),
         default_starting_bid = COALESCE($5, default_starting_bid),
         minimum_increment = COALESCE($6, minimum_increment),
         auction_duration_seconds = COALESCE($7, auction_duration_seconds),
         max_participants_per_owner = COALESCE($8, max_participants_per_owner),
         allow_simultaneous_auctions = COALESCE($9, allow_simultaneous_auctions),
         reveal_owner_to_participant = COALESCE($10, reveal_owner_to_participant),
         reveal_auction_status_to_participant = COALESCE($11, reveal_auction_status_to_participant),
         leaderboard_sort_by = COALESCE($12, leaderboard_sort_by),
         anti_sniping_settings = COALESCE($13::jsonb, anti_sniping_settings),
         updated_at = NOW()
       WHERE key = 'singleton'`,
      [
        b.eventName ?? null,
        b.eventStatus ?? null,
        b.auctionEnabled ?? null,
        b.initialOwnerKP ?? null,
        b.defaultStartingBid ?? null,
        b.minimumIncrement ?? null,
        b.auctionDurationSeconds ?? null,
        b.maxParticipantsPerOwner ?? null,
        b.allowSimultaneousAuctions ?? null,
        b.revealOwnerToParticipant ?? null,
        b.revealAuctionStatusToParticipant ?? null,
        b.leaderboardSortBy ?? null,
        b.antiSnipingSettings ? JSON.stringify(b.antiSnipingSettings) : null,
      ]
    );

    const settings = await getEventSettings();
    await recordAudit("EVENT_SETTINGS_UPDATED", req.user!.id, "EventSettings", "singleton", b);
    emitAuctionEvent("event:settings", {
      eventStatus: settings.eventStatus,
      auctionEnabled: settings.auctionEnabled,
    });

    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

router.get("/kp/reconciliation", requireAdmin, async (_req, res, next) => {
  try {
    const report = await reconcileWallets();
    res.json(report);
  } catch (err) {
    next(err);
  }
});

router.get("/audit-logs", requireAdmin, async (req, res, next) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const { rows } = await query(
      `SELECT l.*, u.name AS actor_name, u.email AS actor_email, u.role AS actor_role
       FROM audit_logs l
       LEFT JOIN users u ON u.id = l.actor_id
       ORDER BY l.timestamp DESC LIMIT $1`,
      [limit]
    );
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

router.post("/reset", requireAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (env.nodeEnv !== "development" && env.nodeEnv !== "test") {
      throw new AppError(
        "Event reset is disabled outside development and test environments",
        403,
        ERROR_CODES.FORBIDDEN
      );
    }
    if (req.body?.confirmText !== "RESET KAIZEN EVENT") {
      throw new AppError("Confirmation phrase 'RESET KAIZEN EVENT' is required", 400);
    }

    await withTransaction(async (tx) => {
      await tx.query("DELETE FROM auction_activity");
      await tx.query("DELETE FROM bids");
      await tx.query("DELETE FROM auctions");
      await tx.query("DELETE FROM wallet_transactions");
      await tx.query(
        "UPDATE owner_wallets SET balance = initial_balance, reserved_balance = 0, total_spent = 0, acquired_count = 0, updated_at = NOW()"
      );
      await tx.query(
        "UPDATE participant_profiles SET auction_status = 'AVAILABLE', owner_id = NULL, acquired_price = 0, updated_at = NOW()"
      );
    });

    await recordAudit("EVENT_RESET", req.user!.id, "EventSettings", "singleton");
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/auction/reset-history", requireAdmin, async (req: AuthenticatedRequest, res, next) => {
  try {
    if (req.body?.confirmText !== "RESET AUCTION HISTORY") {
      throw new AppError("Confirmation phrase 'RESET AUCTION HISTORY' is required", 400);
    }

    const settings = await getEventSettings();
    const resetWalletKP = settings.initialOwnerKP > 0 ? settings.initialOwnerKP : 20000;

    await withTransaction(async (tx) => {
      const { rows: actTbl } = await tx.query<{ reg: string | null }>(
        "SELECT to_regclass('public.auction_activity')::text AS reg"
      );
      if (actTbl[0]?.reg) {
        await tx.query("DELETE FROM auction_activity");
      }
      await tx.query("DELETE FROM wallet_transactions");
      await tx.query("DELETE FROM bids");
      await tx.query("DELETE FROM auctions");
      await tx.query(
        `UPDATE owner_wallets
         SET initial_balance = $1, balance = $1, reserved_balance = 0, total_spent = 0, acquired_count = 0, updated_at = NOW()`,
        [resetWalletKP]
      );
      await tx.query(
        `UPDATE participant_profiles
         SET auction_status = 'AVAILABLE', owner_id = NULL, acquired_price = 0, updated_at = NOW()`
      );
    });

    await recordAudit("AUCTION_HISTORY_RESET", req.user!.id, "EventSettings", "singleton", {
      resetWalletKP,
    });
    emitAuctionEvent("auction:state", { action: "HISTORY_RESET" });
    emitAuctionEvent("leaderboard:update", {});
    emitAuctionEvent("wallet:update", {});

    res.json({ ok: true, walletBalance: resetWalletKP });
  } catch (err) {
    next(err);
  }
});

router.get("/owner-invites", async (_req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT i.*, u.name AS claimed_user_name, u.owner_number AS claimed_owner_number
       FROM owner_invites i
       LEFT JOIN users u ON u.id = i.claimed_user_id
       ORDER BY i.owner_number ASC NULLS LAST, i.created_at ASC`
    );
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        email: r.email,
        ownerName: r.owner_name,
        ownerNumber: r.owner_number,
        initialBalance: r.initial_balance,
        claimedUserId: r.claimed_user_id,
        claimedUserName: r.claimed_user_name ?? null,
        claimedAt: r.claimed_at,
        createdAt: r.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

const ownerInviteSchema = z.object({
  email: z.string().trim().email().toLowerCase().optional(),
  emails: z.array(z.string().trim().email().toLowerCase()).optional(),
  ownerName: z.string().trim().max(100).optional().default(""),
  ownerNumber: z.number().int().min(1).nullable().optional(),
  initialBalance: z.number().int().min(0).nullable().optional(),
});

router.post(
  "/owner-invites",
  validateBody(ownerInviteSchema),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = req.body as z.infer<typeof ownerInviteSchema>;
      const list = [
        ...(body.email ? [body.email] : []),
        ...(body.emails ?? []),
      ].filter((v, idx, arr) => arr.indexOf(v) === idx);

      if (list.length === 0) {
        throw new AppError("Provide at least one valid owner email", 400);
      }
      if (list.length > 1 && body.ownerNumber) {
        throw new AppError("Owner slot number can only be assigned for a single invite", 400);
      }

      const createdItems = await withTransaction(async (tx) => {
        const inserted: unknown[] = [];
        for (const mail of list) {
          const existingUser = await tx.query(
            "SELECT id FROM users WHERE LOWER(email) = LOWER($1)",
            [mail]
          );
          if (existingUser.rows.length > 0) {
            throw new AppError(`Email ${mail} is already registered as a user`, 409);
          }

          const { rows } = await tx.query(
            `INSERT INTO owner_invites (email, owner_name, owner_number, initial_balance, invited_by)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (email) DO UPDATE SET
               owner_name = CASE WHEN EXCLUDED.owner_name <> '' THEN EXCLUDED.owner_name ELSE owner_invites.owner_name END,
               owner_number = COALESCE(EXCLUDED.owner_number, owner_invites.owner_number),
               initial_balance = COALESCE(EXCLUDED.initial_balance, owner_invites.initial_balance),
               updated_at = NOW()
             RETURNING *`,
            [
              mail,
              list.length === 1 ? body.ownerName : "",
              list.length === 1 ? (body.ownerNumber ?? null) : null,
              body.initialBalance ?? null,
              req.user!.id,
            ]
          );
          inserted.push(rows[0]);
        }
        return inserted;
      });

      await recordAudit("OWNER_INVITES_ADDED", req.user!.id, "OwnerInvite", "batch", {
        count: createdItems.length,
        emails: list,
      });

      res.status(201).json({ items: createdItems });
    } catch (err) {
      next(err);
    }
  }
);

router.delete("/owner-invites/:id", async (req: AuthenticatedRequest, res, next) => {
  try {
    const { rows } = await query<{ id: string; email: string; claimed_user_id: string | null }>(
      "SELECT id, email, claimed_user_id FROM owner_invites WHERE id = $1",
      [req.params.id]
    );
    const invite = rows[0];
    if (!invite) throw new AppError("Owner invite not found", 404);
    if (invite.claimed_user_id) {
      throw new AppError("Cannot remove an owner email that has already signed up", 400);
    }
    await query("DELETE FROM owner_invites WHERE id = $1", [invite.id]);
    await recordAudit("OWNER_INVITE_REMOVED", req.user!.id, "OwnerInvite", invite.id, {
      email: invite.email,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
