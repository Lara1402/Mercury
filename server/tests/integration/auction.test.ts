import http from "node:http";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { io as ioClient } from "socket.io-client";
import bcrypt from "bcryptjs";
import { connectDB, disconnectDB, query } from "../../src/config/db.js";
import { createApp } from "../../src/app.js";
import { initSocket } from "../../src/socket.js";
import {
  closeAuction,
  startAuctionDeadlineTicker,
} from "../../src/services/auctionEngine.js";
import { processExpiredAuctions } from "../../src/workers/auction-expiration.worker.js";
import { createInitialWallet, reconcileWallets } from "../../src/services/walletService.js";

let app: ReturnType<typeof createApp>;
let httpServer: http.Server;
let baseUrl: string;

let adminCookie: string;
let owner1Cookie: string;
let owner2Cookie: string;
let participantCookie: string;

let owner1Id: string;
let owner2Id: string;
let participantProfileId: string;
let auctionId: string;

async function resetAndSeedTestState() {
  await query("DELETE FROM auction_activity");
  await query("DELETE FROM audit_logs");
  await query("DELETE FROM wallet_transactions");
  await query("DELETE FROM bids");
  await query("DELETE FROM auctions");
  await query("DELETE FROM platform_stats");
  await query("DELETE FROM owner_invites");
  await query("DELETE FROM owner_wallets");
  await query("DELETE FROM participant_profiles");
  await query("DELETE FROM event_settings");
  await query("DELETE FROM users");

  await query(
    `INSERT INTO event_settings (key, event_status, auction_enabled, initial_owner_kp, default_starting_bid, minimum_increment, auction_duration_seconds)
     VALUES ('singleton', 'REGISTRATION', TRUE, 5000, 500, 100, 10)`
  );

  const hash = await bcrypt.hash("TestPass123!", 10);
  const adminRes = await query<{ id: string }>(
    "INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@test.local', $1, 'ADMIN') RETURNING id",
    [hash]
  );
  const adminId = adminRes.rows[0].id;

  const o1Res = await query<{ id: string }>(
    "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner One', 'o1@test.local', $1, 'OWNER', 1) RETURNING id",
    [hash]
  );
  owner1Id = o1Res.rows[0].id;
  await createInitialWallet(owner1Id, 5000, adminId);

  const o2Res = await query<{ id: string }>(
    "INSERT INTO users (name, email, password_hash, role, owner_number) VALUES ('Owner Two', 'o2@test.local', $1, 'OWNER', 2) RETURNING id",
    [hash]
  );
  owner2Id = o2Res.rows[0].id;
  await createInitialWallet(owner2Id, 5000, adminId);

  const pUserRes = await query<{ id: string }>(
    "INSERT INTO users (name, email, password_hash, role) VALUES ('Player One', 'p1@test.local', $1, 'PARTICIPANT') RETURNING id",
    [hash]
  );
  const pProfRes = await query<{ id: string }>(
    `INSERT INTO participant_profiles (user_id, participant_id, display_name, profile_verified, auction_status)
     VALUES ($1, 'KZ-001', 'Player One', TRUE, 'AVAILABLE') RETURNING id`,
    [pUserRes.rows[0].id]
  );
  participantProfileId = pProfRes.rows[0].id;

  const aRes = await query<{ id: string }>(
    `INSERT INTO auctions (participant_id, status, starting_bid, current_bid, minimum_increment, duration_seconds, queue_order)
     VALUES ($1, 'SCHEDULED', 500, 0, 100, 10, 1) RETURNING id`,
    [participantProfileId]
  );
  auctionId = aRes.rows[0].id;

  const login = async (email: string) => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email, password: "TestPass123!" });
    expect(res.status).toBe(200);
    return res.headers["set-cookie"][0].split(";")[0];
  };

  adminCookie = await login("admin@test.local");
  owner1Cookie = await login("o1@test.local");
  owner2Cookie = await login("o2@test.local");
  participantCookie = await login("p1@test.local");
}

