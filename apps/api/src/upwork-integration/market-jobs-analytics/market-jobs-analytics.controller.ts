import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { ModuleAccessGuard } from "../../common/guards/module-access.guard";
import { RequiresModule } from "../../common/decorators/requires-module.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { JwtClaims } from "@leadgen/types";
import { MarketJobsAnalyticsService } from "./market-jobs-analytics.service";
import { MarketJobsRangeName } from "./market-jobs-date-range";

/** Job Market Analytics domain (Part: Job Market Analytics, 2026-12-01) --
 *  same guard stack and `upwork-api` route prefix as every other Upwork
 *  sub-controller. Gated behind the same UPWORK_AGENCY_JOBS flag as the
 *  existing on-demand marketplace-jobs search, since both are "look at
 *  Upwork's own job market" features for the same audience. */
@Controller("upwork-api")
@UseGuards(JwtAuthGuard, RolesGuard, ModuleAccessGuard)
@RequiresModule("UPWORK_AGENCY_JOBS")
export class MarketJobsAnalyticsController {
  constructor(private readonly analytics: MarketJobsAnalyticsService) {}

  @Get("market-jobs/overview")
  overview(
    @CurrentUser() user: JwtClaims,
    @Query("range") range?: MarketJobsRangeName,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return this.analytics.getOverview(user.orgId, { range, from, to });
  }

  /** Per-niche keyword/skill research (Part: Job Market Keyword Research,
   *  2026-12-02) -- see MarketJobsAnalyticsService.getKeywordResearch's own
   *  docblock. */
  @Get("market-jobs/keyword-research")
  keywordResearch(
    @CurrentUser() user: JwtClaims,
    @Query("range") range?: MarketJobsRangeName,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    return this.analytics.getKeywordResearch(user.orgId, { range, from, to });
  }

  @Get("market-jobs/recent")
  recent(
    @CurrentUser() user: JwtClaims,
    @Query("range") range?: MarketJobsRangeName,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("limit") limit?: string,
  ) {
    return this.analytics.listRecent(user.orgId, { range, from, to }, limit ? Number(limit) : undefined);
  }
}
