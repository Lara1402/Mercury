import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { resetAuthRepoSchemaCache } from "../../src/repositories/authRepository.js";

describe("Task 9: Admin Data APIs (Users, Teams, Players, Audit Logs)", () => {
  let app: ReturnType<typeof createApp>;
  let adminCookie: string;
  let ownerCookie: string;
  let userManagerId: string;

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    await connectDB();

    await query("ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check");
    await query(
      "ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('ADMIN', 'OWNER', 'TEAM_MANAGEMENT', 'PARTICIPANT'))"
    );
    await query(`
      CREATE TABLE IF NOT EXISTS team_members (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        team_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        membership_role TEXT NOT NULL DEFAULT 'MANAGER',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (team_id, user_id)
      )
    `);
    resetAuthRepoSchemaCache();

    app = createApp();
  });

  afterAll(async () => {
    resetAuthRepoSchemaCache();
    await disconnectDB();
  });

  beforeEach(async () => {
    await query("DELETE FROM team_members");
    await query("DELETE FROM audit_logs");
    await query("DELETE FROM wallet_transactions");
    await query("DELETE FROM bids");
    await query("DELETE FROM auctions");
    await query("DELETE FROM platform_stats");
    await query("DELETE FROM owner_wallets");
    await query("DELETE FROM participant_profiles");
    await query("DELETE FROM event_settings");
    await query("DELETE FROM users");

    const hash = await bcrypt.hash("Pass1234!", 10);
    await query(
      "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@data.local', $1, 'ADMIN')",
      [hash]
    );
    await query(
      "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner', 'owner@data.local', $1, 'OWNER', 1)",
      [hash]
    );
    userManagerId = (
      await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ('Manager One', 'mgr@data.local', $1, 'TEAM_MANAGEMENT') RETURNING id",
        [hash]
      )
    ).rows[0].id;

    const login = async (email: string) => {
      const res = await request(app)
        .post("/api/v1/auth/session")
        .send({ email, password: "Pass1234!" });
      expect(res.status).toBe(200);
      return res.headers["set-cookie"][0].split(";")[0];
    };

    adminCookie = await login("admin@data.local");
    ownerCookie = await login("owner@data.local");
  });

  it("manages users with filtering, pagination, and role enforcement", async () => {
    const listRes = await request(app)
      .get("/api/v1/users?role=TEAM_MANAGEMENT&page=1&limit=10")
      .set("Cookie", adminCookie);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items).toHaveLength(1);
    expect(listRes.body.data.items[0].email).toBe("mgr@data.local");

    // Owner cannot list or patch users
    expect((await request(app).get("/api/v1/users").set("Cookie", ownerCookie)).status).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/v1/users/${userManagerId}`)
          .set("Cookie", ownerCookie)
          .send({ name: "Hack" })
      ).status
    ).toBe(403);

    // Admin updates user name (audited)
    const patchRes = await request(app)
      .patch(`/api/v1/users/${userManagerId}`)
      .set("Cookie", adminCookie)
      .send({ name: "Manager Updated" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.user.name).toBe("Manager Updated");

    // Validation failure on bad UUID
    const badId = await request(app).get("/api/v1/users/not-a-uuid").set("Cookie", adminCookie);
    expect(badId.status).toBe(400);
    expect(badId.body.error.code).toBe("INVALID_INPUT");
  });

  it("manages teams and enforces one active team per member", async () => {
    const t1Res = await request(app)
      .post("/api/v1/teams")
      .set("Cookie", adminCookie)
      .send({ name: "Team A", email: "teama@data.local", initialBalance: 2000 });
    expect(t1Res.status).toBe(201);
    const t1Id = t1Res.body.data.team.id as string;

    const t2Res = await request(app)
      .post("/api/v1/teams")
      .set("Cookie", adminCookie)
      .send({ name: "Team B", email: "teamb@data.local", initialBalance: 2000 });
    const t2Id = t2Res.body.data.team.id as string;

    // Assign manager to Team A
    const addRes = await request(app)
      .post(`/api/v1/teams/${t1Id}/members`)
      .set("Cookie", adminCookie)
      .send({ userId: userManagerId, membershipRole: "MANAGER" });
    expect(addRes.status).toBe(201);

    // Assigning same user to Team B is blocked (one active team per user)
    const dupAdd = await request(app)
      .post(`/api/v1/teams/${t2Id}/members`)
      .set("Cookie", adminCookie)
      .send({ userId: userManagerId, membershipRole: "MANAGER" });
    expect(dupAdd.status).toBe(409);

    // Remove from Team A, then assign to Team B succeeds
    const remRes = await request(app)
      .delete(`/api/v1/teams/${t1Id}/members/${userManagerId}`)
      .set("Cookie", adminCookie);
    expect(remRes.status).toBe(200);

    const addB = await request(app)
      .post(`/api/v1/teams/${t2Id}/members`)
      .set("Cookie", adminCookie)
      .send({ userId: userManagerId, membershipRole: "CAPTAIN" });
    expect(addB.status).toBe(201);

    // Owner cannot create/edit teams
    expect(
      (
        await request(app)
          .post("/api/v1/teams")
          .set("Cookie", ownerCookie)
          .send({ name: "X", email: "x@data.local" })
      ).status
    ).toBe(403);
  });

  it("manages players, filters/pagination, avatar file validation, and safe delete rules", async () => {
    const p1Res = await request(app)
      .post("/api/v1/players")
      .set("Cookie", adminCookie)
      .send({ name: "Coder One", email: "c1@data.local", codeforcesHandle: "c1_cf", profileVerified: true });
    expect(p1Res.status).toBe(201);
    const p1Id = p1Res.body.data.player.id as string;

    const p2Res = await request(app)
      .post("/api/v1/players")
      .set("Cookie", adminCookie)
      .send({ name: "Coder Two", email: "c2@data.local", profileVerified: false });
    const p2Id = p2Res.body.data.player.id as string;

    await query(
      `INSERT INTO platform_stats (participant_id, platform, handle, current_rating, sync_status)
       VALUES ($1, 'CODEFORCES', 'c1_cf', 2100, 'SYNCED')`,
      [p1Id]
    );

    // Filter by platform & minRating & eligible
    const filtered = await request(app)
      .get("/api/v1/players?platform=CODEFORCES&minRating=2000&eligible=true")
      .set("Cookie", ownerCookie);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.items).toHaveLength(1);
    expect(filtered.body.data.items[0].id).toBe(p1Id);

    // Non-image avatar upload rejected
    const badAvatar = await request(app)
      .post(`/api/v1/players/${p1Id}/avatar`)
      .set("Cookie", adminCookie)
      .attach("avatar", Buffer.from("not an image"), {
        filename: "test.txt",
        contentType: "text/plain",
      });
    expect(badAvatar.status).toBe(400);

    // Player 2 has NO auction history -> hard delete
    const hardDel = await request(app)
      .delete(`/api/v1/players/${p2Id}`)
      .set("Cookie", adminCookie);
    expect(hardDel.status).toBe(200);
    expect(hardDel.body.data).toEqual({ deleted: true, softDeleted: false });

    // Player 1 gets an auction -> soft delete
    await query(
      `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds)
       VALUES ($1, 'COMPLETED', 500, 0, 100, 10)`,
      [p1Id]
    );
    const softDel = await request(app)
      .delete(`/api/v1/players/${p1Id}`)
      .set("Cookie", adminCookie);
    expect(softDel.status).toBe(200);
    expect(softDel.body.data).toEqual({ deleted: true, softDeleted: true });

    const p1After = await request(app).get(`/api/v1/players/${p1Id}`).set("Cookie", adminCookie);
    expect(p1After.body.data.player.auctionStatus).toBe("WITHDRAWN");
    expect(p1After.body.data.player.profileVerified).toBe(false);

    // Paginated audit logs
    const audits = await request(app)
      .get("/api/v1/admin/audit-logs?page=1&limit=5")
      .set("Cookie", adminCookie);
    expect(audits.status).toBe(200);
    expect(audits.body.data.items.length).toBeLessThanOrEqual(5);
    expect(audits.body.data.total).toBeGreaterThanOrEqual(4);
  });

  it("allows adding >10 owners, removing owners, and adding/modifying/removing participants", async () => {
    // Add owner #11 (beyond old 10 cap)
    const createOwnerRes = await request(app)
      .post("/api/admin/owners")
      .set("Cookie", adminCookie)
      .send({
        name: "Sikarwar",
        email: "sikarwar@data.local",
        password: "Password123!",
        ownerNumber: 11,
        initialBalance: 20000,
      });
    expect(createOwnerRes.status).toBe(201);
    expect(createOwnerRes.body.owner.owner_number).toBe(11);
    const createdOwnerId = createOwnerRes.body.owner.id as string;

    // Simulate a wallet transaction where the owner was the actor (e.g., bid reserve/debit)
    await query(
      `INSERT INTO wallet_transactions (
         owner_id, type, amount, previous_balance, new_balance, previous_reserved, new_reserved,
         actor_id, reason, status
       ) VALUES ($1, 'AUCTION_SETTLEMENT', 3000, 20000, 17000, 0, 0, $1, 'Simulated bid settlement', 'COMPLETED')`,
      [createdOwnerId]
    );

    // Remove owner #11
    const removeOwnerRes = await request(app)
      .delete(`/api/admin/owners/${createdOwnerId}`)
      .set("Cookie", adminCookie);
    expect(removeOwnerRes.status).toBe(200);
    expect(removeOwnerRes.body.ok).toBe(true);

    // Add participant
    const createPlayerRes = await request(app)
      .post("/api/admin/participants")
      .set("Cookie", adminCookie)
      .send({
        name: "New Candidate",
        email: "candidate@data.local",
        category: "RISING_STAR",
        year: 1,
        codeforcesHandle: "https://codeforces.com/profile/tourist",
      });
    expect(createPlayerRes.status).toBe(201);
    const pId = createPlayerRes.body.profile.id as string;
    expect(createPlayerRes.body.profile.base_price).toBe(1000);
    expect(createPlayerRes.body.profile.codeforces_handle).toBe("tourist");

    // Modify participant
    const patchPlayerRes = await request(app)
      .patch(`/api/admin/participants/${pId}`)
      .set("Cookie", adminCookie)
      .send({
        displayName: "Updated Candidate",
        category: "MARQUEE",
        year: 2,
      });
    expect(patchPlayerRes.status).toBe(200);
    expect(patchPlayerRes.body.profile.display_name).toBe("Updated Candidate");
    expect(patchPlayerRes.body.profile.category).toBe("MARQUEE");
    expect(patchPlayerRes.body.profile.base_price).toBe(4000);
    expect(patchPlayerRes.body.profile.year).toBe(2);

    // Delete participant
    const delPlayerRes = await request(app)
      .delete(`/api/admin/participants/${pId}`)
      .set("Cookie", adminCookie);
    expect(delPlayerRes.status).toBe(200);
    expect(delPlayerRes.body.ok).toBe(true);
  });

  it("reorders queued auctions and adjusts live/paused auction timer", async () => {
    const p1 = (
      await request(app)
        .post("/api/admin/participants")
        .set("Cookie", adminCookie)
        .send({ name: "Queue One", email: "q1@data.local", category: "ELITE", year: 1 })
    ).body.profile.id as string;
    const p2 = (
      await request(app)
        .post("/api/admin/participants")
        .set("Cookie", adminCookie)
        .send({ name: "Queue Two", email: "q2@data.local", category: "CHALLENGER", year: 2 })
    ).body.profile.id as string;

    const a1 = (
      await request(app)
        .post("/api/admin/auction/create")
        .set("Cookie", adminCookie)
        .send({ participantId: p1, queueOrder: 1 })
    ).body.auction.id as string;
    const a2 = (
      await request(app)
        .post("/api/admin/auction/create")
        .set("Cookie", adminCookie)
        .send({ participantId: p2, queueOrder: 2 })
    ).body.auction.id as string;

    // Move a2 up -> a2 should now have queue_order 1 and a1 queue_order 2
    const reorderRes = await request(app)
      .post("/api/admin/auction/reorder")
      .set("Cookie", adminCookie)
      .send({ auctionId: a2, direction: "UP" });
    expect(reorderRes.status).toBe(200);
    expect(reorderRes.body.moved).toBe(true);

    const { rows: ordered } = await query<{ id: string; queue_order: number }>(
      "SELECT id, queue_order FROM auctions WHERE id IN ($1, $2) ORDER BY queue_order ASC",
      [a1, a2]
    );
    expect(ordered.map((r) => r.id)).toEqual([a2, a1]);

    // Start a2, adjust timer, pause, adjust paused timer
    const startRes = await request(app)
      .post("/api/admin/auction/start")
      .set("Cookie", adminCookie)
      .send({ auctionId: a2 });
    expect(startRes.status).toBe(200);

    const liveTimerRes = await request(app)
      .post("/api/admin/auction/timer")
      .set("Cookie", adminCookie)
      .send({ auctionId: a2, setSeconds: 25 });
    expect(liveTimerRes.status).toBe(200);

    const pauseRes = await request(app)
      .post("/api/admin/auction/pause")
      .set("Cookie", adminCookie)
      .send({ auctionId: a2 });
    expect(pauseRes.status).toBe(200);

    const pausedTimerRes = await request(app)
      .post("/api/admin/auction/timer")
      .set("Cookie", adminCookie)
      .send({ auctionId: a2, addSeconds: 15 });
    expect(pausedTimerRes.status).toBe(200);
    expect(pausedTimerRes.body.auction.paused_remaining_ms).toBeGreaterThanOrEqual(20000);
  });

  it("cleans auction history, queue, and activity while preserving owners/players and resetting wallets to 20k", async () => {
    const ownerRes = await request(app)
      .post("/api/admin/owners")
      .set("Cookie", adminCookie)
      .send({
        name: "Reset Keep Owner",
        email: "keepowner@data.local",
        password: "Password123!",
        ownerNumber: 12,
        initialBalance: 12500,
      });
    expect(ownerRes.status).toBe(201);
    const keepOwnerId = ownerRes.body.owner.id as string;

    const pRes = await request(app)
      .post("/api/admin/participants")
      .set("Cookie", adminCookie)
      .send({ name: "Reset Keep Player", email: "keepplayer@data.local", category: "ELITE", year: 1 });
    expect(pRes.status).toBe(201);
    const keepPlayerId = pRes.body.profile.id as string;

    await query(
      `UPDATE participant_profiles SET auction_status = 'SOLD', owner_id = $1, acquired_price = 3000 WHERE id = $2`,
      [keepOwnerId, keepPlayerId]
    );
    await query(
      `UPDATE owner_wallets SET balance = 17000, reserved_balance = 500, total_spent = 3000, acquired_count = 1 WHERE owner_id = $1`,
      [keepOwnerId]
    );

    const resetRes = await request(app)
      .post("/api/admin/auction/reset-history")
      .set("Cookie", adminCookie)
      .send({ confirmText: "RESET AUCTION HISTORY" });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.walletBalance).toBe(20000);

    const { rows: auctionsLeft } = await query("SELECT id FROM auctions");
    const { rows: bidsLeft } = await query("SELECT id FROM bids");
    const { rows: actLeft } = await query("SELECT id FROM auction_activity");
    const { rows: txLeft } = await query("SELECT id FROM wallet_transactions");
    expect(auctionsLeft).toHaveLength(0);
    expect(bidsLeft).toHaveLength(0);
    expect(actLeft).toHaveLength(0);
    expect(txLeft).toHaveLength(0);

    const { rows: walletAfter } = await query<{
      balance: number;
      reserved_balance: number;
      total_spent: number;
      acquired_count: number;
    }>("SELECT balance, reserved_balance, total_spent, acquired_count FROM owner_wallets WHERE owner_id = $1", [
      keepOwnerId,
    ]);
    expect(walletAfter[0]).toEqual({ balance: 20000, reserved_balance: 0, total_spent: 0, acquired_count: 0 });

    const { rows: playerAfter } = await query<{
      auction_status: string;
      owner_id: string | null;
      acquired_price: number;
    }>("SELECT auction_status, owner_id, acquired_price FROM participant_profiles WHERE id = $1", [keepPlayerId]);
    expect(playerAfter[0]).toEqual({ auction_status: "AVAILABLE", owner_id: null, acquired_price: 0 });
  });
});
