/*
https://docs.nestjs.com/providers#services
*/

import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { UserRepository } from './user.repository';
import { User, UserBlock, UserReport } from './entity';
import { RoleEntity } from './entity/roles.entity';
import { PREMIUM_TIERS, PREMIUM_TIERS_TEXT, normalizeTier } from 'src/shared/membership/membership-tiers';
import { EncryptionService } from 'src/shared/services/encryption.service';
import { MEMBER_REPORTED_EVENT } from './member-reported.event';

/** Fields that must never leave the API, even in admin responses. */
const SECRET_USER_FIELDS = [
  'password',
  'verification_code',
  'verification_code_expiry',
  'temp_guid',
  'password_history',
  'refresh_tokens',
  'login_history',
] as const;

/** A copy of the user without password hashes, verification codes or session history. */
export function withoutSecrets<T extends object>(user: T): Omit<T, (typeof SECRET_USER_FIELDS)[number]> {
  const copy = { ...user } as Record<string, unknown>;
  for (const field of SECRET_USER_FIELDS) delete copy[field];
  return copy as Omit<T, (typeof SECRET_USER_FIELDS)[number]>;
}

@Injectable()
export class UserService {
    constructor(
        private readonly userRepository: UserRepository,
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
        @InjectRepository(RoleEntity)
        private readonly rolsepository: Repository<RoleEntity>,
        @InjectRepository(UserBlock)
        private readonly blockRepo: Repository<UserBlock>,
        @InjectRepository(UserReport)
        private readonly reportRepo: Repository<UserReport>,
        private readonly encryptionService: EncryptionService,
        @Optional() private readonly events?: EventEmitter2,
    ){    }

    async validateAccount(uniqueId) {
        try {
            const userResponse = await this.userRepository.validateAccount(uniqueId);
            if (userResponse === 'success') {
                return userResponse;
            }
            else {
                throw new NotFoundException('User not found');
            }

        } catch (error) {
            throw new NotFoundException('Failed to get user');
        }
    }

    async findAll() {
    const users = await this.userRepo.find({ relations: ['profile', 'profile.photos'] });
    return users.map((u) => withoutSecrets(u));
  }

  async findById(id: string) {
    return withoutSecrets(await this.loadUser(id));
  }

