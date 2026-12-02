import { useEffect, useState, useCallback, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import type { AuctionItem, EventPhase, OwnerInviteItem, OwnerSummary, ParticipantItem, PlayerCategory } from "../lib/types";
import { CATEGORY_BASE_PRICE_KP, CATEGORY_LABELS, formatYearLabel } from "../lib/auctionRules";
import { CODING_PLATFORMS } from "../lib/platforms";
import { Tabs } from "../components/ui/Tabs";
import { StatCard } from "../components/ui/StatCard";
import { Currency } from "../components/ui/Currency";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { DataTable } from "../components/ui/DataTable";
import { SearchBar } from "../components/ui/SearchBar";
import { FilterPanel } from "../components/ui/FilterPanel";
import { Dropdown } from "../components/ui/Dropdown";
import { ConfirmationDialog } from "../components/ui/ConfirmationDialog";
import { LoadingState } from "../components/ui/LoadingState";
import { ErrorState } from "../components/ui/ErrorState";
import { useToast } from "../components/ui/Toast";

interface AdminOverview {
  totalParticipants: number;
  soldParticipants: number;
  availableParticipants: number;
  totalOwners: number;
  activeAuctions: number;
  totalAllocatedKP: number;
  totalReservedKP: number;
  totalSpentKP: number;
  eventSettings: {
    eventName: string;
    eventStatus: EventPhase;
    auctionEnabled: boolean;
    initialOwnerKP: number;
    defaultStartingBid: number;
    minimumIncrement: number;
    auctionDurationSeconds: number;
    antiSnipingSettings: { enabled: boolean; windowSeconds: number; extensionSeconds: number };
  };
}

interface AuditItem {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  actor_name: string | null;
  timestamp: string;
}

export function AdminPage() {
  const { pushToast } = useToast();
  const [tab, setTab] = useState("overview");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [auctions, setAuctions] = useState<AuctionItem[]>([]);
  const [owners, setOwners] = useState<OwnerSummary[]>([]);
  const [ownerInvites, setOwnerInvites] = useState<OwnerInviteItem[]>([]);
  const [participants, setParticipants] = useState<ParticipantItem[]>([]);
  const [audits, setAudits] = useState<AuditItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [historyResetOpen, setHistoryResetOpen] = useState(false);

  const [participantSearch, setParticipantSearch] = useState("");
  const [participantStatus, setParticipantStatus] = useState("");
  const [participantCategory, setParticipantCategory] = useState("");
  const [participantYear, setParticipantYear] = useState("");
  const [timerInput, setTimerInput] = useState("15");
  const [durationSetting, setDurationSetting] = useState("10");

  const [ownerToRemove, setOwnerToRemove] = useState<OwnerSummary | null>(null);
  const [editingPlayer, setEditingPlayer] = useState<{
    id: string;
    participantId: string;
    auctionStatus: string;
    displayName: string;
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

  const [newOwner, setNewOwner] = useState({ name: "", email: "", password: "", ownerNumber: "1", initialBalance: "20000" });
  const [inviteForm, setInviteForm] = useState({
    emailsText: "",
    ownerName: "",
    ownerNumber: "",
    initialBalance: "20000",
  });
  const [newPlayer, setNewPlayer] = useState<{
    name: string;
    email: string;
    codeforcesHandle: string;
    leetcodeHandle: string;
    codechefHandle: string;
    hackerrankHandle: string;
    gfgHandle: string;
    githubUsername: string;
    category: PlayerCategory;
    year: string;
  }>({
    name: "",
    email: "",
    codeforcesHandle: "",
    leetcodeHandle: "",
    codechefHandle: "",
    hackerrankHandle: "",
    gfgHandle: "",
    githubUsername: "",
    category: "RISING_STAR",
    year: "1",
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [ov, au, ow, inv, pa, al] = await Promise.all([
        api<AdminOverview>("/api/admin/overview"),
        api<{ auctions: AuctionItem[] }>("/api/auctions"),
        api<{ items: OwnerSummary[] }>("/api/owners"),
        api<{ items: OwnerInviteItem[] }>("/api/admin/owner-invites"),
        api<{ items: ParticipantItem[] }>("/api/participants?limit=100"),
        api<{ items: AuditItem[] }>("/api/admin/audit-logs?limit=50"),
      ]);
      setOverview(ov);
      setDurationSetting(String(ov.eventSettings.auctionDurationSeconds));
      setAuctions(au.auctions);
      setOwners(ow.items);
      const nextNum = ow.items.reduce((max, o) => Math.max(max, o.ownerNumber ?? 0), 0) + 1;
      setNewOwner((prev) => ({ ...prev, ownerNumber: String(nextNum) }));
      setOwnerInvites(inv.items);
      setParticipants(pa.items);
      setAudits(al.items);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Unable to load the Admin Console.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const actionCall = async (path: string, body?: Record<string, unknown>, msg = "Done") => {
    try {
      await api(path, { method: "POST", body: body ? JSON.stringify(body) : undefined });
      pushToast(msg, "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Action failed", "error");
    }
  };

  const handleCreateOwner = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/admin/owners", {
        method: "POST",
        body: JSON.stringify({
          name: newOwner.name,
          email: newOwner.email,
          password: newOwner.password,
          ownerNumber: Number(newOwner.ownerNumber),
          initialBalance: Number(newOwner.initialBalance),
        }),
      });
      setNewOwner((prev) => ({
        name: "",
        email: "",
        password: "",
        ownerNumber: String((Number(prev.ownerNumber) || 0) + 1),
        initialBalance: "20000",
      }));
      pushToast("Owner created", "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to create owner", "error");
    }
  };

  const handleRemoveOwner = async (owner: OwnerSummary) => {
    try {
      await api(`/api/admin/owners/${owner.id}`, { method: "DELETE" });
      pushToast(`Removed owner #${owner.ownerNumber} (${owner.name})`, "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to remove owner", "error");
    }
  };

  const handleAddOwnerInvites = async (e: FormEvent) => {
    e.preventDefault();
    const emails = inviteForm.emailsText
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (emails.length === 0) {
      pushToast("Enter at least one owner email", "error");
      return;
    }

    try {
      await api("/api/admin/owner-invites", {
        method: "POST",
        body: JSON.stringify({
          emails,
          ownerName: emails.length === 1 ? inviteForm.ownerName : "",
          ownerNumber: emails.length === 1 && inviteForm.ownerNumber ? Number(inviteForm.ownerNumber) : null,
          initialBalance: inviteForm.initialBalance ? Number(inviteForm.initialBalance) : null,
        }),
      });
      setInviteForm({ emailsText: "", ownerName: "", ownerNumber: "", initialBalance: "20000" });
      pushToast(`Registered ${emails.length} owner email(s) for signup`, "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to register owner emails", "error");
    }
  };

  const handleDeleteInvite = async (inviteId: string) => {
    try {
      await api(`/api/admin/owner-invites/${inviteId}`, { method: "DELETE" });
      pushToast("Owner email removed", "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to remove owner email", "error");
    }
  };

  const handleCreatePlayer = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/admin/participants", {
        method: "POST",
        body: JSON.stringify({
          ...newPlayer,
          year: Number(newPlayer.year),
        }),
      });
      setNewPlayer({
        name: "",
        email: "",
        codeforcesHandle: "",
        leetcodeHandle: "",
        codechefHandle: "",
        hackerrankHandle: "",
        gfgHandle: "",
        githubUsername: "",
        category: "RISING_STAR",
        year: "1",
      });
      pushToast("Participant created", "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to create participant", "error");
    }
  };

  const handleUpdatePlayer = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingPlayer) return;
    try {
      await api(`/api/admin/participants/${editingPlayer.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          displayName: editingPlayer.displayName,
          category: editingPlayer.category,
          basePrice: Number(editingPlayer.basePrice),
          year: editingPlayer.year ? Number(editingPlayer.year) : null,
          profileVerified: editingPlayer.profileVerified,
          codeforcesHandle: editingPlayer.codeforcesHandle,
          leetcodeHandle: editingPlayer.leetcodeHandle,
          codechefHandle: editingPlayer.codechefHandle,
          hackerrankHandle: editingPlayer.hackerrankHandle,
          gfgHandle: editingPlayer.gfgHandle,
          githubUsername: editingPlayer.githubUsername,
        }),
      });
      pushToast(`Updated ${editingPlayer.participantId}`, "success");
      setEditingPlayer(null);
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to update participant", "error");
    }
  };

  const handleDeletePlayer = async (id: string, participantCode: string) => {
    try {
      await api(`/api/admin/participants/${id}`, { method: "DELETE" });
      pushToast(`Removed participant ${participantCode}`, "success");
      setEditingPlayer(null);
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to remove participant", "error");
    }
  };

  if (loading) return <LoadingState label="Loading admin console" />;
  if (loadError || !overview) {
    return (
      <ErrorState
        message={loadError || "Admin Console data is unavailable."}
        onRetry={() => void loadAll()}
      />
    );
  }

  const queuedAuctionByParticipantId = new Map<string, AuctionItem>();
  for (const a of auctions) {
    if (a.status === "SCHEDULED" || a.status === "CREATED") {
      queuedAuctionByParticipantId.set(a.participant.id, a);
    }
  }

  const deleteAuction = async (auctionId: string, successMsg: string) => {
    try {
      await api(`/api/admin/auction/${auctionId}`, { method: "DELETE" });
      pushToast(successMsg, "success");
      await loadAll();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to update auction queue", "error");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight">Admin Console</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Event phase: <strong className="text-[var(--text-primary)]">{overview.eventSettings.eventStatus}</strong>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => actionCall("/api/admin/auction/start", {}, "Auction started")}>
            Start next
          </Button>
          <Button variant="secondary" size="sm" onClick={() => actionCall("/api/admin/auction/pause", {}, "Auction paused")}>
            Pause
          </Button>
          <Button variant="secondary" size="sm" onClick={() => actionCall("/api/admin/auction/resume", {}, "Auction resumed")}>
            Resume
          </Button>
          <Button variant="secondary" size="sm" onClick={() => actionCall("/api/admin/auction/next", {}, "Advanced to next queued player")}>
            Next in queue
          </Button>
          <Button variant="secondary" size="sm" onClick={() => actionCall("/api/admin/auction/close", {}, "Auction closed")}>
            Close active
          </Button>
          <div className="flex items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1">
            <Button size="sm" variant="secondary" onClick={() => actionCall("/api/admin/auction/timer", { addSeconds: 10 }, "Added +10s to timer")}>
              +10s
            </Button>
            <Button size="sm" variant="secondary" onClick={() => actionCall("/api/admin/auction/timer", { addSeconds: 30 }, "Added +30s to timer")}>
              +30s
            </Button>
            <input
              type="number"
              min={3}
              max={600}
              aria-label="Set active timer seconds"
              value={timerInput}
              onChange={(e) => setTimerInput(e.target.value)}
              className="h-8 w-14 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] px-2 font-mono text-xs"
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const sec = Number(timerInput);
                if (!Number.isFinite(sec) || sec < 3) {
                  pushToast("Enter at least 3 seconds", "error");
                  return;
                }
                void actionCall("/api/admin/auction/timer", { setSeconds: Math.round(sec) }, `Timer set to ${Math.round(sec)}s`);
              }}
            >
              Set timer
            </Button>
          </div>
        </div>
      </div>

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "auctions", label: "Auctions" },
          { id: "participants", label: "Participants" },
          { id: "owners", label: "Owners" },
          { id: "settings", label: "Event & Settings" },
          { id: "audit", label: "Audit Logs" },
        ]}
      />

      {tab === "overview" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Participants" value={overview.totalParticipants} sublabel={`${overview.soldParticipants} sold · ${overview.availableParticipants} available`} />
          <StatCard label="Active owners" value={overview.totalOwners} sublabel={`${overview.activeAuctions} active auctions`} />
          <StatCard label="Total KP allocated" value={<Currency amount={overview.totalAllocatedKP} size="lg" />} />
          <StatCard label="KP reserved / spent" value={<Currency amount={overview.totalSpentKP} size="lg" />} sublabel={`Reserved: ${overview.totalReservedKP.toLocaleString()} KP`} />
        </div>
      )}

      {tab === "auctions" && (() => {
        const queuedList = auctions.filter((a) => a.status === "SCHEDULED" || a.status === "CREATED");
        return (
          <DataTable
            rows={auctions}
            rowKey={(a) => a.id}
            columns={[
              { key: "order", header: "#", render: (a) => <span className="font-mono text-xs">{a.queueOrder}</span> },
              { key: "player", header: "Participant", render: (a) => `${a.participant.participantId} · ${a.participant.displayName}` },
              { key: "status", header: "Status", render: (a) => <Badge tone={a.status === "LIVE" ? "solid" : "default"}>{a.status}</Badge> },
              { key: "bid", header: "Current / Final", align: "right", render: (a) => <Currency amount={a.finalPrice ?? (a.currentBid || a.startingBid)} size="sm" /> },
              {
                key: "actions",
                header: "Controls",
                align: "right",
                render: (a) => {
                  const isQueued = a.status === "SCHEDULED" || a.status === "CREATED";
                  const qIdx = isQueued ? queuedList.findIndex((q) => q.id === a.id) : -1;
                  return (
                    <div className="flex justify-end gap-2">
                      {isQueued && (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={qIdx <= 0}
                            onClick={() => actionCall("/api/admin/auction/reorder", { auctionId: a.id, direction: "UP" }, "Moved up in queue")}
                          >
                            ↑
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={qIdx === -1 || qIdx >= queuedList.length - 1}
                            onClick={() => actionCall("/api/admin/auction/reorder", { auctionId: a.id, direction: "DOWN" }, "Moved down in queue")}
                          >
                            ↓
                          </Button>
                          <Button size="sm" onClick={() => actionCall("/api/admin/auction/start", { auctionId: a.id }, "Auction started")}>
                            Start
                          </Button>
                        </>
                      )}
                      {(a.status === "LIVE" || a.status === "PAUSED") && (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => actionCall("/api/admin/auction/close", { auctionId: a.id }, "Auction settled")}>
                            Close
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => actionCall("/api/admin/auction/cancel", { auctionId: a.id }, "Auction cancelled")}>
                            Cancel
                          </Button>
                        </>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void deleteAuction(
                            a.id,
                            isQueued
                              ? "Removed from auction queue"
                              : "Auction deleted — player is AVAILABLE for re-auction"
                          )
                        }
                      >
                        {isQueued ? "Unqueue" : "Delete / Re-auction"}
                      </Button>
                    </div>
                  );
                },
              },
            ]}
          />
        );
      })()}

      {tab === "participants" && (
        <div className="space-y-6">
          <form onSubmit={handleCreatePlayer} className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="text-xs font-medium text-[var(--text-primary)]">Add participant manually</div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <input required placeholder="Full name" value={newPlayer.name} onChange={(e) => setNewPlayer({ ...newPlayer, name: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="email" placeholder="Email" value={newPlayer.email} onChange={(e) => setNewPlayer({ ...newPlayer, email: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <select
                aria-label="Player category"
                value={newPlayer.category}
                onChange={(e) => setNewPlayer({ ...newPlayer, category: e.target.value as PlayerCategory })}
                className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-sm"
              >
                <option value="MARQUEE">Marquee (4,000 KP)</option>
                <option value="ELITE">Elite (3,000 KP)</option>
                <option value="CHALLENGER">Challenger (2,000 KP)</option>
                <option value="RISING_STAR">Rising Star (1,000 KP)</option>
              </select>
              <select
                aria-label="Academic year"
                value={newPlayer.year}
                onChange={(e) => setNewPlayer({ ...newPlayer, year: e.target.value })}
                className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-sm"
              >
                <option value="1">1st Year</option>
                <option value="2">2nd Year</option>
                <option value="3">3rd Year</option>
                <option value="4">4th Year</option>
              </select>
              {CODING_PLATFORMS.map((p) => (
                <input
                  key={p.key}
                  placeholder={p.shortLabel + " link or handle"}
                  value={newPlayer[p.key]}
                  onChange={(e) => setNewPlayer({ ...newPlayer, [p.key]: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 font-mono text-xs"
                />
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => actionCall("/api/admin/participants/sync-all", {}, "All participant CP profiles synced")}
              >
                Sync all CP profiles
              </Button>
              <Button type="submit" size="sm">Add participant</Button>
            </div>
          </form>

          {editingPlayer && (
            <form onSubmit={handleUpdatePlayer} className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  Edit participant · <span className="font-mono">{editingPlayer.participantId}</span>
                </div>
                <Button type="button" size="sm" variant="secondary" onClick={() => setEditingPlayer(null)}>
                  Cancel
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  required
                  placeholder="Full name"
                  value={editingPlayer.displayName}
                  onChange={(e) => setEditingPlayer({ ...editingPlayer, displayName: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
                />
                <select
                  aria-label="Edit player category"
                  value={editingPlayer.category}
                  onChange={(e) => {
                    const cat = e.target.value as PlayerCategory;
                    setEditingPlayer({
                      ...editingPlayer,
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
                  value={editingPlayer.basePrice}
                  onChange={(e) => setEditingPlayer({ ...editingPlayer, basePrice: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
                />
                <select
                  aria-label="Edit academic year"
                  value={editingPlayer.year}
                  onChange={(e) => setEditingPlayer({ ...editingPlayer, year: e.target.value })}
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
                    value={editingPlayer[p.key]}
                    onChange={(e) => setEditingPlayer({ ...editingPlayer, [p.key]: e.target.value })}
                    className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 font-mono text-xs"
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={editingPlayer.profileVerified}
                    onChange={(e) => setEditingPlayer({ ...editingPlayer, profileVerified: e.target.checked })}
                  />
                  Profile verified
                </label>
                <div className="flex gap-2">
                  {editingPlayer.auctionStatus !== "LIVE" && editingPlayer.auctionStatus !== "SOLD" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      onClick={() => void handleDeletePlayer(editingPlayer.id, editingPlayer.participantId)}
                    >
                      Remove participant
                    </Button>
                  )}
                  <Button type="submit" size="sm">Save changes</Button>
                </div>
              </div>
            </form>
          )}

          <FilterPanel>
            <SearchBar
              value={participantSearch}
              onChange={setParticipantSearch}
              placeholder="Search name, ID, or handle"
              className="w-full sm:w-64"
            />
            <Dropdown
              label="Status"
              value={participantStatus}
              onChange={setParticipantStatus}
              options={[
                { value: "", label: "All statuses" },
                { value: "AVAILABLE", label: "Available" },
                { value: "QUEUED", label: "Queued" },
                { value: "LIVE", label: "Live" },
                { value: "SOLD", label: "Sold" },
                { value: "UNSOLD", label: "Unsold" },
              ]}
            />
            <Dropdown
              label="Category"
              value={participantCategory}
              onChange={setParticipantCategory}
              options={[
                { value: "", label: "All categories" },
                { value: "MARQUEE", label: "Marquee" },
                { value: "ELITE", label: "Elite" },
                { value: "CHALLENGER", label: "Challenger" },
                { value: "RISING_STAR", label: "Rising Star" },
              ]}
            />
            <Dropdown
              label="Year"
              value={participantYear}
              onChange={setParticipantYear}
              options={[
                { value: "", label: "All years" },
                { value: "1", label: "1st Year" },
                { value: "2", label: "2nd Year" },
              ]}
            />
          </FilterPanel>

          <DataTable
            rows={participants.filter((p) => {
              const isQueued = queuedAuctionByParticipantId.has(p.id);
              if (participantStatus === "QUEUED" && !isQueued) return false;
              if (participantStatus === "AVAILABLE" && (p.auctionStatus !== "AVAILABLE" || isQueued)) return false;
              if (
                participantStatus &&
                participantStatus !== "QUEUED" &&
                participantStatus !== "AVAILABLE" &&
                p.auctionStatus !== participantStatus
              ) {
                return false;
              }
              if (participantCategory && p.category !== participantCategory) return false;
              if (participantYear && String(p.year ?? "") !== participantYear) return false;
              if (participantSearch.trim()) {
                const q = participantSearch.trim().toLowerCase();
                const hay = [
                  p.displayName,
                  p.participantId,
                  p.codeforcesHandle,
                  p.leetcodeHandle,
                  p.codechefHandle,
                  p.hackerrankHandle ?? "",
                  p.gfgHandle ?? "",
                  p.githubUsername,
                ]
                  .join(" ")
                  .toLowerCase();
                if (!hay.includes(q)) return false;
              }
              return true;
            })}
            rowKey={(p) => p.id}
            columns={[
              { key: "id", header: "ID", render: (p) => <span className="font-mono text-xs">{p.participantId}</span> },
              { key: "name", header: "Name", render: (p) => p.displayName },
              {
                key: "tier",
                header: "Category / Year",
                render: (p) => (
                  <div className="flex flex-wrap gap-1">
                    {p.category && <Badge tone="solid">{CATEGORY_LABELS[p.category]}</Badge>}
                    {p.year && <Badge>{formatYearLabel(p.year)}</Badge>}
                    {typeof p.basePrice === "number" && <Badge>{p.basePrice.toLocaleString()} KP</Badge>}
                  </div>
                ),
              },
              { key: "verified", header: "Verified", render: (p) => <Badge>{p.profileVerified ? "Verified" : "Pending"}</Badge> },
              {
                key: "status",
                header: "Status",
                render: (p) => {
                  const isQueued = queuedAuctionByParticipantId.has(p.id);
                  return <Badge tone={isQueued ? "solid" : "default"}>{isQueued ? "QUEUED" : p.auctionStatus}</Badge>;
                },
              },
              {
                key: "actions",
                header: "Actions",
                align: "right",
                render: (p) => {
                  const queuedAuction = queuedAuctionByParticipantId.get(p.id);
                  return (
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setEditingPlayer({
                            id: p.id,
                            participantId: p.participantId,
                            auctionStatus: p.auctionStatus,
                            displayName: p.displayName,
                            category: p.category ?? "RISING_STAR",
                            basePrice: String(p.basePrice ?? CATEGORY_BASE_PRICE_KP[p.category ?? "RISING_STAR"]),
                            year: p.year ? String(p.year) : "",
                            profileVerified: p.profileVerified,
                            codeforcesHandle: p.codeforcesHandle,
                            leetcodeHandle: p.leetcodeHandle,
                            codechefHandle: p.codechefHandle,
                            hackerrankHandle: p.hackerrankHandle ?? "",
                            gfgHandle: p.gfgHandle ?? "",
                            githubUsername: p.githubUsername,
                          })
                        }
                      >
                        Edit
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => actionCall(`/api/admin/participants/${p.id}/verify`, { verified: !p.profileVerified }, "Verification updated")}>
                        {p.profileVerified ? "Unverify" : "Verify"}
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => actionCall(`/api/participants/${p.id}/sync`, {}, "Platform stats synced")}>
                        Sync
                      </Button>
                      {p.auctionStatus === "AVAILABLE" && (
                        queuedAuction ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void deleteAuction(queuedAuction.id, "Removed from auction queue")}
                          >
                            Unqueue
                          </Button>
                        ) : (
                          <Button size="sm" onClick={() => actionCall("/api/admin/auction/create", { participantId: p.id }, "Added to auction queue")}>
                            Queue
                          </Button>
                        )
                      )}
                    {(p.auctionStatus === "SOLD" || p.auctionStatus === "UNSOLD") && (
                      <Button
                        size="sm"
                        onClick={() =>
                          actionCall(
                            `/api/admin/participants/${p.id}/reauction`,
                            {},
                            p.auctionStatus === "SOLD"
                              ? "Player re-queued & owner wallet refunded"
                              : "Unsold player re-queued for rebid"
                          )
                        }
                      >
                        Rebid
                      </Button>
                    )}
                    </div>
                  );
                },
              },
            ]}
          />
        </div>
      )}

      {tab === "owners" && (
        <div className="space-y-6">
          <form onSubmit={handleAddOwnerInvites} className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div>
              <div className="text-xs font-medium text-[var(--text-primary)]">
                Register Owner Emails (for Owner Sign Up)
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Add one email or multiple comma/newline-separated emails so owners can sign up with their own password on the Sign Up page.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <textarea
                required
                rows={2}
                placeholder="owner1@example.com, owner2@example.com"
                value={inviteForm.emailsText}
                onChange={(e) => setInviteForm({ ...inviteForm, emailsText: e.target.value })}
                className="sm:col-span-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] p-2.5 font-mono text-xs"
              />
              <input
                placeholder="Team name (optional, single email)"
                value={inviteForm.ownerName}
                onChange={(e) => setInviteForm({ ...inviteForm, ownerName: e.target.value })}
                className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1}
                  placeholder="Slot #"
                  value={inviteForm.ownerNumber}
                  onChange={(e) => setInviteForm({ ...inviteForm, ownerNumber: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
                />
                <input
                  type="number"
                  min={0}
                  placeholder="Initial KP"
                  value={inviteForm.initialBalance}
                  onChange={(e) => setInviteForm({ ...inviteForm, initialBalance: e.target.value })}
                  className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm">Register owner email(s)</Button>
            </div>
          </form>

          {ownerInvites.length > 0 && (
            <DataTable
              rows={ownerInvites}
              rowKey={(i) => i.id}
              columns={[
                { key: "email", header: "Registered Owner Email", render: (i) => <span className="font-mono text-xs">{i.email}</span> },
                { key: "name", header: "Team / Owner Name", render: (i) => i.claimedUserName || i.ownerName || "—" },
                { key: "slot", header: "Slot #", render: (i) => (i.ownerNumber ? `#${i.ownerNumber}` : "Auto") },
                { key: "kp", header: "Initial KP", align: "right", render: (i) => <Currency amount={i.initialBalance ?? overview.eventSettings.initialOwnerKP} size="sm" /> },
                { key: "status", header: "Signup Status", render: (i) => <Badge tone={i.claimedUserId ? "solid" : "default"}>{i.claimedUserId ? "Signed up" : "Pending signup"}</Badge> },
                {
                  key: "actions",
                  header: "Action",
                  align: "right",
                  render: (i) =>
                    i.claimedUserId ? null : (
                      <Button size="sm" variant="danger" onClick={() => handleDeleteInvite(i.id)}>
                        Remove
                      </Button>
                    ),
                },
              ]}
            />
          )}

          <form onSubmit={handleCreateOwner} className="space-y-3 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="text-xs font-medium text-[var(--text-primary)]">Or create owner account directly</div>
            <div className="grid gap-3 sm:grid-cols-6">
              <input required placeholder="Owner name" value={newOwner.name} onChange={(e) => setNewOwner({ ...newOwner, name: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="email" placeholder="Email" value={newOwner.email} onChange={(e) => setNewOwner({ ...newOwner, email: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="password" placeholder="Password" value={newOwner.password} onChange={(e) => setNewOwner({ ...newOwner, password: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="number" min={1} placeholder="#" value={newOwner.ownerNumber} onChange={(e) => setNewOwner({ ...newOwner, ownerNumber: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <input required type="number" min={0} placeholder="Initial KP" value={newOwner.initialBalance} onChange={(e) => setNewOwner({ ...newOwner, initialBalance: e.target.value })} className="h-9 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm" />
              <Button type="submit" size="sm">Create owner</Button>
            </div>
          </form>

          <DataTable
            rows={owners}
            rowKey={(o) => o.id}
            columns={[
              { key: "num", header: "#", render: (o) => <span className="font-mono text-xs">#{o.ownerNumber}</span> },
              { key: "name", header: "Name", render: (o) => o.name },
              { key: "avail", header: "Available", align: "right", render: (o) => <Currency amount={o.availableBalance} size="sm" /> },
              { key: "res", header: "Reserved", align: "right", render: (o) => <Currency amount={o.reservedBalance} size="sm" /> },
              { key: "spent", header: "Spent", align: "right", render: (o) => <Currency amount={o.totalSpent} size="sm" /> },
              { key: "acq", header: "Players", align: "right", render: (o) => o.acquiredCount },
              {
                key: "actions",
                header: "Action",
                align: "right",
                render: (o) => (
                  <Button size="sm" variant="danger" onClick={() => setOwnerToRemove(o)}>
                    Remove
                  </Button>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === "settings" && (
        <div className="space-y-6 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div>
            <h2 className="text-sm font-medium">Event phase</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {(["REGISTRATION", "PROFILE_VERIFICATION", "AUCTION_PREPARATION", "LIVE_AUCTION", "COMPLETED"] as EventPhase[]).map((phase) => (
                <Button
                  key={phase}
                  size="sm"
                  variant={overview.eventSettings.eventStatus === phase ? "primary" : "secondary"}
                  onClick={() => actionCall("/api/admin/event-settings", { eventStatus: phase }, `Phase set to ${phase}`)}
                >
                  {phase}
                </Button>
              ))}
            </div>
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-5">
            <h2 className="text-sm font-medium">Auction countdown timer</h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Default post-bid countdown duration (seconds) for queued auctions.
            </p>
            <div className="mt-3 flex items-center gap-2">
              <input
                type="number"
                min={5}
                max={300}
                aria-label="Default auction countdown seconds"
                value={durationSetting}
                onChange={(e) => setDurationSetting(e.target.value)}
                className="h-9 w-24 rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 font-mono text-sm"
              />
              <Button
                size="sm"
                onClick={() => {
                  const sec = Number(durationSetting);
                  if (!Number.isFinite(sec) || sec < 5) {
                    pushToast("Enter at least 5 seconds", "error");
                    return;
                  }
                  void actionCall(
                    "/api/admin/event-settings",
                    { auctionDurationSeconds: Math.round(sec) },
                    `Default auction timer set to ${Math.round(sec)}s`
                  );
                }}
              >
                Save timer
              </Button>
            </div>
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-5">
            <h2 className="text-sm font-medium text-[var(--status-error)]">Danger zone</h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Clean auction history clears live/completed activity, bids, auction queue, and wallet transactions, resets all owner wallets to 20,000 KP, and marks all players AVAILABLE without deleting any owner or participant.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="danger" size="sm" onClick={() => setHistoryResetOpen(true)}>
                Clean auction history &amp; reset wallets (20,000 KP)
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setResetOpen(true)}>
                Reset event data (dev/test)
              </Button>
            </div>
          </div>
        </div>
      )}

      {tab === "audit" && (
        <DataTable
          rows={audits}
          rowKey={(a) => a.id}
          columns={[
            { key: "time", header: "Time", render: (a) => <span className="font-mono text-xs text-[var(--text-muted)]">{new Date(a.timestamp).toLocaleString()}</span> },
            { key: "action", header: "Action", render: (a) => <Badge>{a.action}</Badge> },
            { key: "actor", header: "Actor", render: (a) => a.actor_name ?? "System" },
            { key: "entity", header: "Entity", render: (a) => <span className="font-mono text-xs">{a.entity_type} · {a.entity_id.slice(0, 8)}</span> },
          ]}
        />
      )}

      <ConfirmationDialog
        open={historyResetOpen}
        title="Clean auction history & reset wallets"
        message="This will clear all live/completed activity, bids, auction queue, and wallet transactions, reset every owner's wallet to 20,000 KP, and set all players to AVAILABLE. All owners, participants, categories, and stats will remain intact. Proceed?"
        confirmLabel="Clean auction history"
        danger
        onCancel={() => setHistoryResetOpen(false)}
        onConfirm={async () => {
          setHistoryResetOpen(false);
          await actionCall(
            "/api/admin/auction/reset-history",
            { confirmText: "RESET AUCTION HISTORY" },
            "Auction history cleared & all wallets reset to 20,000 KP"
          );
        }}
      />

      <ConfirmationDialog
        open={resetOpen}
        title="Confirm event reset"
        message="This will erase all auctions, bids, and transaction history and restore initial KP balances. Proceed?"
        confirmLabel="Reset event"
        danger
        onCancel={() => setResetOpen(false)}
        onConfirm={async () => {
          setResetOpen(false);
          await actionCall("/api/admin/reset", { confirmText: "RESET KAIZEN EVENT" }, "Event reset complete");
        }}
      />

      <ConfirmationDialog
        open={Boolean(ownerToRemove)}
        title="Remove owner"
        message={
          ownerToRemove
            ? `Remove Owner #${ownerToRemove.ownerNumber} (${ownerToRemove.name})? Any players acquired by this owner will become AVAILABLE again.`
            : ""
        }
        confirmLabel="Remove owner"
        danger
        onCancel={() => setOwnerToRemove(null)}
        onConfirm={async () => {
          const target = ownerToRemove;
          setOwnerToRemove(null);
          if (target) {
            await handleRemoveOwner(target);
          }
        }}
      />
    </div>
  );
}
