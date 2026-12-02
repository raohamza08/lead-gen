import { BadRequestException, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import { Prisma } from "@prisma/client";
import * as bcrypt from "bcryptjs";
import { PrismaService } from "../../common/prisma/prisma.service";

/** Signed into the unlock token's payload and checked back on every data
 *  request (Part: Job Market Analytics password gate, 2026-12-02) -- a
 *  plain "has a valid access token" check isn't enough here since the
 *  user's REAL login JWT already proves that; this is a second, independent
 *  secret scoped to exactly this one module. */
const TOKEN_SCOPE = "job-market-analytics" as const;

/** How long an unlocked session lasts before the password is asked again
 *  (Part: Job Market Analytics password gate, 2026-12-02, explicit user
 *  request — "beshak access di hui ho lkn uski access still password dalne
 *  k baad mily" — being granted the module flag is not enough on its own).
 *  Paired with the frontend storing the token in sessionStorage (not
 *  localStorage), so in practice most people re-enter it every new browser
 *  session anyway; this TTL is the hard ceiling for a tab left open. */
const UNLOCK_TOKEN_TTL = "12h";

export interface JobMarketUnlockClaims {
  sub: string;
  orgId: string;
  scope: typeof TOKEN_SCOPE;
}

/**
 * A SECOND, independent gate on top of the ordinary jobMarketAnalyticsAccess
 * module flag (Part: Job Market Analytics access lockdown, 2026-12-02,
 * explicit user request — restrict the tab to admin-chosen people, then
 * still require a password from whoever IS granted before they see any
 * data). The password itself is org-wide, not per-user — set once by an
 * admin, shared by everyone that admin has granted the module flag to,
 * same "one shared secret" shape as e.g. a Wi-Fi password. Stored as a
 * bcrypt hash inside Organization.settings (free-form JSON column, same
 * convention OrganizationService already uses for every other org-level
 * setting that doesn't warrant its own migration).
 */
@Injectable()
export class JobMarketPasswordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async getStatus(orgId: string): Promise<{ isSet: boolean }> {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const settings = (org.settings as Record<string, unknown>) ?? {};
    return { isSet: Boolean(settings.jobMarketAnalyticsPasswordHash) };
  }

  async setPassword(orgId: string, password: string): Promise<{ isSet: boolean }> {
    if (!password || password.trim().length < 4) {
      throw new BadRequestException("Password must be at least 4 characters.");
    }
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const passwordHash = await bcrypt.hash(password.trim(), 12);
    const settings = { ...(org.settings as Record<string, unknown>), jobMarketAnalyticsPasswordHash: passwordHash };
    await this.prisma.organization.update({ where: { id: orgId }, data: { settings: settings as Prisma.InputJsonValue } });
    return { isSet: true };
  }

  async clearPassword(orgId: string): Promise<{ isSet: boolean }> {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const settings = { ...(org.settings as Record<string, unknown>) };
    delete settings.jobMarketAnalyticsPasswordHash;
    await this.prisma.organization.update({ where: { id: orgId }, data: { settings: settings as Prisma.InputJsonValue } });
    return { isSet: false };
  }

  async verifyAndIssueToken(orgId: string, userId: string, password: string): Promise<{ token: string; expiresIn: string }> {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    const settings = (org.settings as Record<string, unknown>) ?? {};
    const hash = settings.jobMarketAnalyticsPasswordHash as string | undefined;
    if (!hash) {
      throw new BadRequestException("An admin hasn't set a password for this module yet — ask them to set one first.");
    }
    const ok = await bcrypt.compare(password ?? "", hash);
    if (!ok) throw new UnauthorizedException("Incorrect password.");

    const claims: JobMarketUnlockClaims = { sub: userId, orgId, scope: TOKEN_SCOPE };
    const token = this.jwt.sign(claims, {
      secret: this.config.get<string>("JWT_ACCESS_SECRET"),
      expiresIn: UNLOCK_TOKEN_TTL,
    });
    return { token, expiresIn: UNLOCK_TOKEN_TTL };
  }

  verifyToken(token: string, user: { sub: string; orgId: string }): boolean {
    try {
      const claims = this.jwt.verify<JobMarketUnlockClaims>(token, { secret: this.config.get<string>("JWT_ACCESS_SECRET") });
      return claims.scope === TOKEN_SCOPE && claims.sub === user.sub && claims.orgId === user.orgId;
    } catch {
      return false;
    }
  }
}
