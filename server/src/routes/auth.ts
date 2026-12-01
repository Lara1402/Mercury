import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { query, withTransaction } from "../config/db.js";
import { getEventSettings, recordAudit } from "../services/settingsService.js";
import { createInitialWallet } from "../services/walletService.js";
import {
  mapParticipantProfile,
  type ParticipantProfileRow,
} from "../utils/participantProfile.js";
import {
  clearAuthCookie,
  requireAuth,
  setAuthCookie,
  signAuthToken,
  type AuthenticatedRequest,
  type UserRole,
} from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { AppError } from "../middleware/error.js";
import { authRateLimiter } from "../middleware/rate-limit.js";

const router = Router();

const registerSchema = z.object({
  role: z.enum(["PARTICIPANT", "OWNER"]).optional().default("PARTICIPANT"),
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
});
const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

router.post("/register", authRateLimiter, validateBody(registerSchema), async (req, res, next) => {
  try {
    const settings = await getEventSettings();
    const body = req.body as z.infer<typeof registerSchema>;
    const { role, name, email, password } = body;

    if (role !== "OWNER") {
      throw new AppError("Participant self-registration is disabled; participants are managed by Admin", 403);
    }

    const existing = await query("SELECT id FROM users WHERE LOWER(email) = LOWER($1)", [email]);
    if (existing.rows.length > 0) throw new AppError("Email is already registered", 409);

    const passwordHash = await bcrypt.hash(password, 10);
    const inviteRes = await query<{
      id: string;
      email: string;
      owner_name: string;
      owner_number: number | null;
      initial_balance: number | null;
      claimed_user_id: string | null;
    }>("SELECT * FROM owner_invites WHERE LOWER(email) = LOWER($1)", [email]);

    const invite = inviteRes.rows[0];
    if (!invite) {
      throw new AppError(
        "This email is not registered as an approved Owner. Ask an Admin to add your email first.",
        403
      );
    }
    if (invite.claimed_user_id) {
      throw new AppError("This Owner email is already claimed. Please sign in.", 409);
    }

    const created = await withTransaction(async (tx) => {
      let assignedNumber = invite.owner_number;
      if (!assignedNumber) {
        const usedOwners = await tx.query<{ owner_number: number }>(
          "SELECT owner_number FROM users WHERE role = 'OWNER' AND owner_number IS NOT NULL"
        );
        const reservedInvites = await tx.query<{ owner_number: number }>(
          "SELECT owner_number FROM owner_invites WHERE id <> $1 AND owner_number IS NOT NULL AND claimed_user_id IS NULL",
          [invite.id]
        );
        const taken = new Set<number>([
          ...usedOwners.rows.map((r) => r.owner_number),
          ...reservedInvites.rows.map((r) => r.owner_number),
        ]);
        for (let slot = 1; slot <= 10; slot++) {
          if (!taken.has(slot)) {
            assignedNumber = slot;
            break;
          }
        }
        if (!assignedNumber) {
          throw new AppError("All 10 owner slots are currently assigned", 409);
        }
      }

      const displayName = name || invite.owner_name || `Owner #${assignedNumber}`;
      const userRes = await tx.query<{
        id: string;
        name: string;
        email: string;
        role: UserRole;
        owner_number: number;
      }>(
        `INSERT INTO users (name, email, password_hash, role, owner_number, is_active)
         VALUES ($1, $2, $3, 'OWNER', $4, TRUE)
         RETURNING id, name, email, role, owner_number`,
        [displayName, email, passwordHash, assignedNumber]
      );
      const owner = userRes.rows[0];
      const initialKP = invite.initial_balance ?? settings.initialOwnerKP;
      const wallet = await createInitialWallet(owner.id, initialKP, owner.id, tx);

      await tx.query(
        `UPDATE owner_invites
         SET claimed_user_id = $1, claimed_at = NOW(), owner_number = $2, updated_at = NOW()
         WHERE id = $3`,
        [owner.id, assignedNumber, invite.id]
      );

      return { owner, wallet, assignedNumber };
    });

    await recordAudit("OWNER_REGISTERED", created.owner.id, "User", created.owner.id, {
      ownerNumber: created.assignedNumber,
      email,
    });

    const token = signAuthToken({ id: created.owner.id, role: "OWNER" });
    setAuthCookie(res, token);

    res.status(201).json({
      user: {
        id: created.owner.id,
        name: created.owner.name,
        email: created.owner.email,
        role: created.owner.role,
        ownerNumber: created.owner.owner_number,
      },
      profile: null,
      wallet: created.wallet,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/login", authRateLimiter, validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const { rows } = await query<{
      id: string;
      name: string;
      email: string;
      password_hash: string;
      role: UserRole;
      owner_number: number | null;
      is_active: boolean;
    }>("SELECT id, name, email, password_hash, role, owner_number, is_active FROM users WHERE LOWER(email) = LOWER($1)", [
      email,
    ]);

    const user = rows[0];
    if (!user || !user.is_active) {
      throw new AppError("Invalid email or password", 401);
    }

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      throw new AppError("Invalid email or password", 401);
    }

    const token = signAuthToken({ id: user.id, role: user.role });
    setAuthCookie(res, token);

    await recordAudit("USER_LOGIN", user.id, "User", user.id, { role: user.role });

    res.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        ownerNumber: user.owner_number,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/logout", (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get("/me", requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  let profile: ReturnType<typeof mapParticipantProfile> | null = null;
  if (user.role === "PARTICIPANT") {
    const { rows } = await query<ParticipantProfileRow>(
      `SELECT p.*, u.name AS owner_name, u.owner_number
       FROM participant_profiles p
       LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.user_id = $1`,
      [user.id]
    );
    if (rows[0]) {
      const settings = await getEventSettings();
      profile = mapParticipantProfile(rows[0]);
      if (!settings.revealOwnerToParticipant) profile.ownerId = null;
      if (!settings.revealAuctionStatusToParticipant) profile.auctionStatus = "HIDDEN";
    }
  }
  res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      ownerNumber: user.owner_number,
    },
    profile,
  });
});

export default router;
