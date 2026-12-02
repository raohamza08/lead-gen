import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { JwtClaims, Role } from "@leadgen/types";
import { JobMarketPasswordService } from "./job-market-password.service";

/** Enforces the Job Market Analytics module password on top of the ordinary
 *  jobMarketAnalyticsAccess flag that ModuleAccessGuard already checked
 *  (Part: Job Market Analytics access lockdown, 2026-12-02, explicit user
 *  request). ADMIN bypasses entirely, same convention ModuleAccessGuard
 *  itself already uses for every other module flag — this is specifically
 *  for restricting people an admin has granted the flag to, not the admin
 *  who's doing the granting and who also owns the password. */
@Injectable()
export class JobMarketUnlockGuard implements CanActivate {
  constructor(private readonly passwords: JobMarketPasswordService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const user: JwtClaims | undefined = request.user;
    if (!user) return false;
    if (user.role === Role.ADMIN) return true;

    const token = request.headers["x-job-market-unlock"] as string | undefined;
    if (!token || !this.passwords.verifyToken(token, { sub: user.sub, orgId: user.orgId })) {
      throw new ForbiddenException("This module is password-protected — enter the module password to continue.");
    }
    return true;
  }
}
