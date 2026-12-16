import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AccountRolesService } from 'src/modules/account-roles/account-roles.service';
import { MEMBER_APP_ROLES, hasAnyRole } from 'src/modules/account-roles/account-role.enum';

/**
 * Populates `request.user` when a valid Bearer token is present, and does
 * nothing when it is missing or invalid — the request always proceeds.
 *
 * Use on endpoints that are public but behave differently for a signed-in
 * member (e.g. `GET /profiles/:id`, which records a visit only when it knows
 * who is viewing).
 */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  /**
   * When true, a token that is present but expired/invalid is rejected with 401
   * instead of being ignored. See `OptionalJwtRejectInvalidGuard`.
   */
  protected readonly rejectInvalidToken: boolean = false;

  constructor(
    private readonly jwtService: JwtService,
    private readonly accountRoles: AccountRolesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const header: string | undefined = request.headers?.authorization;
    const [scheme, token] = header ? header.split(' ') : [];

    if (scheme === 'Bearer' && token) {
      let payload: any;
      try {
        payload = await this.jwtService.verifyAsync(token, {
          secret: process.env.JWT_SECRET || 'your-secret-key',
        });
      } catch {
        // Expired / malformed token → anonymous visitor, unless this route asks
        // the client to refresh its session instead.
        if (this.rejectInvalidToken) {
          throw new UnauthorizedException('Access token expired or invalid');
        }
        return true;
      }
      try {
        // Token payloads carry the user id as both `sub` and `id`; normalise to
        // `id` so downstream code can rely on `req.user.id`.
        // Accounts without a member-app role (business-only) are treated as anonymous
        // visitors on member routes. Roles come from the DB, never from the token.
        const id = payload.sub ?? payload.id;
        const roles = id ? await this.accountRoles.rolesOf(id) : [];
        if (hasAnyRole(roles, MEMBER_APP_ROLES)) {
          request.user = { ...payload, id, roles };
        }
      } catch {
        // Role lookup failed (e.g. DB hiccup) → anonymous. Never a 401 here, so a
        // transient server error can't push clients into a refresh/logout loop.
      }
    }

    return true;
  }
}

/**
 * Like `OptionalJwtAuthGuard` — no token means anonymous — but a token that is
 * sent and fails verification gets a 401.
 *
 * For endpoints whose results differ for members (e.g. `GET /profiles`):
 * silently downgrading an expired session to a guest would show a signed-in
 * member guest results, and the web client only refreshes its token on a 401.
 */
@Injectable()
export class OptionalJwtRejectInvalidGuard extends OptionalJwtAuthGuard {
  protected readonly rejectInvalidToken = true;
}
