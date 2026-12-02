import { IsArray, IsBoolean, IsOptional, IsString, ValidateNested } from "class-validator";
import { Type } from "class-transformer";

export class UpdateUserModulesDto {
  @IsOptional() @IsBoolean() leadGenAccess?: boolean;
  @IsOptional() @IsBoolean() emailHubAccess?: boolean;
  @IsOptional() @IsBoolean() socialMediaAccess?: boolean;
  @IsOptional() @IsBoolean() socialEngagementAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAccess?: boolean;
  @IsOptional() @IsBoolean() upworkBiddingAccess?: boolean;
  @IsOptional() @IsBoolean() upworkInviteAccess?: boolean;
  @IsOptional() @IsBoolean() upworkRequestsAccess?: boolean;
  @IsOptional() @IsBoolean() metaAdsAccess?: boolean;
  @IsOptional() @IsBoolean() upworkApiAccess?: boolean;
  @IsOptional() @IsBoolean() upworkProposalWritingAccess?: boolean;
  @IsOptional() @IsBoolean() linkedinOutreachAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyOverviewAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyOrganizationAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyTransactionsAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyBiddingAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyInvitesAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyContractProposalsAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencySubmitProposalAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyWorkHistoryAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyFreelancersAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyRoomsAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyJobsAccess?: boolean;
  @IsOptional() @IsBoolean() jobMarketAnalyticsAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyOntologyAccess?: boolean;
  @IsOptional() @IsBoolean() upworkAgencyConnectionAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardOverviewAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardLeadsAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardEmailAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardInboxAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardSocialAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardUpworkAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardMetaAdsAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardWebsiteAnalyticsAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardPipelineAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardTeamAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardActivityAccess?: boolean;
  @IsOptional() @IsBoolean() dashboardBenchmarksAccess?: boolean;
}

export class UpdateUserEmailAccountAccessDto {
  @IsString() accountId!: string;
  @IsBoolean() granted!: boolean;
  @IsOptional() @IsBoolean() canReply?: boolean;
}

export class UpdateUserSocialAccountAccessDto {
  @IsString() accountId!: string;
  @IsBoolean() granted!: boolean;
  @IsOptional() @IsBoolean() canPublish?: boolean;
  @IsOptional() @IsBoolean() canApprove?: boolean;
}

export class UpdateUserAccessDto {
  @IsOptional() @ValidateNested() @Type(() => UpdateUserModulesDto)
  modules?: UpdateUserModulesDto;

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => UpdateUserEmailAccountAccessDto)
  emailAccounts?: UpdateUserEmailAccountAccessDto[];

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => UpdateUserSocialAccountAccessDto)
  socialAccounts?: UpdateUserSocialAccountAccessDto[];

  /** Which Upwork profiles/IDs this person (normally a Project Manager) may
   *  request hours against (Part: Upwork Requests, 2026-10-01) — the whole
   *  edited set, replacing whatever was granted before, same wholesale-
   *  replace convention as notify-recipients. An empty/omitted array means
   *  unrestricted — see UpworkProfileAccess's own schema docblock. */
  @IsOptional() @IsArray() @IsString({ each: true })
  upworkProfiles?: string[];
}
