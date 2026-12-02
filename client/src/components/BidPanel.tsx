import { useEffect, useState } from "react";
import type { AuctionItem, OwnerWalletData } from "../lib/types";
import { getRequiredBidIncrement } from "../lib/auctionRules";
import { api, ApiError } from "../lib/api";
import { Button } from "./ui/Button";
import { Currency } from "./ui/Currency";
import { useToast } from "./ui/Toast";

interface BidPanelProps {
  auction: AuctionItem;
  wallet: OwnerWalletData | null;
  onBidSuccess?: () => void;
}

export function BidPanel({ auction, wallet, onBidSuccess }: BidPanelProps) {
  const { pushToast } = useToast();
  const requiredIncrement = getRequiredBidIncrement(auction.currentBid, auction.minimumIncrement);
  const minNext =
    auction.currentBidder === null
      ? auction.startingBid
      : auction.currentBid + requiredIncrement;

  const [submitting, setSubmitting] = useState(false);
  const [inPreview, setInPreview] = useState<boolean>(() =>
    auction.status === "LIVE" &&
    !auction.endsAt &&
    Boolean(auction.previewEndsAt && new Date(auction.previewEndsAt).getTime() > Date.now())
  );

  useEffect(() => {
    if (auction.status !== "LIVE" || auction.endsAt || !auction.previewEndsAt) {
      setInPreview(false);
      return;
    }
    const remainingMs = new Date(auction.previewEndsAt).getTime() - Date.now();
    if (remainingMs <= 0) {
      setInPreview(false);
      return;
    }
    setInPreview(true);
    const timer = setTimeout(() => setInPreview(false), remainingMs + 50);
    return () => clearTimeout(timer);
  }, [auction.status, auction.endsAt, auction.previewEndsAt]);

  const isLive = auction.status === "LIVE" && !inPreview;
  const available = wallet?.availableBalance ?? 0;

  const submitBid = async (bidValue: number) => {
    if (!isLive) return;
    if (bidValue < minNext) {
      pushToast(`Minimum valid bid is ${minNext} KP`, "error");
      return;
    }
    if (wallet && bidValue > available && auction.currentBidder?.id !== wallet.ownerId) {
      pushToast("Insufficient available KP balance", "error");
      return;
    }

    setSubmitting(true);
    try {
      const idempotencyKey =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;

      await api(`/api/auctions/${auction.id}/bid`, {
        method: "POST",
        body: JSON.stringify({ amount: bidValue, idempotencyKey }),
      });
      pushToast(`Bid placed: ${bidValue} KP`, "success");
      onBidSuccess?.();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to place bid", "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
        <span>Minimum next bid</span>
        <Currency amount={minNext} size="sm" />
      </div>

      {wallet && (
        <div className="mt-2 flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>Your available KP</span>
          <Currency amount={available} size="sm" />
        </div>
      )}

      <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span>Increment rule</span>
        <span>+250 KP (&lt;5,000) · +500 KP (5,000+)</span>
      </div>

      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submitBid(minNext);
        }}
      >
        <input
          type="number"
          value={minNext}
          readOnly
          disabled={!isLive || submitting}
          aria-label="Bid amount in KP"
          className="h-10 flex-1 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface-secondary)] px-3 font-mono text-sm tabular-nums focus:border-[var(--color-near-black)] focus:outline-none"
        />
        <Button type="submit" size="lg" disabled={!isLive || submitting}>
          {submitting ? "Bidding..." : `Bid ${minNext.toLocaleString()} KP`}
        </Button>
      </form>
    </div>
  );
}
