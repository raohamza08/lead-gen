import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Role, JwtClaims } from "@leadgen/types";
import { UserAccessCacheService } from "../access/user-access-cache.service";
import { AccessModule, MODULE_ACCESS_KEY } from "../decorators/requires-module.decorator";
import { PermissionDenialLogger } from "./permission-denial-logger.service";

const FIELD_BY_MODULE: Record<
  AccessModule,
  | "leadGenAccess"
  | "emailHubAccess"
  | "socialMediaAccess"
  | "socialEngagementAccess"
  | "upworkAccess"
  | "upworkRequestsAccess"
  | "metaAdsAccess"
  | "upworkApiAccess"
  | "upworkProposalWritingAccess"
  | "linkedinOutreachAccess"
  | "upworkAgencyOverviewAccess"
  | "upworkAgencyOrganizationAccess"
  | "upworkAgencyTransactionsAccess"
  | "upworkAgencyBiddingAccess"
  | "upworkAgencyInvitesAccess"
  | "upworkAgencyContractProposalsAccess"
  | "upworkAgencySubmitProposalAccess"
  | "upworkAgencyWorkHistoryAccess"
  | "upworkAgencyFreelancersAccess"
  | "upworkAgencyRoomsAccess"
  | "upworkAgencyJobsAccess"
  | "jobMarketAnalyticsAccess"
  | "upworkAgencyOntologyAccess"
  | "upworkAgencyConnectionAccess"
  | "dashboardOverviewAccess"
  | "dashboardLeadsAccess"
  | "dashboardEmailAccess"
  | "dashboardInboxAccess"
  | "dashboardSocialAccess"
  | "dashboardUpworkAccess"
  | "dashboardMetaAdsAccess"
  | "dashboardWebsiteAnalyticsAccess"
  | "dashboardPipelineAccess"
  | "dashboardTeamAccess"
  | "dashboardActivityAccess"
  | "dashboardBenchmarksAccess"
> = {
  LEAD_GENERATION: "leadGenAccess",
  EMAIL_HUB: "emailHubAccess",
  SOCIAL_MEDIA: "socialMediaAccess",
  SOCIAL_ENGAGEMENT: "socialEngagementAccess",
  UPWORK: "upworkAccess",
  // Independent of UPWORK above (Part: Upwork Requests, 2026-10-01, explicit
  // user request — "not everyone needs everything... the request tab will
  // be shown to some person"): a Project Manager can be granted just this
  // without the broader upworkAccess, same as socialEngagementAccess next
  // to socialMediaAccess.
  UPWORK_REQUESTS: "upworkRequestsAccess",
  META_ADS: "metaAdsAccess",
  // Replaces the hardcoded-email UpworkApiOwnerGuard (Part: Upwork API
  // integration, 2026-10-12, explicit user request — "make the module an
  // access option so i can give anyone the access... rather than
  // hardcoding it"). Defaults false on the User model, unlike most other
  // flags here — see that column's own schema docblock for why.
  UPWORK_API: "upworkApiAccess",
  // Generates AI cover letters from a pasted Upwork job link (Part: Upwork
  // Proposal Writing) — a separate module from UPWORK/UPWORK_REQUESTS
  // above, same "not everyone needs everything" per-flag reasoning.
  UPWORK_PROPOSAL_WRITING: "upworkProposalWritingAccess",
  LINKEDIN_OUTREACH: "linkedinOutreachAccess",
  UPWORK_AGENCY_OVERVIEW: "upworkAgencyOverviewAccess",
  UPWORK_AGENCY_ORGANIZATION: "upworkAgencyOrganizationAccess",
  UPWORK_AGENCY_TRANSACTIONS: "upworkAgencyTransactionsAccess",
  UPWORK_AGENCY_BIDDING: "upworkAgencyBiddingAccess",
  UPWORK_AGENCY_INVITES: "upworkAgencyInvitesAccess",
  UPWORK_AGENCY_CONTRACT_PROPOSALS: "upworkAgencyContractProposalsAccess",
  UPWORK_AGENCY_SUBMIT_PROPOSAL: "upworkAgencySubmitProposalAccess",
  UPWORK_AGENCY_WORK_HISTORY: "upworkAgencyWorkHistoryAccess",
  UPWORK_AGENCY_FREELANCERS: "upworkAgencyFreelancersAccess",
  UPWORK_AGENCY_ROOMS: "upworkAgencyRoomsAccess",
  UPWORK_AGENCY_JOBS: "upworkAgencyJobsAccess",
  JOB_MARKET_ANALYTICS: "jobMarketAnalyticsAccess",
  UPWORK_AGENCY_ONTOLOGY: "upworkAgencyOntologyAccess",
  UPWORK_AGENCY_CONNECTION: "upworkAgencyConnectionAccess",
  // Per-tab Dashboard Center visibility (Part: Dashboard Center per-user
  // access, 2026-10-21) — replaces DashboardCenterTabs' hardcoded
  // FULL_ACCESS_ROLES/UPWORK_ONLY_ROLES role arrays with the same per-user
  // flag mechanism every other module here already uses.
  DASHBOARD_OVERVIEW: "dashboardOverviewAccess",
  DASHBOARD_LEADS: "dashboardLeadsAccess",
  DASHBOARD_EMAIL: "dashboardEmailAccess",
  DASHBOARD_INBOX: "dashboardInboxAccess",
  DASHBOARD_SOCIAL: "dashboardSocialAccess",
  DASHBOARD_UPWORK: "dashboardUpworkAccess",
  DASHBOARD_META_ADS: "dashboardMetaAdsAccess",
  DASHBOARD_WEBSITE_ANALYTICS: "dashboardWebsiteAnalyticsAccess",
  DASHBOARD_PIPELINE: "dashboardPipelineAccess",
  DASHBOARD_TEAM: "dashboardTeamAccess",
  DASHBOARD_ACTIVITY: "dashboardActivityAccess",
  DASHBOARD_BENCHMARKS: "dashboardBenchmarksAccess",
};