describe("KAIZEN Auction Platform Integration Tests", () => {
  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    await connectDB();
    app = createApp();
    httpServer = http.createServer(app);
    initSocket(httpServer);
    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        const addr = httpServer.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await disconnectDB();
  });

  beforeEach(async () => {
    await resetAndSeedTestState();
  });

  it("enforces authentication, registration, and role-based authorization", async () => {
    const unauth = await request(app).get("/api/auctions");
    expect(unauth.status).toBe(401);

    const reg = await request(app).post("/api/auth/register").send({
      name: "New Player",
      email: "newp@test.local",
      password: "Password123!",
      codeforcesHandle: "tourist",
    });
    expect(reg.status).toBe(403);

    // Participant cannot start auction or bid
    const pStart = await request(app)
      .post("/api/admin/auction/start")
      .set("Cookie", participantCookie)
      .send({ auctionId });
    expect(pStart.status).toBe(403);

    const pBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", participantCookie)
      .send({ amount: 500, idempotencyKey: "key-1234" });
    expect(pBid.status).toBe(403);

    // Owner cannot access admin endpoints
    const oAdmin = await request(app)
      .get("/api/admin/overview")
      .set("Cookie", owner1Cookie);
    expect(oAdmin.status).toBe(403);
  });

  it("handles bidding, minimum increment, outbid reservation release, idempotency, and settlement", async () => {
    // Cannot bid before auction is LIVE
    const preBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "pre-1" });
    expect(preBid.status).toBe(400);

    // Owner starts auction
    const startRes = await request(app)
      .post("/api/admin/auction/start")
      .set("Cookie", owner1Cookie)
      .send({ auctionId });
    expect(startRes.status).toBe(200);

    // Below starting bid rejected
    const lowBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 400, idempotencyKey: "low-1" });
    expect(lowBid.status).toBe(400);

    // Owner 1 bids 500 KP
    const b1 = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "o1-bid-1" });
    expect(b1.status).toBe(201);

    // Duplicate idempotencyKey returns 200 without double reservation
    const b1Dup = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "o1-bid-1" });
    expect(b1Dup.status).toBe(200);
    expect(b1Dup.body.deduplicated).toBe(true);

    // Check Owner 1 wallet: 500 reserved, 4500 available
    const w1After = await request(app).get("/api/wallet").set("Cookie", owner1Cookie);
    expect(w1After.body.wallet.reservedBalance).toBe(500);
    expect(w1After.body.wallet.availableBalance).toBe(4500);

    // Below min increment (500 + 100 = 600) rejected
    const badInc = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 550, idempotencyKey: "o2-bad-inc" });
    expect(badInc.status).toBe(400);

    // Over balance rejected
    const overBal = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 6000, idempotencyKey: "o2-over" });
    expect(overBal.status).toBe(400);

    // Owner 2 outbids at 700 KP
    const b2 = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 700, idempotencyKey: "o2-bid-1" });
    expect(b2.status).toBe(201);

    // Owner 1 reservation must be released (0 reserved, 5000 available)
    const w1Released = await request(app).get("/api/wallet").set("Cookie", owner1Cookie);
    expect(w1Released.body.wallet.reservedBalance).toBe(0);
    expect(w1Released.body.wallet.availableBalance).toBe(5000);

    // Owner 2 has 700 reserved
    const w2Reserved = await request(app).get("/api/wallet").set("Cookie", owner2Cookie);
    expect(w2Reserved.body.wallet.reservedBalance).toBe(700);
    expect(w2Reserved.body.wallet.availableBalance).toBe(4300);

    // Owner pauses auction; bid must fail while paused
    await request(app).post("/api/admin/auction/pause").set("Cookie", owner1Cookie).send({ auctionId });
    const pausedBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 800, idempotencyKey: "o1-paused" });
    expect(pausedBid.status).toBe(400);

    // Resume and close auction
    await request(app).post("/api/admin/auction/resume").set("Cookie", owner1Cookie).send({ auctionId });
    const closeRes = await request(app)
      .post("/api/admin/auction/close")
      .set("Cookie", owner1Cookie)
      .send({ auctionId });
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.auction.status).toBe("COMPLETED");
    expect(closeRes.body.auction.winner_id).toBe(owner2Id);
    expect(closeRes.body.auction.final_price).toBe(700);

    // Owner 2 wallet settled: balance 4300, reserved 0, totalSpent 700, acquiredCount 1
    const w2Final = await request(app).get("/api/wallet").set("Cookie", owner2Cookie);
    expect(w2Final.body.wallet.balance).toBe(4300);
    expect(w2Final.body.wallet.reservedBalance).toBe(0);
    expect(w2Final.body.wallet.totalSpent).toBe(700);
    expect(w2Final.body.wallet.acquiredCount).toBe(1);

    // Team endpoint reflects acquired player
    const teamRes = await request(app).get(`/api/owners/${owner2Id}/team`).set("Cookie", owner2Cookie);
    expect(teamRes.status).toBe(200);
    expect(teamRes.body.roster).toHaveLength(1);
    expect(teamRes.body.roster[0].acquiredPrice).toBe(700);
  });

  it("handles concurrent bids and duplicate idempotency keys safely without double reservation", async () => {
    await request(app).post("/api/admin/auction/start").set("Cookie", owner1Cookie).send({ auctionId });

    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/auctions/${auctionId}/bid`)
        .set("Cookie", owner1Cookie)
        .send({ amount: 500, idempotencyKey: "conc-1" }),
      request(app)
        .post(`/api/auctions/${auctionId}/bid`)
        .set("Cookie", owner2Cookie)
        .send({ amount: 500, idempotencyKey: "conc-2" }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 400]);

    // Simultaneous duplicate idempotency keys should deduplicate cleanly
    const [d1, d2] = await Promise.all([
      request(app)
        .post(`/api/auctions/${auctionId}/bid`)
        .set("Cookie", owner1Cookie)
        .send({ amount: 700, idempotencyKey: "dup-conc" }),
      request(app)
        .post(`/api/auctions/${auctionId}/bid`)
        .set("Cookie", owner1Cookie)
        .send({ amount: 700, idempotencyKey: "dup-conc" }),
    ]);
    expect([d1.status, d2.status].sort()).toEqual([200, 201]);

    const w1 = await request(app).get("/api/wallet").set("Cookie", owner1Cookie);
    const w2 = await request(app).get("/api/wallet").set("Cookie", owner2Cookie);
    expect(w1.body.wallet.reservedBalance).toBe(700);
    expect(w2.body.wallet.reservedBalance).toBe(0);
  });

  it("resets auction timer to 10s on every valid bid and rejects expired bids", async () => {
    const startRes = await request(app).post("/api/admin/auction/start").set("Cookie", owner1Cookie).send({ auctionId });
    expect(startRes.status).toBe(200);
    expect(startRes.body.auction.duration_seconds).toBe(10);

    // Move ends_at to 7s from now (outside old anti-sniping window) and bid -> should reset to ~10s
    const sevenSecs = new Date(Date.now() + 7000).toISOString();
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [sevenSecs, auctionId]);

    const beforeBid1 = Date.now();
    const bid1 = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "reset-1" });
    const afterBid1 = Date.now();
    expect(bid1.status).toBe(201);
    const endsAt1 = new Date(bid1.body.auction.ends_at).getTime();
    expect(endsAt1).toBeGreaterThanOrEqual(beforeBid1 + 9500);
    expect(endsAt1).toBeLessThanOrEqual(afterBid1 + 10500);

    // Move ends_at to 2s from now and place second bid -> should reset to ~10s (not +15s extension)
    const twoSecs = new Date(Date.now() + 2000).toISOString();
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [twoSecs, auctionId]);

    const beforeBid2 = Date.now();
    const bid2 = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 600, idempotencyKey: "reset-2" });
    const afterBid2 = Date.now();
    expect(bid2.status).toBe(201);
    expect(bid2.body.bid.bid_sequence).toBe(2);
    const endsAt2 = new Date(bid2.body.auction.ends_at).getTime();
    expect(endsAt2).toBeGreaterThanOrEqual(beforeBid2 + 9500);
    expect(endsAt2).toBeLessThanOrEqual(afterBid2 + 10500);

    // Invalid bid must NOT reset ends_at
    const invalidBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 650, idempotencyKey: "invalid-inc" });
    expect(invalidBid.status).toBe(400);
    const afterInvalid = await request(app).get(`/api/auctions/${auctionId}`).set("Cookie", owner1Cookie);
    expect(new Date(afterInvalid.body.auction.endsAt).getTime()).toBe(endsAt2);

    // Expire deadline and verify bid is rejected
    const past = new Date(Date.now() - 2000).toISOString();
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [past, auctionId]);

    const expiredBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 700, idempotencyKey: "expired-1" });
    expect(expiredBid.status).toBe(400);
  });

  it("automatically settles expired live auction via deadline ticker", async () => {
    const ticker = startAuctionDeadlineTicker();
    try {
      await request(app).post("/api/admin/auction/start").set("Cookie", owner1Cookie).send({ auctionId });
      const bidRes = await request(app)
        .post(`/api/auctions/${auctionId}/bid`)
        .set("Cookie", owner1Cookie)
        .send({ amount: 500, idempotencyKey: "auto-settle-1" });
      expect(bidRes.status).toBe(201);

      await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [
        new Date(Date.now() - 200).toISOString(),
        auctionId,
      ]);

      // Wait for ticker (500ms interval) to auto-close and settle
      let settled = false;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const res = await request(app).get(`/api/auctions/${auctionId}`).set("Cookie", owner1Cookie);
        if (res.body.auction.status === "COMPLETED") {
          settled = true;
          expect(res.body.auction.winner.id).toBe(owner1Id);
          expect(res.body.auction.finalPrice).toBe(500);
          expect(res.body.bids[0].status).toBe("ACCEPTED");
          break;
        }
      }
      expect(settled).toBe(true);

      const w1 = await request(app).get("/api/wallet").set("Cookie", owner1Cookie);
      expect(w1.body.wallet.balance).toBe(4500);
      expect(w1.body.wallet.reservedBalance).toBe(0);
      expect(w1.body.wallet.totalSpent).toBe(500);
      expect(w1.body.wallet.acquiredCount).toBe(1);
    } finally {
      ticker.stop();
    }
  });

  it("enforces maxParticipantsPerOwner and refunds escrow on auction cancellation", async () => {
    await query("UPDATE event_settings SET max_participants_per_owner = 1 WHERE key = 'singleton'");
    await query("UPDATE owner_wallets SET acquired_count = 1 WHERE owner_id = $1", [owner1Id]);

    await request(app).post("/api/admin/auction/start").set("Cookie", owner1Cookie).send({ auctionId });
    const blockedBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "cap-1" });
    expect(blockedBid.status).toBe(400);

    const okBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 500, idempotencyKey: "cap-ok" });
    expect(okBid.status).toBe(201);

    const cancelRes = await request(app)
      .post("/api/admin/auction/cancel")
      .set("Cookie", owner1Cookie)
      .send({ auctionId });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.auction.status).toBe("CANCELLED");

    const w2 = await request(app).get("/api/wallet").set("Cookie", owner2Cookie);
    expect(w2.body.wallet.reservedBalance).toBe(0);
    expect(w2.body.wallet.availableBalance).toBe(5000);
  });

  it("broadcasts authenticated realtime Socket.IO events on bid", async () => {
    await request(app).post("/api/admin/auction/start").set("Cookie", owner1Cookie).send({ auctionId });

    const socket = ioClient(baseUrl, {
      extraHeaders: { Cookie: owner1Cookie },
      transports: ["websocket"],
    });

    try {
      const received = new Promise<{ currentBid: number; endsAt: string | null; bid: { bidSequence: number } }>(
        (resolve, reject) => {
          socket.on("connect_error", reject);
          socket.on("auction:bid", (payload) => resolve(payload));
        }
      );

      await new Promise<void>((resolve) => socket.on("connect", () => resolve()));

      const bidRes = await request(app)
        .post(`/api/auctions/${auctionId}/bid`)
        .set("Cookie", owner2Cookie)
        .send({ amount: 500, idempotencyKey: "ws-bid-1" });
      expect(bidRes.status).toBe(201);

      const eventPayload = await received;
      expect(eventPayload.currentBid).toBe(500);
      expect(eventPayload.endsAt).toBeTruthy();
      expect(eventPayload.bid.bidSequence).toBe(1);
    } finally {
      socket.disconnect();
    }
  });

  it("handles 20 simultaneous bids without duplicate sequences, negative balances, or reconciliation errors", async () => {
    await request(app).post("/api/admin/auction/start").set("Cookie", owner1Cookie).send({ auctionId });

    const requests = Array.from({ length: 20 }, (_, i) => {
      const cookie = i % 2 === 0 ? owner1Cookie : owner2Cookie;
      return request(app)
        .post(`/api/auctions/${auctionId}/bid`)
        .set("Cookie", cookie)
        .send({ amount: 500 + i * 100, idempotencyKey: `burst-${i}` });
    });
    const responses = await Promise.all(requests);
    const accepted = responses.filter((r) => r.status === 201);
    expect(accepted.length).toBeGreaterThanOrEqual(1);

    const { rows: bidRows } = await query<{ bid_sequence: number }>(
      "SELECT bid_sequence FROM bids WHERE auction_id = $1 ORDER BY bid_sequence ASC",
      [auctionId]
    );
    expect(bidRows.map((r) => r.bid_sequence)).toEqual(
      Array.from({ length: bidRows.length }, (_, idx) => idx + 1)
    );

    await expect(
      query("UPDATE bids SET amount = 999999 WHERE auction_id = $1", [auctionId])
    ).rejects.toThrow();

    const recRes = await request(app).get("/api/admin/kp/reconciliation").set("Cookie", adminCookie);
    expect(recRes.status).toBe(200);
    expect(recRes.body.ok).toBe(true);
    expect(recRes.body.mismatchCount).toBe(0);
  });

  it("marks unsold auctions, handles idempotent close workers, and enforces immutability", async () => {
    const readyRes = await request(app).get("/api/ready");
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.database).toBe("connected");

    // Unsold path with immediate deadline recovery via processExpiredAuctions
    await request(app).post("/api/admin/auction/start").set("Cookie", owner1Cookie).send({ auctionId });
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [
      new Date(Date.now() - 500).toISOString(),
      auctionId,
    ]);
    await Promise.all([processExpiredAuctions({ autoAdvanceNext: false }), closeAuction(auctionId, null)]);

    const unsoldRes = await request(app).get(`/api/auctions/${auctionId}`).set("Cookie", owner1Cookie);
    expect(unsoldRes.body.auction.status).toBe("COMPLETED");
    expect(unsoldRes.body.auction.finalPrice).toBeNull();
    expect(unsoldRes.body.auction.participant.auctionStatus).toBe("UNSOLD");

    const recAfterUnsold = await reconcileWallets();
    expect(recAfterUnsold.ok).toBe(true);

    // Idempotent KP adjustment & discrepancy detection
    const adj1 = await request(app)
      .patch(`/api/admin/owners/${owner1Id}`)
      .set("Cookie", adminCookie)
      .send({ deltaKP: 500, reason: "Bonus", idempotencyKey: "adj-key-1" });
    expect(adj1.status).toBe(200);
    expect(adj1.body.wallet.balance).toBe(5500);

    const adj2 = await request(app)
      .patch(`/api/admin/owners/${owner1Id}`)
      .set("Cookie", adminCookie)
      .send({ deltaKP: 500, reason: "Bonus", idempotencyKey: "adj-key-1" });
    expect(adj2.status).toBe(200);
    expect(adj2.body.wallet.balance).toBe(5500);

    // Immutability triggers block updates on wallet_transactions, audit_logs, and core bids fields
    await expect(
      query("UPDATE wallet_transactions SET amount = 999999 WHERE owner_id = $1", [owner1Id])
    ).rejects.toThrow();
    await expect(query("UPDATE audit_logs SET action = 'TAMPERED'")).rejects.toThrow();

    // Activity persisted in audit_logs under AuctionActivity
    const { rows: acts } = await query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE entity_type = 'AuctionActivity' AND entity_id = $1",
      [auctionId]
    );
    expect(acts.map((a) => a.action)).toContain("PLAYER_UNSOLD");

    // Reconciliation catches direct wallet tampering
    await query("UPDATE owner_wallets SET balance = balance + 123 WHERE owner_id = $1", [owner1Id]);
    const recTampered = await reconcileWallets();
    expect(recTampered.ok).toBe(false);
    expect(recTampered.mismatchCount).toBe(1);
  });

  it("enforces category base prices, dynamic 250/500 KP increments, max 5 squad, and mandatory year composition", async () => {
    await query(
      "UPDATE event_settings SET initial_owner_kp = 20000, default_starting_bid = 1000, minimum_increment = 250, max_participants_per_owner = 5 WHERE key = 'singleton'"
    );

    // Admin creates a Marquee 3rd-year player (base_price = 4000)
    const createPRes = await request(app)
      .post("/api/admin/participants")
      .set("Cookie", adminCookie)
      .send({
        name: "Marquee Senior",
        email: "marquee@test.local",
        codeforcesHandle: "marquee_cf",
        category: "MARQUEE",
        year: 3,
      });
    expect(createPRes.status).toBe(201);
    expect(createPRes.body.profile.category).toBe("MARQUEE");
    expect(createPRes.body.profile.base_price).toBe(4000);
    expect(createPRes.body.profile.year).toBe(3);

    // Queued auction defaults starting_bid to category base_price (4000) and minimum_increment to 250
    const createARes = await request(app)
      .post("/api/admin/auction/create")
      .set("Cookie", adminCookie)
      .send({ participantId: createPRes.body.profile.id });
    expect(createARes.status).toBe(201);
    const marqueeAuctionId = createARes.body.auction.id as string;
    expect(createARes.body.auction.starting_bid).toBe(4000);
    expect(createARes.body.auction.minimum_increment).toBe(250);

    // Give owner1 20,000 KP and simulate 2 already-acquired 3rd-year players (0 first-yr, 0 second-yr)
    await query("UPDATE owner_wallets SET balance = 20000 WHERE owner_id = $1", [owner1Id]);
    for (let i = 1; i <= 2; i++) {
      const u = await query<{ id: string }>(
        "INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, 'hash', 'PARTICIPANT') RETURNING id",
        [`Sen ${i}`, `sen${i}@test.local`]
      );
      await query(
        `INSERT INTO participant_profiles (user_id, participant_id, display_name, year, category, base_price, profile_verified, auction_status, owner_id, acquired_price)
         VALUES ($1, $2, $3, 3, 'ELITE', 3000, TRUE, 'SOLD', $4, 3000)`,
        [u.rows[0].id, `KZ-90${i}`, `Sen ${i}`, owner1Id]
      );
    }

    await request(app).post("/api/admin/auction/start").set("Cookie", owner1Cookie).send({ auctionId: marqueeAuctionId });

    // Owner1 has 2 seniors and 3 slots left; buying another 3rd-year would leave 2 slots for 2 first-yr + 1 second-yr (3 needed) -> blocked
    const compBlocked = await request(app)
      .post(`/api/auctions/${marqueeAuctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 4000, idempotencyKey: "comp-block-1" });
    expect(compBlocked.status).toBe(400);

    // Owner2 has 0 players -> can bid 4000 (base), then +250 (<5000), then 5000, then +500 (>=5000)
    await query("UPDATE owner_wallets SET balance = 20000 WHERE owner_id = $1", [owner2Id]);
    const b4000 = await request(app)
      .post(`/api/auctions/${marqueeAuctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 4000, idempotencyKey: "dyn-1" });
    expect(b4000.status).toBe(201);

    const bBad200 = await request(app)
      .post(`/api/auctions/${marqueeAuctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 4200, idempotencyKey: "dyn-bad-200" });
    expect(bBad200.status).toBe(400);

    const b4250 = await request(app)
      .post(`/api/auctions/${marqueeAuctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 4250, idempotencyKey: "dyn-2" });
    expect(b4250.status).toBe(201);

    const b5000 = await request(app)
      .post(`/api/auctions/${marqueeAuctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 5000, idempotencyKey: "dyn-3" });
    expect(b5000.status).toBe(201);

    // At 5000 KP, +250 must be rejected; +500 (5500) must succeed
    const b5250 = await request(app)
      .post(`/api/auctions/${marqueeAuctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 5250, idempotencyKey: "dyn-bad-5250" });
    expect(b5250.status).toBe(400);

    const b5500 = await request(app)
      .post(`/api/auctions/${marqueeAuctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 5500, idempotencyKey: "dyn-4" });
    expect(b5500.status).toBe(201);
  });

  it("normalizes all 6 coding platform URLs/handles on admin participant creation and exposes canonical links", async () => {
    const created = await request(app)
      .post("/api/admin/participants")
      .set("Cookie", adminCookie)
      .send({
        name: "Link Tester",
        email: "links@test.local",
        password: "Password123!",
        codeforcesHandle: "https://codeforces.com/profile/tourist",
        leetcodeHandle: "https://leetcode.com/u/neal_wu/",
        codechefHandle: "https://www.codechef.com/users/gennady_cc",
        hackerrankHandle: "https://www.hackerrank.com/profile/hr_coder",
        gfgHandle: "https://www.geeksforgeeks.org/user/gfg_coder/",
        githubUsername: "https://github.com/torvalds",
      });
    expect(created.status).toBe(201);

    const detail = await request(app)
      .get(`/api/participants/${created.body.profile.id}`)
      .set("Cookie", adminCookie);
    expect(detail.status).toBe(200);
    expect(detail.body.profile.codeforcesHandle).toBe("tourist");
    expect(detail.body.profile.leetcodeHandle).toBe("neal_wu");
    expect(detail.body.profile.codechefHandle).toBe("gennady_cc");
    expect(detail.body.profile.hackerrankHandle).toBe("hr_coder");
    expect(detail.body.profile.gfgHandle).toBe("gfg_coder");
    expect(detail.body.profile.githubUsername).toBe("torvalds");
    expect(detail.body.profile.platformLinks).toEqual({
      codeforces: "https://codeforces.com/profile/tourist",
      leetcode: "https://leetcode.com/u/neal_wu/",
      codechef: "https://www.codechef.com/users/gennady_cc",
      hackerrank: "https://www.hackerrank.com/profile/hr_coder",
      geeksforgeeks: "https://www.geeksforgeeks.org/user/gfg_coder/",
      github: "https://github.com/torvalds",
    });
  });

  it("allows Admin to pre-register owner emails, lets invited owners sign up, and rejects unapproved owner signups", async () => {
    const unapproved = await request(app).post("/api/auth/register").send({
      role: "OWNER",
      name: "Rogue Team",
      email: "rogue@test.local",
      password: "Password123!",
    });
    expect(unapproved.status).toBe(403);

    const inviteRes = await request(app)
      .post("/api/admin/owner-invites")
      .set("Cookie", adminCookie)
      .send({
        emails: ["newowner@test.local"],
        ownerName: "Team Three",
        ownerNumber: 3,
        initialBalance: 20000,
      });
    expect(inviteRes.status).toBe(201);

    const ownerSignup = await request(app).post("/api/auth/register").send({
      role: "OWNER",
      name: "Team Three",
      email: "newowner@test.local",
      password: "Password123!",
    });
    expect(ownerSignup.status).toBe(201);
    expect(ownerSignup.body.user.role).toBe("OWNER");
    expect(ownerSignup.body.user.ownerNumber).toBe(3);
    expect(ownerSignup.body.wallet.balance).toBe(20000);

    const listInvites = await request(app)
      .get("/api/admin/owner-invites")
      .set("Cookie", adminCookie);
    expect(listInvites.status).toBe(200);
    expect(listInvites.body.items[0].claimedUserId).toBe(ownerSignup.body.user.id);
  });

  it("enforces 30s preview with bidding disabled, starts 10s countdown on 1st valid bid, resets on valid bids, ignores invalid bids, and settles on expiry", async () => {
    const startRes = await request(app)
      .post("/api/admin/auction/start")
      .set("Cookie", adminCookie)
      .send({ auctionId, previewSeconds: 30 });
    expect(startRes.status).toBe(200);
    expect(startRes.body.auction.preview_ends_at).toBeTruthy();
    expect(startRes.body.auction.ends_at).toBeNull();

    // Bids during 30s preview are rejected and do not set ends_at
    const previewBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "prev-1" });
    expect(previewBid.status).toBe(400);

    const duringPreview = await request(app).get("/api/auctions").set("Cookie", owner1Cookie);
    expect(duringPreview.body.liveAuction.endsAt).toBeNull();
    expect(duringPreview.body.liveAuction.previewEndsAt).toBeTruthy();

    // End the 30s preview; bidding opens without a countdown until 1st valid bid
    await query("UPDATE auctions SET preview_ends_at = $1 WHERE id = $2", [
      new Date(Date.now() - 1000).toISOString(),
      auctionId,
    ]);

    const firstBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner1Cookie)
      .send({ amount: 500, idempotencyKey: "first-post-preview" });
    expect(firstBid.status).toBe(201);
    const firstDeadlineMs = new Date(firstBid.body.auction.ends_at).getTime();
    expect(firstDeadlineMs).toBeGreaterThan(Date.now() + 5000);

    // Rejected/invalid bid does not alter ends_at
    const badBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 550, idempotencyKey: "bad-inc-1" });
    expect(badBid.status).toBe(400);
    const { rows: afterBad } = await query<{ ends_at: string }>(
      "SELECT ends_at FROM auctions WHERE id = $1",
      [auctionId]
    );
    expect(new Date(afterBad[0].ends_at).getTime()).toBe(firstDeadlineMs);

    // Subsequent valid bid resets countdown to 10 seconds
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [
      new Date(Date.now() + 2000).toISOString(),
      auctionId,
    ]);
    const secondBid = await request(app)
      .post(`/api/auctions/${auctionId}/bid`)
      .set("Cookie", owner2Cookie)
      .send({ amount: 750, idempotencyKey: "second-post-preview" });
    expect(secondBid.status).toBe(201);
    expect(new Date(secondBid.body.auction.ends_at).getTime()).toBeGreaterThan(Date.now() + 5000);

    // Expire countdown and verify automatic settlement awards highest valid bidder (owner2)
    await query("UPDATE auctions SET ends_at = $1 WHERE id = $2", [
      new Date(Date.now() - 1000).toISOString(),
      auctionId,
    ]);
    const closed = await processExpiredAuctions({ autoAdvanceNext: false });
    expect(closed).toBe(1);

    const { rows: settled } = await query<{ status: string; winner_id: string; final_price: number }>(
      "SELECT status, winner_id, final_price FROM auctions WHERE id = $1",
      [auctionId]
    );
    expect(settled[0].status).toBe("COMPLETED");
    expect(settled[0].winner_id).toBe(owner2Id);
    expect(settled[0].final_price).toBe(750);

    // Rebid a SOLD participant: refunds owner2's wallet and queues a new SCHEDULED auction
    const rebidSold = await request(app)
      .post(`/api/admin/participants/${participantProfileId}/reauction`)
      .set("Cookie", adminCookie);
    expect(rebidSold.status).toBe(201);
    expect(rebidSold.body.refundedOwnerId).toBe(owner2Id);
    expect(rebidSold.body.refundedAmount).toBe(750);
    expect(rebidSold.body.auction.status).toBe("SCHEDULED");

    const w2After = await request(app).get("/api/wallet").set("Cookie", owner2Cookie);
    expect(w2After.body.wallet.balance).toBe(5000);
    expect(w2After.body.wallet.acquiredCount).toBe(0);

    // Rebid an UNSOLD participant: resets to AVAILABLE and queues a SCHEDULED auction
    await query("DELETE FROM auctions WHERE participant_id = $1 AND status = 'SCHEDULED'", [
      participantProfileId,
    ]);
    await query("UPDATE participant_profiles SET auction_status = 'UNSOLD' WHERE id = $1", [
      participantProfileId,
    ]);
    const rebidUnsold = await request(app)
      .post(`/api/admin/participants/${participantProfileId}/reauction`)
      .set("Cookie", adminCookie);
    expect(rebidUnsold.status).toBe(201);
    expect(rebidUnsold.body.refundedAmount).toBe(0);
    expect(rebidUnsold.body.auction.status).toBe("SCHEDULED");
  });
});
