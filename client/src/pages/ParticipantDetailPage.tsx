import { useEffect, useState, useCallback, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { AuctionItem, OwnerWalletData, ParticipantItem, PlatformStat, PlayerCategory } from "../lib/types";
import { CATEGORY_BASE_PRICE_KP } from "../lib/auctionRules";
import { CODING_PLATFORMS } from "../lib/platforms";
import { ParticipantHeader } from "../components/ParticipantHeader";
import { RatingCard } from "../components/ui/RatingCard";
import { ChartCard } from "../components/ui/ChartCard";
import { RatingGraph } from "../components/ui/RatingGraph";
import { StatCard } from "../components/ui/StatCard";
import { BidPanel } from "../components/BidPanel";
import { AuctionTimer } from "../components/AuctionTimer";
import { Currency } from "../components/ui/Currency";
import { Button } from "../components/ui/Button";
import { LoadingState } from "../components/ui/LoadingState";
import { ErrorState } from "../components/ui/ErrorState";
import { useToast } from "../components/ui/Toast";

export function ParticipantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, socket } = useAuth();
  const { pushToast } = useToast();

  const [participant, setParticipant] = useState<ParticipantItem | null>(null);
  const [stats, setStats] = useState<PlatformStat[]>([]);
  const [auction, setAuction] = useState<AuctionItem | null>(null);
  const [wallet, setWallet] = useState<OwnerWalletData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editForm, setEditForm] = useState<{
    displayName: string;
    bio: string;
    category: PlayerCategory;
    basePrice: string;
    year: string;
    profileVerified: boolean;
    codeforcesHandle: string;
    leetcodeHandle: string;
    codechefHandle: string;
    hackerrankHandle: string;
    gfgHandle: string;
    githubUsername: string;
  } | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError("");
    try {
      const res = await api<{
        profile: ParticipantItem;
        stats: PlatformStat[];
        auction: AuctionItem | null;
      }>(`/api/participants/${id}`);
      setParticipant(res.profile);
      setStats(res.stats);
      setAuction(res.auction);

      if (user?.role === "OWNER") {
        const w = await api<{ wallet: OwnerWalletData }>("/api/wallet");
        setWallet(w.wallet);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load profile");
    } finally {
      setLoading(false);
    }
  }, [id, user?.role]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!socket) return;

    const onBid = (payload: {
      auctionId: string;
      currentBid: number;
      currentBidderId: string;
      currentBidderName: string;
      currentBidderNumber: number | null;
      endsAt: string | null;
    }) => {
      setAuction((prev) =>
        prev && prev.id === payload.auctionId
          ? {
              ...prev,
              currentBid: payload.currentBid,
              endsAt: payload.endsAt,
              currentBidder: {
                id: payload.currentBidderId,
                name: payload.currentBidderName,
                ownerNumber: payload.currentBidderNumber,
              },
            }
          : prev
      );
    };

    const onRefresh = () => {
      void load();
    };

    const onWallet = async (payload: { ownerId: string }) => {
      if (user?.id === payload.ownerId && user?.role === "OWNER") {
        const w = await api<{ wallet: OwnerWalletData }>("/api/wallet");
        setWallet(w.wallet);
      }
    };

    socket.on("auction:bid", onBid);
    socket.on("auction:state", onRefresh);
    socket.on("auction:closed", onRefresh);
    socket.on("wallet:update", onWallet);

    return () => {
      socket.off("auction:bid", onBid);
      socket.off("auction:state", onRefresh);
      socket.off("auction:closed", onRefresh);
      socket.off("wallet:update", onWallet);
    };
  }, [socket, load, user?.id, user?.role]);

  const handleSync = async () => {
    if (!id) return;
    setSyncing(true);
    try {
      await api(`/api/participants/${id}/sync`, { method: "POST" });
      pushToast("Platform sync completed", "success");
      await load();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Sync failed", "error");
    } finally {
      setSyncing(false);
    }
  };

  const openEdit = () => {
    if (!participant) return;
    setEditForm({
      displayName: participant.displayName,
      bio: participant.bio ?? "",
      category: participant.category ?? "RISING_STAR",
      basePrice: String(participant.basePrice ?? CATEGORY_BASE_PRICE_KP[participant.category ?? "RISING_STAR"]),
      year: participant.year ? String(participant.year) : "",
      profileVerified: participant.profileVerified,
      codeforcesHandle: participant.codeforcesHandle,
      leetcodeHandle: participant.leetcodeHandle,
      codechefHandle: participant.codechefHandle,
      hackerrankHandle: participant.hackerrankHandle ?? "",
      gfgHandle: participant.gfgHandle ?? "",
      githubUsername: participant.githubUsername,
    });
    setEditOpen(true);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!participant || !editForm) return;
    setSaving(true);
    try {
      await api(`/api/admin/participants/${participant.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          displayName: editForm.displayName,
          bio: editForm.bio,
          category: editForm.category,
          basePrice: Number(editForm.basePrice),
          year: editForm.year ? Number(editForm.year) : null,
          profileVerified: editForm.profileVerified,
          codeforcesHandle: editForm.codeforcesHandle,
          leetcodeHandle: editForm.leetcodeHandle,
          codechefHandle: editForm.codechefHandle,
          hackerrankHandle: editForm.hackerrankHandle,
          gfgHandle: editForm.gfgHandle,
          githubUsername: editForm.githubUsername,
        }),
      });
      pushToast("Participant profile updated", "success");
      setEditOpen(false);
      await load();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to update profile", "error");
    } finally {
      setSaving(false);
    }
  };

  const runAdminPost = async (path: string, body: Record<string, unknown>, msg: string) => {
    try {
      await api(path, { method: "POST", body: JSON.stringify(body) });
      pushToast(msg, "success");
      await load();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Action failed", "error");
    }
  };

  const handleUnqueue = async (auctionId: string) => {
    try {
      await api(`/api/admin/auction/${auctionId}`, { method: "DELETE" });
      pushToast("Removed from auction queue", "success");
      await load();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to unqueue", "error");
    }
  };

  const handleDeleteProfile = async () => {
    if (!participant) return;
    try {
      await api(`/api/admin/participants/${participant.id}`, { method: "DELETE" });
      pushToast(`Removed ${participant.participantId}`, "success");
      navigate("/admin");
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to remove participant", "error");
    }
  };

  if (loading) return <LoadingState label="Loading participant profile" />;
  if (error || !participant) return <ErrorState message={error || "Not found"} onRetry={load} />;

  const cf = stats.find((s) => s.platform === "CODEFORCES");
  const lc = stats.find((s) => s.platform === "LEETCODE");
  const gh = stats.find((s) => s.platform === "GITHUB");
  const totalSolved = stats.reduce((sum, s) => sum + (s.totalSolved ?? 0), 0);
  const isQueued = Boolean(auction && (auction.status === "SCHEDULED" || auction.status === "CREATED"));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link
          to="/auction"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--color-border-grey)] bg-[var(--color-white)] px-3 text-xs font-medium text-[var(--color-near-black)] transition-colors hover:bg-[var(--color-light-grey)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-near-black)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>Back to Auction</span>
        </Link>
      </div>

      <ParticipantHeader participant={participant} />

      {user?.role === "ADMIN" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3">
            <span className="text-xs font-medium text-[var(--text-muted)]">Admin controls</span>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => (editOpen ? setEditOpen(false) : openEdit())}>
                {editOpen ? "Close editor" : "Edit profile"}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  void runAdminPost(
                    `/api/admin/participants/${participant.id}/verify`,
                    { verified: !participant.profileVerified },
                    "Verification updated"
                  )
                }
              >
                {participant.profileVerified ? "Unverify" : "Verify"}
              </Button>
              {participant.auctionStatus === "AVAILABLE" && !isQueued && (
                <Button
                  size="sm"
                  onClick={() => void runAdminPost("/api/admin/auction/create", { participantId: participant.id }, "Added to auction queue")}
                >
                  Queue
                </Button>
              )}
              {isQueued && auction && (
                <>
                  <Button
                    size="sm"
                    onClick={() => void runAdminPost("/api/admin/auction/start", { auctionId: auction.id }, "Auction started")}
                  >
                    Start now
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void handleUnqueue(auction.id)}>
                    Unqueue
                  </Button>
                </>
              )}
              {(participant.auctionStatus === "SOLD" || participant.auctionStatus === "UNSOLD") && (
                <Button
                  size="sm"
                  onClick={() =>
                    void runAdminPost(
                      `/api/admin/participants/${participant.id}/reauction`,
                      {},
                      participant.auctionStatus === "SOLD"
                        ? "Player re-queued & owner wallet refunded"
                        : "Unsold player re-queued for rebid"
                    )
                  }
                >
                  Rebid
                </Button>
              )}
              <Button variant="secondary" size="sm" onClick={handleSync} disabled={syncing}>
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>{syncing ? "Syncing..." : "Sync platforms"}</span>
              </Button>
            </div>
          </div>

          {editOpen && editForm && (
            <form
              onSubmit={handleSaveProfile}
              className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
            >
              <div className="text-xs font-medium text-[var(--text-primary)]">
                Edit player profile · <span className="font-mono">{participant.participantId}</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  required
                  placeholder="Full name"
                  value={editForm.displayName}
                  onChange={(e) => setEditForm({ ...editForm, displayName: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
                />
                <select
                  aria-label="Player category"
                  value={editForm.category}
                  onChange={(e) => {
                    const cat = e.target.value as PlayerCategory;
                    setEditForm({
                      ...editForm,
                      category: cat,
                      basePrice: String(CATEGORY_BASE_PRICE_KP[cat]),
                    });
                  }}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-sm"
                >
                  <option value="MARQUEE">Marquee (4,000 KP)</option>
                  <option value="ELITE">Elite (3,000 KP)</option>
                  <option value="CHALLENGER">Challenger (2,000 KP)</option>
                  <option value="RISING_STAR">Rising Star (1,000 KP)</option>
                </select>
                <input
                  required
                  type="number"
                  min={0}
                  step={50}
                  placeholder="Base price (KP)"
                  value={editForm.basePrice}
                  onChange={(e) => setEditForm({ ...editForm, basePrice: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
                />
                <select
                  aria-label="Academic year"
                  value={editForm.year}
                  onChange={(e) => setEditForm({ ...editForm, year: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-sm"
                >
                  <option value="">Year unset</option>
                  <option value="1">1st Year</option>
                  <option value="2">2nd Year</option>
                  <option value="3">3rd Year</option>
                  <option value="4">4th Year</option>
                </select>
                {CODING_PLATFORMS.map((p) => (
                  <input
                    key={p.key}
                    placeholder={p.shortLabel + " link or handle"}
                    value={editForm[p.key]}
                    onChange={(e) => setEditForm({ ...editForm, [p.key]: e.target.value })}
                    className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 font-mono text-xs"
                  />
                ))}
                <input
                  placeholder="Bio / notes (optional)"
                  value={editForm.bio}
                  onChange={(e) => setEditForm({ ...editForm, bio: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm sm:col-span-2"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={editForm.profileVerified}
                    onChange={(e) => setEditForm({ ...editForm, profileVerified: e.target.checked })}
                  />
                  Profile verified
                </label>
                <div className="flex gap-2">
                  {participant.auctionStatus !== "LIVE" && participant.auctionStatus !== "SOLD" && (
                    <Button type="button" size="sm" variant="danger" onClick={() => void handleDeleteProfile()}>
                      Remove participant
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="secondary" onClick={() => setEditOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={saving}>
                    {saving ? "Saving..." : "Save changes"}
                  </Button>
                </div>
              </div>
            </form>
          )}
        </div>
      )}

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-[var(--text-primary)]">Competitive intelligence</h2>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats
          .filter((s) => Boolean(s.handle) || s.syncStatus === "SYNCED")
          .map((s) => (
          <RatingCard
            key={s.id}
            platform={s.platform}
            handle={s.handle}
            rating={s.currentRating}
            maxRating={s.highestRating}
            rank={s.rank}
            solved={s.totalSolved}
            syncStatus={s.syncStatus}
            errorMessage={s.errorMessage}
            isMockData={s.isMockData}
          />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard
          title="Codeforces rating progression"
          subtitle="Historical contest rating"
          className="lg:col-span-2"
        >
          <RatingGraph data={cf?.ratingHistory ?? []} />
        </ChartCard>

        <div className="space-y-4">
          <StatCard
            label="Cross-platform solved (un-deduplicated sum)"
            value={totalSolved}
            sublabel="Sum of reported platform totals"
          />
          {lc?.difficultyStats && (
            <StatCard
              label="LeetCode difficulty split"
              value={`${lc.difficultyStats.easy ?? 0}E / ${lc.difficultyStats.medium ?? 0}M / ${lc.difficultyStats.hard ?? 0}H`}
            />
          )}
          {gh?.extraStats && (
            <StatCard
              label="GitHub activity"
              value={`${gh.extraStats.publicRepos ?? 0} repos · ${gh.extraStats.totalStars ?? 0} stars`}
              sublabel={(gh.extraStats.languages ?? []).join(", ")}
            />
          )}
        </div>
      </div>

      {auction && (auction.status === "LIVE" || auction.status === "PAUSED") && (user?.role === "OWNER" || user?.role === "ADMIN") && (
        <div className="grid gap-4 rounded-[var(--radius-lg)] border border-[var(--color-near-black)] bg-[var(--bg-surface)] p-5 lg:grid-cols-2">
          <div className="flex flex-col justify-between gap-4">
            <div>
              <div className="text-xs text-[var(--text-muted)]">
                {auction.currentBidder ? "Current highest bid" : "Starting bid"}
              </div>
              <div className="mt-1">
                <Currency amount={auction.currentBid || auction.startingBid} size="xl" />
              </div>
              {auction.currentBidder && (
                <div className="mt-1 text-xs text-[var(--text-secondary)]">
                  Highest bidder:{" "}
                  <strong className="font-medium text-[var(--text-primary)]">
                    {auction.currentBidder.ownerNumber ? `#${auction.currentBidder.ownerNumber} ` : ""}
                    {auction.currentBidder.name}
                  </strong>
                </div>
              )}
            </div>
            <AuctionTimer
              endsAt={auction.endsAt}
              previewEndsAt={auction.previewEndsAt}
              status={auction.status}
              pausedRemainingMs={auction.pausedRemainingMs}
            />
          </div>
          {user?.role === "OWNER" ? (
            <BidPanel auction={auction} wallet={wallet} onBidSuccess={load} />
          ) : (
            <div className="flex flex-col justify-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] p-4">
              <div className="text-xs font-medium text-[var(--text-muted)]">Live auction admin controls</div>
              <div className="flex flex-wrap gap-2">
                {auction.status === "LIVE" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void runAdminPost("/api/admin/auction/pause", { auctionId: auction.id }, "Auction paused")}
                  >
                    Pause
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => void runAdminPost("/api/admin/auction/resume", { auctionId: auction.id }, "Auction resumed")}
                  >
                    Resume
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void runAdminPost("/api/admin/auction/timer", { auctionId: auction.id, addSeconds: 10 }, "Added +10s to timer")}
                >
                  +10s
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void runAdminPost("/api/admin/auction/close", { auctionId: auction.id }, "Auction closed")}
                >
                  Close auction
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