/**
 * Per-person module on/off (Part: Person Access) — a coarser, orthogonal
 * layer on top of RolesGuard's per-role checks. Runs after JwtAuthGuard, same
 * as RolesGuard, and is equally opt-in: a route with no @RequiresModule()
 * metadata is unaffected.
 *
 * ADMIN always bypasses, same reasoning as EmailHubService/SocialMediaService's
 * own `if (user.role === Role.ADMIN) return null` — an admin can never be
 * locked out of a module by these flags, only UsersService.updateAccess
 * rejecting an attempt to disable them in the first place.
 *
 * Reads through `UserAccessCacheService` (Part: performance audit,
 * 2026-09-02) rather than a fresh `prisma.user.findUnique` every request —
 * a live DB round trip on nearly every request in the app was measured
 * costing ~830ms each (cross-region DB latency). Revocation is invalidated
 * immediately on write (see UsersService's four mutation points), with the
 * cache's short TTL as a fallback ceiling, not the only mechanism — not
 * "trusting the JWT" (still never in JwtClaims), just no longer paying a
 * fresh round trip for data that changes rarely.
 */
@Injectable()
export class ModuleAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly userAccess: UserAccessCacheService,
    private readonly denialLogger: PermissionDenialLogger,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredModule = this.reflector.getAllAndOverride<AccessModule | AccessModule[] | undefined>(MODULE_ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredModule) return true;

    const request = context.switchToHttp().getRequest();
    const user: JwtClaims | undefined = request.user;
    if (!user) return false;

    // Fetched once, before the ADMIN bypass check (Part: role-change
    // staleness fix, 2026-10-23, explicit bug report — a user demoted from
    // admin back to manager still had full access) — `user.role` is the
    // JWT's claim at login/refresh time, not current DB state, and nothing
    // revokes an outstanding access token on a role change. Checking
    // `user.role === Role.ADMIN` directly let a just-demoted user's stale
    // token keep bypassing every module flag below until that token
    // naturally expired. Same cache this guard already used for the
    // per-module fields, just consulted for the bypass too now.
    const record = await this.userAccess.get(user.sub);
    if ((record?.role as Role | undefined) === Role.ADMIN) return true;

    // Array means OR: any one of the listed modules' flags being true is
    // enough (see RequiresModule's own docblock for why this exists).
    const modules = Array.isArray(requiredModule) ? requiredModule : [requiredModule];
    const fields = modules.map((m) => FIELD_BY_MODULE[m]);
    const granted = fields.some((field) => record?.[field]);
    if (!granted) {
      this.denialLogger.log(user, `missing ${fields.join(" or ")}`, context.switchToHttp().getRequest().route?.path);
      throw new ForbiddenException("You don't have access to this module — ask an admin to grant it in Settings > Team.");
    }
    return true;
  }
}
