import { useEffect, useState } from "react";
import type { AuctionStatus } from "../lib/types";

interface AuctionTimerProps {
  endsAt: string | null;
  previewEndsAt?: string | null;
  status: AuctionStatus;
  pausedRemainingMs: number | null;
}

export function AuctionTimer({ endsAt, previewEndsAt, status, pausedRemainingMs }: AuctionTimerProps) {
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [inPreview, setInPreview] = useState<boolean>(false);

  useEffect(() => {
    if (status === "PAUSED") {
      setRemainingMs(pausedRemainingMs ?? 0);
      setInPreview(false);
      return;
    }
    if (status !== "LIVE") {
      setRemainingMs(0);
      setInPreview(false);
      return;
    }

    const update = () => {
      const now = Date.now();
      const previewMs = previewEndsAt ? new Date(previewEndsAt).getTime() - now : 0;
      if (previewMs > 0 && !endsAt) {
        setInPreview(true);
        setRemainingMs(previewMs);
        return;
      }
      setInPreview(false);
      setRemainingMs(endsAt ? Math.max(0, new Date(endsAt).getTime() - now) : 0);
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [endsAt, previewEndsAt, status, pausedRemainingMs]);

  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const formatted =
    status === "LIVE" && !inPreview && !endsAt
      ? "OPEN"
      : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  const urgent = status === "LIVE" && !inPreview && totalSec <= 10 && totalSec > 0;

  return (
    <div className="flex flex-col items-center">
      <span className="text-xs font-medium text-[var(--text-muted)]">
        {status === "PAUSED"
          ? "Paused remaining"
          : inPreview
          ? "Preview remaining"
          : status === "LIVE" && !endsAt
          ? "Bidding open (10s starts on 1st bid)"
          : "Time remaining"}
      </span>
      <span
        className={`mt-1 font-mono text-4xl font-semibold tracking-tight tabular-nums ${
          urgent ? "text-[var(--status-error)]" : "text-[var(--color-black)]"
        }`}
      >
        {formatted}
      </span>
    </div>
  );
}
