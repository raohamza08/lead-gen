"use client";

import { MarketplaceJobsBrowser } from "../../../../components/marketplace-jobs-browser";

/** Enterprise Jobs (Part: Enterprise Jobs module, 2026-12-02, explicit user
 *  request — "create a new module named as enterprise jobs, where only
 *  those jobs should be shown which are enterprise level jobs"). Same
 *  shared browser as Marketplace Jobs (same synced table, same filters,
 *  same pagination), just with `enterpriseOnlyLocked` pre-setting and
 *  hiding the "Enterprise clients only" checkbox -- every other filter
 *  still works on top of it. Gated by the same upworkAgencyJobsAccess flag
 *  as Marketplace Jobs (sidebar-nav.tsx), not a new separate flag -- it's
 *  the same data/access boundary, just a different default view into it. */
export default function EnterpriseJobsPage() {
  return (
    <MarketplaceJobsBrowser
      enterpriseOnlyLocked
      pageTitle="Enterprise Jobs"
      pageSubtitle="Only Upwork's Enterprise-tier postings — same full synced marketplace search as Marketplace Jobs, locked to enterprise clients."
      connectionGateTitle="Enterprise Jobs"
    />
  );
}