  private async loadUser(id: string) {
    const user = await this.userRepo.findOne({
      where: { id },
      relations: ['profile', 'profile.photos'],
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async findByEmail(email: string) {
    const user = await this.userRepo.findOne({
      where: { email },
      relations: ['profile', 'profile.photos'],
    });
    if (!user) throw new NotFoundException('User not found');
    return withoutSecrets(user);
  }

  //fetch user role by user id
  async getUserRoleById(id: string) {
    const user = await this.userRepo.findOne({
      where: { id },
      relations: ['role'],
    });
    if (!user) throw new NotFoundException('User not found');
    const roleNameEncrypted = this.encryptionService.encrypt(user.role.name);
    user.role.name = roleNameEncrypted; // Encrypt the role name before returning
    return user.role;
  }

  async updateMembership(id: string, membership: string) {
    // Legacy names (gold, platinum…) are still accepted and stored as the current ones.
    const tier = normalizeTier(membership);
    if (!tier) throw new BadRequestException('membership must be essential, signature or prestige');
    const user = await this.loadUser(id);
    user.membership = tier;
    return withoutSecrets(await this.userRepo.save(user));
  }

  async updateRole(id: string, role: string) {
    const user = await this.loadUser(id);
    const roleEntity = await this.rolsepository.findOne({ where: { name: role } });
    if (!roleEntity) throw new NotFoundException('Role not found');
    user.role_id = roleEntity.id;
    return withoutSecrets(await this.userRepo.save(user));
  }

  async deleteUser(id: string) {
    const result = await this.userRepo.delete(id);
    if (result.affected === 0) throw new NotFoundException('User not found');
    return { message: 'User deleted successfully' };
  }

  async heartbeat(userId: string) {
    await this.userRepo.update({ id: userId }, { last_active: new Date() });
    return { online: true };
  }

  async getStatus(userId: string) {
    const user = await this.userRepo.findOne({ where: { id: userId }, select: ['id', 'last_active'] });
    if (!user) throw new NotFoundException('User not found');
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const isOnline = user.last_active ? user.last_active > fiveMinutesAgo : false;
    return { userId, isOnline, lastActive: user.last_active };
  }

  async getPhone(userId: string, targetUserId: string) {
    const loggedUser = await this.userRepo.findOne({ where: { id: userId } });
    if (!loggedUser) throw new NotFoundException('User not found');

    if (!PREMIUM_TIERS.has(loggedUser.membership)) {
      throw new ConflictException(`Phone number available for ${PREMIUM_TIERS_TEXT} members only`);
    }

    const user = await this.userRepo.findOne({ where: { id: targetUserId }, select: ['id', 'mobile'] });
    if (!user) throw new NotFoundException('User not found');
    return { userId: targetUserId, mobile: user.mobile };
  }

  async blockUser(blockedByUserId: string, blockedUserId: string) {
    if (blockedByUserId === blockedUserId) throw new BadRequestException('Cannot block yourself');
    const target = await this.userRepo.findOne({ where: { id: blockedUserId }, select: ['id'] });
    if (!target) throw new NotFoundException('Member not found');
    const existing = await this.blockRepo.findOne({ where: { blockedByUserId, blockedUserId } });
    if (existing) {
      // An earlier unblock leaves the row with isActive = 0; blocking again re-activates it.
      if (Number(existing.isActive) !== 1) {
        existing.isActive = 1;
        await this.blockRepo.save(existing);
      }
      return { status: 'success', message: 'User blocked successfully' };
    }
    const block = this.blockRepo.create({ blockedByUserId, blockedUserId });
    await this.blockRepo.save(block);
    return { status: 'success', message: 'User blocked successfully' };
  }

  /** Lifts the caller's own block. Idempotent; a block placed by the other member stays. */
  async unblockUser(blockedByUserId: string, blockedUserId: string) {
    await this.blockRepo.update({ blockedByUserId, blockedUserId, isActive: 1 }, { isActive: 0 });
    return { status: 'success', message: 'User unblocked' };
  }

  /**
   * Members the caller has blocked, newest first. Name and profile code only: no photo, since
   * the caller chose not to see this member any more.
   */
  async getBlockedUsers(blockedByUserId: string) {
    const blocks = await this.blockRepo.find({
      where: { blockedByUserId, isActive: 1 },
      order: { updatedAt: 'DESC' },
    });
    if (!blocks.length) return [];
    const users = await this.userRepo.find({
      where: { id: In(blocks.map((b) => b.blockedUserId)) },
      relations: ['profile'],
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return blocks.map((b) => {
      const u = byId.get(b.blockedUserId);
      return {
        accountId: b.blockedUserId,
        profileId: u?.profile?.id ?? null,
        firstName: u?.profile?.firstName ?? u?.first_name ?? '',
        lastName: u?.profile?.lastName ?? u?.last_name ?? '',
        profileCode: u?.profile?.profileCode ?? null,
        blockedAt: b.updatedAt ?? b.createdAt,
      };
    });
  }

  async reportUser(reportedByUserId: string, reportedUserId: string, reason: string) {
    if (reportedByUserId === reportedUserId) throw new BadRequestException('Cannot report yourself');
    if (!reason?.trim()) throw new BadRequestException('Reason is required');
    if (reason.trim().length > 2000) throw new BadRequestException('Please keep the reason under 2000 characters');
    const target = await this.userRepo.findOne({ where: { id: reportedUserId }, select: ['id'] });
    if (!target) throw new NotFoundException('Member not found');
    // One report per reporter per member. This used to look up the reported member alone,
    // so after the first report nobody else could report the same person.
    const already = await this.reportRepo.findOne({ where: { reportedByUserId, reportedUserId } });
    if (already) return { status: 'error', message: 'You have already reported this member. Our team will review it.' };
    const report = this.reportRepo.create({ reportedByUserId, reportedUserId, reason: reason.trim() });
    await this.reportRepo.save(report);
    this.events?.emit(MEMBER_REPORTED_EVENT);
    return { status: 'success', message: 'Report submitted. Our team will review it shortly.' };
  }

}
