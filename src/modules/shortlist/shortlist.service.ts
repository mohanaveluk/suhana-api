import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Match } from '../user/entity';
import { toSafeUser } from 'src/shared/utils/safe-user.util';

/**
 * Shapes a match row before it is returned. `Match` loads both users eagerly, and
 * these endpoints used to send them as stored: password hash, email, mobile,
 * verification code, temp_guid and address of the other member (and of the
 * caller). Both users now go through `toSafeUser`; the row keeps its shape.
 */
export function toShortlistResponse<T extends Match | null | undefined>(match: T): T {
  if (!match) return match;
  return { ...match, user: toSafeUser(match.user), matchedUser: toSafeUser(match.matchedUser) } as T;
}

@Injectable()
export class ShortlistService {
  constructor(
    @InjectRepository(Match) private readonly matchRepo: Repository<Match>,
  ) {}

  async getShortlisted(userId: string) {
    return this.listByStatus(userId, 'shortlisted');
  }

  async getInterested(userId: string) {
    return this.listByStatus(userId, 'interested');
  }

  async getConnected(userId: string) {
    return this.listByStatus(userId, 'connected');
  }

  async shortlistUser(userId: string, matchedUserId: string) {
    const match = await this.matchRepo.findOne({
      where: { userId, matchedUserId },
      relations: ['matchedUser', 'matchedUser.profile', 'matchedUser.profile.photos'],
    });
    if (!match) {
      // If no existing match, create a new one with 'shortlisted' status
      const newMatch = this.matchRepo.create({
        userId: userId, // This should be set to the current user's ID in a real implementation
        matchedUserId: matchedUserId,
        matchPercentage: 0,
        status: 'shortlisted',
        currentStep: 1,
      });
      return toShortlistResponse(await this.matchRepo.save(newMatch));
    }
    match.status = 'shortlisted';
    match.currentStep = Math.max(match.currentStep, 1);
    return toShortlistResponse(await this.matchRepo.save(match));
  }

  async deShortlistUser(userId: string, matchedUserId: string) {
    const match = await this.matchRepo.findOne({
      where: { userId, matchedUserId },
      relations: ['matchedUser', 'matchedUser.profile', 'matchedUser.profile.photos'],
    });
    if (!match) throw new NotFoundException('Match not found');
    match.status = 'suggested';
    match.currentStep = 0;
    return toShortlistResponse(await this.matchRepo.save(match));
  }

  async shortlist(matchId: string, userId: string) {
    return this.updateMatchStatus(matchId, userId, 'shortlisted');
  }

  async expressInterest(matchId: string, userId: string) {
    return this.updateMatchStatus(matchId, userId, 'interested');
  }

  async connect(matchId: string, userId: string) {
    return this.updateMatchStatus(matchId, userId, 'connected');
  }

  async skip(matchId: string, userId: string) {
    return this.updateMatchStatus(matchId, userId, 'skipped');
  }

  async reconsider(matchId: string, userId: string) {
    return this.updateMatchStatus(matchId, userId, 'reconsidered');
  }

  async resetToSuggested(matchId: string, userId: string) {
    return this.updateMatchStatus(matchId, userId, 'suggested');
  }

  private async listByStatus(userId: string, status: string) {
    const rows = await this.matchRepo.find({
      where: { userId, status },
      relations: ['matchedUser', 'matchedUser.profile', 'matchedUser.profile.photos'],
      order: { suggestedAt: 'DESC' },
    });
    return rows.map((row) => toShortlistResponse(row));
  }

  /** Only the member who owns the match row may change it; anyone else gets the same 404 as an unknown id. */
  private async updateMatchStatus(matchId: string, userId: string, status: string) {
    const match = await this.matchRepo.findOne({
      where: { id: matchId, userId },
      relations: ['matchedUser', 'matchedUser.profile', 'matchedUser.profile.photos'],
    });
    if (!match) throw new NotFoundException('Match not found');

    match.status = status;
    if (status === 'shortlisted') match.currentStep = Math.max(match.currentStep, 1);
    if (status === 'interested') match.currentStep = Math.max(match.currentStep, 2);
    if (status === 'connected') match.currentStep = 3;
    if (status === 'suggested') match.currentStep = 0;

    return toShortlistResponse(await this.matchRepo.save(match));
  }
}
