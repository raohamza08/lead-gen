"use client";

import { MarketplaceJobsBrowser } from "../../../../components/marketplace-jobs-browser";

/** Job Search (Part: Job Search filter overhaul, 2026-12-02) -- thin wrapper
 *  around the shared MarketplaceJobsBrowser; see that file for the real
 *  implementation. Split out so /upwork-agency/enterprise-jobs can reuse the
 *  exact same browser with one filter pre-set and locked (Part: Enterprise
 *  Jobs module, 2026-12-02). */
export default function MarketplaceJobsPage() {
  return (
    <MarketplaceJobsBrowser
      pageTitle="Marketplace Jobs"
      pageSubtitle="Searches the full synced Upwork marketplace (every job, every category) — not just one page of a live query, so every filter combination can page through every real match."
      connectionGateTitle="Marketplace Jobs"
    />
  );
}
