import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { AuthUser } from "../lib/types";
import { Button } from "../components/ui/Button";

export function LoginPage() {
  const { refreshMe, logout } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await api<{ user: AuthUser }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      if (res.user.role === "PARTICIPANT") {
        await logout();
        setError("Participant portal is disabled. Participants are managed by the Admin.");
        return;
      }
      await refreshMe();
      navigate(res.user.role === "ADMIN" ? "/admin" : "/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] px-4">
      <div className="w-full max-w-sm rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
        <div className="border-b border-[var(--border-hairline)] pb-4">
          <div className="text-lg font-semibold tracking-tight text-[var(--color-black)]">KAIZEN</div>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Competitive Intelligence &amp; Auction Arena
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-[var(--radius-md)] border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-xs text-[var(--status-error)]">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 h-9 w-full rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-sm focus:border-[var(--color-near-black)] focus:outline-none"
            />
          </div>

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? "Signing in..." : "Sign in"}
          </Button>
        </form>

        {import.meta.env.DEV && (
          <div className="mt-4 border-t border-[var(--border-hairline)] pt-4">
            <div className="text-[11px] font-medium text-[var(--text-muted)]">
              Dev seeded accounts (click to fill)
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {[
                { label: "Admin", email: "aaravpathak9984@gmail.com", pass: "Aaravpathak321/" },
                { label: "Owner #1", email: "owner1@kaizen.local", pass: "OwnerPass123!" },
                { label: "Owner #2", email: "owner2@kaizen.local", pass: "OwnerPass123!" },
                { label: "Owner #3", email: "owner3@kaizen.local", pass: "OwnerPass123!" },
              ].map((acc) => (
                <Button
                  key={acc.label}
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword(acc.pass);
                  }}
                >
                  {acc.label}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
