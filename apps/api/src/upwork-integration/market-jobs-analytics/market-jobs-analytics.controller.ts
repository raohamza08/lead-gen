import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { ModuleAccessGuard } from "../../common/guards/module-access.guard";
import { RequiresModule } from "../../common/decorators/requires-module.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { JwtClaims, Role } from "@leadgen/types";
import { IsString } from "class-validator";
import { MarketJobsAnalyticsService } from "./market-jobs-analytics.service";
import { MarketJobsRangeName } from "./market-jobs-date-range";
import { JobMarketPasswordService } from "./job-market-password.service";
import { JobMarketUnlockGuard } from "./job-market-unlock.guard";
import { MarketJobsSearchService } from "./market-jobs-search.service";
import { MarketJobsSearchQueryDto } from "./dto/market-jobs-search-query.dto";
import { MarketJobsKeywordSnapshotService, SNAPSHOT_RANGE_KEYS, SnapshotRangeKey } from "./market-jobs-keyword-snapshot.service";
import { IsIn, IsOptional } from "class-validator";

class SetJobMarketPasswordDto {
  @IsString() password!: string;
}

class UnlockJobMarketDto {
  @IsString() password!: string;
}

class KeywordResearchQueryDto {
  @IsOptional() @IsIn(SNAPSHOT_RANGE_KEYS) range?: SnapshotRangeKey;
}

/** Job Market Analytics domain (Part: Job Market Analytics, 2026-12-01) --
 *  same guard stack and `upwork-api` route prefix as every other Upwork
 *  sub-controller. Gated behind its own JOB_MARKET_ANALYTICS flag (Part:
 *  access lockdown, 2026-12-02) -- deliberately separate from
 *  UPWORK_AGENCY_JOBS now, so an admin can grant Marketplace Jobs without
 *  automatically granting this analytics tab. The three data routes below
 *  carry a SECOND guard (JobMarketUnlockGuard) requiring the shared module
 *  password on top of that flag; password-status/unlock/set-password do
 *  NOT carry it (unlock is how the token is obtained in the first place,
 *  and status/set-password are read/managed without ever needing one). */
@Controller("upwork-api")
@UseGuards(JwtAuthGuard, RolesGuard, ModuleAccessGuard)
@RequiresModule("JOB_MARKET_ANALYTICS")
export class MarketJobsAnalyticsController {
  constructor(
    private readonly analytics: MarketJobsAnalyticsService,
    private readonly passwords: JobMarketPasswordService,
    private readonly search: MarketJobsSearchService,
    private readonly keywordSnapshots: MarketJobsKeywordSnapshotService,
  ) {}

  @Get("market-jobs/password-status")
  passwordStatus(@CurrentUser() user: JwtClaims) {
    return this.passwords.getStatus(user.orgId);
  }

  /** ADMIN-only, same reasoning as every other org-wide secret in this app
   *  (e.g. accent color's PrimaryAdminGuard, branding's Roles(ADMIN)) --
   *  the person deciding who CAN see this module is also the one who sets
   *  the shared password gating it. */
  @Patch("market-jobs/password")
  @Roles(Role.ADMIN)
  setPassword(@CurrentUser() user: JwtClaims, @Body() dto: SetJobMarketPasswordDto) {
    return this.passwords.setPassword(user.orgId, dto.password);
  }

  @Delete("market-jobs/password")
  @Roles(Role.ADMIN)
  clearPassword(@CurrentUser() user: JwtClaims) {
    return this.passwords.clearPassword(user.orgId);
  }

  @Post("market-jobs/unlock")
  unlock(@CurrentUser() user: JwtClaims, @Body() dto: UnlockJobMarketDto) {
    return this.passwords.verifyAndIssueToken(user.orgId, user.sub, dto.password);
  }

  @Get("market-jobs/overview")
  @UseGuards(JobMarketUnlockGuard)
  overview(
    @CurrentUser() user: JwtClaims,
    @Query("range") range?: MarketJobsRangeName,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return this.analytics.getOverview(user.orgId, { range, from, to });
  }

  /** Keyword/skill research across every real category & subcategory
   *  (Part: all-categories keyword research rebuild, 2026-12-08) -- reads
   *  a precomputed daily snapshot (MarketJobsKeywordSnapshotService),
   *  generating one on first-ever request if the daily cron hasn't run
   *  yet for this org. Only the 4 SNAPSHOT_RANGE_KEYS are supported here
   *  (not the full MarketJobsRangeName range this controller's other
   *  routes take) -- see that const's own docblock for why. */
  @Get("market-jobs/keyword-research")
  @UseGuards(JobMarketUnlockGuard)
  keywordResearch(@CurrentUser() user: JwtClaims, @Query() query: KeywordResearchQueryDto) {
    return this.keywordSnapshots.getSnapshot(user.orgId, query.range ?? "ALL_TIME");
  }

