import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ExecutionContext } from '@nestjs/common';
import { UserController } from './user.controller';
import { UserService, withoutSecrets } from './user.service';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { ROLES_KEY } from 'src/common/decorators/roles.decorator';

const proto = UserController.prototype as any;
const guardsOf = (handler: string) => Reflect.getMetadata(GUARDS_METADATA, proto[handler]) ?? [];
const rolesOf = (handler: string) => Reflect.getMetadata(ROLES_KEY, proto[handler]);

const fullUser = () => ({
  id: 'u1',
  email: 'a@example.com',
  first_name: 'A',
  mobile: '9999999999',
  city: 'Chennai',
  password: '$2b$10$hash',
  verification_code: '123456',
  verification_code_expiry: new Date(),
  temp_guid: 'guid',
  password_history: [{ password: 'old' }],
  refresh_tokens: [{ token: 't' }],
  login_history: [{ ip: '1.2.3.4' }],
});

const SECRETS = [
  'password',
  'verification_code',
  'verification_code_expiry',
  'temp_guid',
  'password_history',
  'refresh_tokens',
  'login_history',
];

describe('UserController — account management is admin-only', () => {
  const adminOnly = ['findAll', 'findById', 'findByEmail', 'updateMembership', 'updateRole', 'deleteUser'];

  it.each(adminOnly)('%s needs a signed-in admin', (handler) => {
    expect(guardsOf(handler)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(rolesOf(handler)).toEqual(['admin']);
  });

  it.each(['getBlockedUsers', 'heartbeat', 'getStatus', 'getPhone', 'blockUser', 'unblockUser', 'reportUser', 'getUserRoleById'])(
    '%s stays open to signed-in members',
    (handler) => {
      expect(guardsOf(handler)).toEqual([JwtAuthGuard]);
      expect(rolesOf(handler)).toBeUndefined();
    },
  );

  it('RolesGuard turns a member away and lets an admin in', () => {
    const guard = new RolesGuard(new Reflector());
    const ctx = (role: string) =>
      ({
        getHandler: () => proto.findByEmail,
        getClass: () => UserController,
        switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
      }) as unknown as ExecutionContext;
    expect(guard.canActivate(ctx('registered'))).toBe(false);
    expect(guard.canActivate(ctx('admin'))).toBe(true);
  });
});

describe('UserService — never returns secrets', () => {
  function setup(user = fullUser()) {
    const userRepo: any = {
      findOne: jest.fn().mockResolvedValue(user),
      find: jest.fn().mockResolvedValue([user, fullUser()]),
      save: jest.fn(async (x: any) => x),
    };
    const roleRepo: any = { findOne: jest.fn().mockResolvedValue({ id: 1, name: 'admin' }) };
    const service = new UserService({} as any, userRepo, roleRepo, {} as any, {} as any, {} as any);
    return { service, userRepo };
  }

  const expectClean = (u: any) => {
    for (const f of SECRETS) expect(u).not.toHaveProperty(f);
    // Admin tools still need contact details.
    expect(u).toMatchObject({ id: 'u1', email: 'a@example.com', mobile: '9999999999', city: 'Chennai' });
  };

  it('withoutSecrets copies and leaves the original alone', () => {
    const u = fullUser();
    expectClean(withoutSecrets(u));
    expect(u.password).toBe('$2b$10$hash');
  });

  it('findById, findByEmail and findAll', async () => {
    const { service } = setup();
    expectClean(await service.findById('u1'));
    expectClean(await service.findByEmail('a@example.com'));
    const all = await service.findAll();
    expect(all).toHaveLength(2);
    all.forEach(expectClean);
  });

  it('updateMembership and updateRole save the full row but return a clean one', async () => {
    const { service, userRepo } = setup();
    expectClean(await service.updateMembership('u1', 'GOLD'));
    expect(userRepo.save.mock.calls[0][0]).toHaveProperty('password', '$2b$10$hash');
    expectClean(await service.updateRole('u1', 'admin'));
  });
});
