"use client";

import { FormEvent, ReactNode, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, getCurrentUser, getJobMarketUnlockToken, setJobMarketUnlockToken } from "../lib/api-client";

/**
 * Second gate on top of the ordinary jobMarketAnalyticsAccess module flag
 * (Part: Job Market Analytics access lockdown, 2026-12-02, explicit user
 * request — "beshak access di hui ho lkn uski access still password dalne
 * k baad mily dosray insan ko"). ADMIN bypasses entirely, same as the
 * backend's JobMarketUnlockGuard — this is specifically for restricting
 * whoever an admin has granted the flag to, not the admin setting it up.
 * The unlock token lives in sessionStorage (see api-client.ts), so a closed
 * tab/browser re-asks next time rather than staying unlocked forever.
 */
export function JobMarketPasswordGate({ children }: { children: ReactNode }) {
  const isAdmin = getCurrentUser()?.role === "ADMIN";
  const [unlocked, setUnlocked] = useState(() => isAdmin || Boolean(getJobMarketUnlockToken()));
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const statusQuery = useQuery({
    queryKey: ["job-market-password-status"],
    queryFn: () => api.getJobMarketPasswordStatus(),
    enabled: !unlocked,
  });

  if (unlocked) return <>{children}</>;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { token } = await api.unlockJobMarket(password);
      setJobMarketUnlockToken(token);
      setUnlocked(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto mt-16 flex max-w-sm flex-col items-center gap-4">
      <div className="card w-full p-6 text-center">
        <h2 className="text-base font-semibold tracking-tight">Job Market Analytics is password-protected</h2>
        <p className="mt-1.5 text-xs text-ink/55">
          {statusQuery.data && !statusQuery.data.isSet
            ? "An admin hasn't set a password for this module yet — ask them to set one in Settings."
            : "You've been granted access to this tab, but an extra password is required before any data loads."}
        </p>
        <form onSubmit={submit} className="mt-4 flex flex-col gap-2 text-left">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Module password"
            autoFocus
            className="h-9 rounded-md border border-[var(--line)] bg-transparent px-2.5 text-sm"
          />
          {error && <p className="text-xs text-bad">{error}</p>}
          <button
            type="submit"
            disabled={submitting || !password.trim()}
            className="h-9 rounded-md bg-accent text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? "Checking…" : "Unlock"}
          </button>
        </form>
      </div>
    </div>
  );
}
