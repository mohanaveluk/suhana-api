import { UnauthorizedException } from '@nestjs/common';
import { OptionalJwtAuthGuard, OptionalJwtRejectInvalidGuard } from './optional-jwt-auth.guard';

describe('Optional JWT guards', () => {
  const contextFor = (authorization?: string) => {
    const request: any = { headers: authorization ? { authorization } : {} };
    return { request, ctx: { switchToHttp: () => ({ getRequest: () => request }) } as any };
  };

  let jwt: { verifyAsync: jest.Mock };
  let roles: { rolesOf: jest.Mock };

  beforeEach(() => {
    jwt = { verifyAsync: jest.fn() };
    roles = { rolesOf: jest.fn().mockResolvedValue(['MEMBER']) };
  });

  describe('OptionalJwtAuthGuard', () => {
    it('lets a request without a token through anonymously', async () => {
      const { request, ctx } = contextFor();
      await expect(new OptionalJwtAuthGuard(jwt as any, roles as any).canActivate(ctx)).resolves.toBe(true);
      expect(request.user).toBeUndefined();
    });

    it('treats an expired token as anonymous', async () => {
      jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));
      const { request, ctx } = contextFor('Bearer old');
      await expect(new OptionalJwtAuthGuard(jwt as any, roles as any).canActivate(ctx)).resolves.toBe(true);
      expect(request.user).toBeUndefined();
    });

    it('sets request.user for a valid member token', async () => {
      jwt.verifyAsync.mockResolvedValue({ sub: 'u1' });
      const { request, ctx } = contextFor('Bearer good');
      await new OptionalJwtAuthGuard(jwt as any, roles as any).canActivate(ctx);
      expect(request.user).toMatchObject({ id: 'u1', roles: ['MEMBER'] });
    });
  });

  describe('OptionalJwtRejectInvalidGuard', () => {
    const guard = () => new OptionalJwtRejectInvalidGuard(jwt as any, roles as any);

    it('still lets guests (no token) through', async () => {
      const { request, ctx } = contextFor();
      await expect(guard().canActivate(ctx)).resolves.toBe(true);
      expect(request.user).toBeUndefined();
    });

    it('rejects an expired or malformed token with 401', async () => {
      jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));
      await expect(guard().canActivate(contextFor('Bearer old').ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('sets request.user for a valid member token', async () => {
      jwt.verifyAsync.mockResolvedValue({ sub: 'u1' });
      const { request, ctx } = contextFor('Bearer good');
      await expect(guard().canActivate(ctx)).resolves.toBe(true);
      expect(request.user).toMatchObject({ id: 'u1' });
    });

    it('treats a valid business-only account as anonymous, not 401', async () => {
      jwt.verifyAsync.mockResolvedValue({ sub: 'p1' });
      roles.rolesOf.mockResolvedValue(['PROVIDER']);
      const { request, ctx } = contextFor('Bearer good');
      await expect(guard().canActivate(ctx)).resolves.toBe(true);
      expect(request.user).toBeUndefined();
    });

    it('does not 401 when the role lookup fails after a valid token', async () => {
      jwt.verifyAsync.mockResolvedValue({ sub: 'u1' });
      roles.rolesOf.mockRejectedValue(new Error('db down'));
      const { request, ctx } = contextFor('Bearer good');
      await expect(guard().canActivate(ctx)).resolves.toBe(true);
      expect(request.user).toBeUndefined();
    });
  });
});