  /** Manual "Refresh now" (Part: all-categories keyword research rebuild,
   *  2026-12-08) -- the daily cron is the primary path; this lets someone
   *  force a recompute without waiting for the next 12pm PKT tick, same
   *  spirit as the niche filter's own "Run now" button elsewhere in the
   *  app. */
  @Post("market-jobs/keyword-research/refresh")
  @UseGuards(JobMarketUnlockGuard)
  refreshKeywordResearch(@CurrentUser() user: JwtClaims, @Query() query: KeywordResearchQueryDto) {
    return this.keywordSnapshots.generateForRange(user.orgId, query.range ?? "ALL_TIME");
  }

  /** History module (Part: keyword research history, 2026-12-08, explicit
   *  user request -- "create a module in which i can see the history as
   *  well," asked right after learning the main snapshot overwrites in
   *  place). Lightweight list -- see
   *  MarketJobsKeywordSnapshotService.listHistory's own docblock for why
   *  it never returns the full `data` blob. */
  @Get("market-jobs/keyword-research/history")
  @UseGuards(JobMarketUnlockGuard)
  keywordResearchHistory(@CurrentUser() user: JwtClaims, @Query() query: KeywordResearchQueryDto, @Query("limit") limit?: string) {
    return this.keywordSnapshots.listHistory(user.orgId, query.range ?? "ALL_TIME", limit ? Number(limit) : undefined);
  }

  /** The CONCLUSION across the stored history (Part: history conclusion,
   *  2026-12-08, explicit user request -- "the history panel has only the
   *  data not any conclusion"). Declared BEFORE the `:id` route below --
   *  Nest matches in declaration order, so `/history/insights` would
   *  otherwise be swallowed by `/history/:id` and looked up as a snapshot
   *  id named "insights". */
  @Get("market-jobs/keyword-research/history/insights")
  @UseGuards(JobMarketUnlockGuard)
  keywordResearchHistoryInsights(@CurrentUser() user: JwtClaims, @Query() query: KeywordResearchQueryDto) {
    return this.keywordSnapshots.getHistoryInsights(user.orgId, query.range ?? "ALL_TIME");
  }

  /** One specific historical snapshot's full report, for the History
   *  module's detail view -- same shape as the live keyword-research
   *  endpoint's response. */
  @Get("market-jobs/keyword-research/history/:id")
  @UseGuards(JobMarketUnlockGuard)
  keywordResearchHistoryEntry(@CurrentUser() user: JwtClaims, @Param("id") id: string) {
    return this.keywordSnapshots.getHistoryEntry(user.orgId, id);
  }

  @Get("market-jobs/recent")
  @UseGuards(JobMarketUnlockGuard)
  recent(
    @CurrentUser() user: JwtClaims,
    @Query("range") range?: MarketJobsRangeName,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("limit") limit?: string,
  ) {
    return this.analytics.listRecent(user.orgId, { range, from, to }, limit ? Number(limit) : undefined);
  }

  /** Job Search (Part: Job Search filter overhaul, 2026-12-02) -- browses
   *  the SAME synced `UpworkMarketJobPosting` table this whole module reads,
   *  comprehensively filterable, not gated by JobMarketUnlockGuard: this is
   *  logically the "Marketplace Jobs" page's own data source now, reusing
   *  this controller purely because both read the same table/service
   *  layer, not because it's part of the locked-down analytics tab. See
   *  sidebar-nav.tsx -- the frontend route stays /upwork-agency/jobs, under
   *  UPWORK_AGENCY_JOBS, not JOB_MARKET_ANALYTICS. */
  @Get("market-jobs/search")
  @RequiresModule(["UPWORK_AGENCY_JOBS", "JOB_MARKET_ANALYTICS"])
  searchJobs(@CurrentUser() user: JwtClaims, @Query() query: MarketJobsSearchQueryDto) {
    return this.search.search(user.orgId, query);
  }

  @Get("market-jobs/search-facets")
  @RequiresModule(["UPWORK_AGENCY_JOBS", "JOB_MARKET_ANALYTICS"])
  searchFacets(@CurrentUser() user: JwtClaims, @Query("category") category?: string | string[]) {
    const categories = category ? (Array.isArray(category) ? category : [category]) : undefined;
    return this.search.getFacets(user.orgId, categories);
  }
}
