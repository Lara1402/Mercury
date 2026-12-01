import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { query } from "../config/db.js";
import { recordAudit } from "../services/settingsService.js";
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

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

router.post("/register", authRateLimiter, (_req, _res, next) => {
  next(
    new AppError(
      "Participant self-registration is disabled; participants are managed by Admin",
      403
    )
  );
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
  let profile = null;
  if (user.role === "PARTICIPANT") {
    const { rows } = await query(
      "SELECT * FROM participant_profiles WHERE user_id = $1",
      [user.id]
    );
    profile = rows[0] ?? null;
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
