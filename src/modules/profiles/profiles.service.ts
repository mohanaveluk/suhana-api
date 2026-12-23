import { resolveUserZone, wallClockAfterMinutes } from 'src/shared/utils/user-time.util';
import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Like } from 'typeorm';

import { UpdateProfileDto, SearchProfilesDto } from './dto/profile.dto';
import { Profile, ProfilePhoto, User } from '../user/entity';
import { CloudStorageService } from 'src/common/services/cloud-storage.service';
import { url } from 'inspector/promises';
import { LookupService } from '../lookup/lookup.service';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { EmailService } from 'src/shared/email/email.service';
import { verifyEmailTemplate } from 'src/shared/email/templates/verify-email-template';
import { ShareProfileDto } from './dto/share-profile.dto';
import { EmailType } from '../email-history/entity/email-history.entity';
import { AuditEmitter } from '../audit/audit.emitter';
import { AuditEventType } from '../audit/enums/audit-event-type.enum';
import { AuditEntityType } from '../audit/enums/audit-entity-type.enum';
import { VoiceUploadService } from '../media/voice-upload.service';
import { VideoUploadService } from '../media/video-upload.service';
import { DateService } from 'src/shared/services/date.service';
import { shareProfileEmailTemplate, ShareProfileParams } from 'src/shared/email/templates/share-profile.email.template';
import { PersonalityService } from '../personality/personality.service';
import { MASKED_MOBILE, toSafeUser, UserAudience } from 'src/shared/utils/safe-user.util';
import { isBlockedBetween, notBlockedWithViewerSql } from 'src/shared/utils/member-blocks.util';
import { shareMediaProfileEmailTemplateV2, shareProfileEmailTemplateV2, ShareProfileV2Params } from 'src/shared/email/templates/share-profilev2.email.template';
import { assertCleanText } from 'src/shared/moderation/text-filter';


@Injectable()
export class ProfilesService {
  constructor(
    @InjectRepository(Profile) private readonly profileRepo: Repository<Profile>,
    @InjectRepository(ProfilePhoto) private readonly photoRepo: Repository<ProfilePhoto>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private cloudStorageService: CloudStorageService,
    private lookupService: LookupService,
    private emailService: EmailService,
    private logger: CustomLoggerService,
    private auditEmitter: AuditEmitter,
    private voiceUploadService: VoiceUploadService,
    private dateService: DateService,
    private personalityService: PersonalityService,
    private videoUploadService: VideoUploadService,
  ) {}

  // Scalar profile fields worth tracking for the audit trail / change detection.
  private snapshotProfile(profile: Profile): Record<string, any> {
    return {
      firstName: profile.firstName,
      lastName: profile.lastName,
      age: profile.age,
      dateOfBirth: profile.dateOfBirth,
      religion: profile.religion,
      caste: profile.caste,
      motherTongue: profile.motherTongue,
      maritalStatus: profile.maritalStatus,
      city: profile.city,
      state: profile.state,
      country: profile.country,
      willingToRelocate: profile.willingToRelocate,
      educationLevel: profile.educationLevel,
      educationField: profile.educationField,
      institution: profile.institution,
      occupationTitle: profile.occupationTitle,
      company: profile.company,
      annualIncome: profile.annualIncome,
      workingStatus: profile.workingStatus,
      height: profile.height,
      weight: profile.weight,
      fatherOccupation: profile.fatherOccupation,
      motherOccupation: profile.motherOccupation,
      siblings: profile.siblings,
      familyValues: profile.familyValues,
      addressLine1: profile.addressLine1,
      addressLine2: profile.addressLine2,
      fatherName: profile.fatherName,
      motherName: profile.motherName,
      brothers: profile.brothers,
      sisters: profile.sisters,
      aboutMe: profile.aboutMe,
      voiceIntroductionUrl: profile.voiceIntroductionUrl,
      // Tracked so a document swap is visible in the audit diff — MatchesService
      // listens for exactly this field to invalidate cached AI horoscope reports.
      horoscopeDocUrl: profile.horoscopeDocUrl,
      // The other inputs of the AI horoscope report. MatchesService invalidates the
      // member's cached reports when any of them changes (HOROSCOPE_REPORT_INPUTS).
      gender: profile.gender,
      horoscopeDateOfBirth: profile.horoscope?.dateOfBirth ?? null,
      timeOfBirth: profile.horoscope?.timeOfBirth ?? null,
      placeOfBirth: profile.horoscope?.placeOfBirth ?? null,
      rashi: profile.horoscope?.rashi ?? null,
      nakshatra: profile.horoscope?.nakshatra ?? null,
      manglikStatus: profile.horoscope?.manglikStatus ?? null,
    };
  }

  /** Page-size caps, enforced here because the client-sent `limit` can't be trusted. */
  static readonly GUEST_RESULT_LIMIT = 20;
  static readonly MEMBER_MAX_LIMIT = 50;
  // SearchProfilesDto already rejects limit > 50 with a 400; kept equal so the two can't drift silently.
  static readonly ADMIN_MAX_LIMIT = 50;

  /**
   * `viewer` comes from the verified token (OptionalJwtAuthGuard), never from the query.
   * The `isAuthenticated` query flag the web client still sends is ignored.
   */
  async findAll(search: SearchProfilesDto, viewer: { id?: string; isAdmin?: boolean } = {}) {
    const isAuthenticated = !!viewer.id;
    const isAdmin = isAuthenticated && !!viewer.isAdmin;
    const maxLimit = isAdmin
      ? ProfilesService.ADMIN_MAX_LIMIT
      : isAuthenticated ? ProfilesService.MEMBER_MAX_LIMIT : ProfilesService.GUEST_RESULT_LIMIT;
    // Guests only ever see the first page, mirroring the web's guest result cap.
    const page = isAuthenticated ? Math.max(1, Math.floor(Number(search.page) || 1)) : 1;
    const limit = Math.min(Math.max(1, Math.floor(Number(search.limit) || 20)), maxLimit);
    const skip = (page - 1) * limit;

    const qb = this.profileRepo.createQueryBuilder('p')
      .leftJoinAndSelect('p.photos', 'photos')
      .leftJoinAndSelect('p.user', 'u')
    //.where('p.status = :status', { status: 'active' });

    // Status filter
    // Only admins may list non-active (inactive, hidden, unsearchable) profiles.
    const queryStatus = isAdmin ? (search.status?.trim() || 'active') : 'active';

    if (queryStatus === 'all') {
      qb.where('1 = 1');
    } else {
      qb.where('p.status = :status', { status: queryStatus })
        .andWhere('u.is_active = :isActive', { isActive: 1, })
        .andWhere('p.is_searchable = :isSearchable', { isSearchable: 1 })
        //.andWhere('photos.isActive = :isActive', { isActive: 1 });
    }      

    // Members either side has blocked never appear in each other's results.
    if (viewer.id && !isAdmin) {
      qb.andWhere(notBlockedWithViewerSql('u.id'), { blockViewerId: viewer.id });
    }

    if (search.gender) qb.andWhere('p.gender = :gender', { gender: search.gender });
    if (search.religion) {
      const religions = search.religion.split(',').map((r) => r.trim()).filter(Boolean);
      qb.andWhere('p.religion IN (:...religions)', { religions });
    }
    if (search.city){
      const locations = search.city.split(',').map((r) => r.trim()).filter(Boolean);
      qb.andWhere('p.city IN (:...locations)', { locations });
    }
    if (search.educationLevel){
      const educationLevels = search.educationLevel.split(',').map((r) => r.trim()).filter(Boolean);
      qb.andWhere('p.educationLevel IN (:...educationLevels)', { educationLevels });
    }
    if (search.occupation){
      const occupations = search.occupation.split(',').map((r) => r.trim()).filter(Boolean);
      qb.andWhere('p.occupationTitle IN (:...occupations)', { occupations });
    }        
    if (search.ageMin) qb.andWhere('p.age >= :ageMin', { ageMin: search.ageMin });
    if (search.ageMax) qb.andWhere('p.age <= :ageMax', { ageMax: search.ageMax });
    if (search.query) {
      qb.andWhere('(p.firstName LIKE :q OR p.lastName LIKE :q OR p.city LIKE :q OR p.occupationTitle LIKE :q OR p.educationLevel LIKE :q OR p.religion LIKE :q OR p.gender LIKE :q)', {
        q: `%${search.query}%`,
      });
    }
    qb.addOrderBy('p.createdAt', 'DESC')
    qb.addOrderBy('photos.isPrimary', 'DESC')

    const [data, total] = await qb.skip(skip).take(limit).getManyAndCount();

    data.forEach(profile => {
      if (profile.photos?.length > 0) {
        profile.photos = profile.photos.filter(
          photo => photo.isActive === 1
        );
      }
    });    

    const profiles = isAuthenticated
      ? await this.withPersonalityTypes(data, data.map((p) => this.toProfileResponse(p, isAdmin ? 'admin' : 'public')))
      : data.map((p) => this.toUAProfileResponse(p));

    return {
      profiles,
      total,
      page,
      limit,
      totalPages: isAuthenticated ? Math.ceil(total / limit) : Math.min(1, Math.ceil(total / limit)),
    };
  }



  /**
   * Adds `personalityType` (e.g. 'INFJ', or null) to each list item with one
   * batched lookup. Best-effort: a failure leaves the results untouched rather
   * than failing the search. Members-only, like the personality endpoints.
   */
  private async withPersonalityTypes<T extends object>(
    source: Profile[],
    responses: T[],
  ): Promise<(T & { personalityType: string | null })[]> {
    let types = new Map<string, string>();
    try {
      types = await this.personalityService.getPersonalityTypes(source.map((p) => p.id));
    } catch (err) {
      this.logger.error(
        `Personality types lookup failed for search results: ${err instanceof Error ? err.message : String(err)}`,
        ProfilesService.name,
      );
    }
    return responses.map((r, i) => ({ ...r, personalityType: types.get(source[i].id) ?? null }));
  }

  private async assertNotBlocked(profile: Profile, viewerId?: string): Promise<void> {
    const accountId = profile.user?.id;
    if (viewerId && accountId && (await isBlockedBetween(this.profileRepo.manager, viewerId, accountId))) {
      throw new NotFoundException('Profile not found');
    }
  }

  /** [viewerId]: the signed-in caller, if any. Members either side has blocked get the same 404 as an unknown id. */
  async findById(id: string, viewerId?: string) {
    const profile = await this.profileRepo.findOne({
      where: { id, user: {is_active: 1} },
      relations: ['photos', 'user'],
    });
    if (!profile) throw new NotFoundException('Profile not found');
    await this.assertNotBlocked(profile, viewerId);

    if (profile?.photos?.length) {
      // Was `photo.isActive = 1` (assignment), which kept deleted photos and marked them active.
      profile.photos = profile.photos.filter(photo => photo.isActive === 1);
      profile.photos.sort(
        (a, b) => Number(b.isPrimary) - Number(a.isPrimary)
      );
    }
    return this.toProfileResponse(profile);
  }

  async findByCode(id: string, viewerId?: string) {
    const profile = await this.profileRepo.findOne({
      where: { profileCode: id , user: {is_active: 1} },
      relations: ['photos', 'user'],
    });
    if (!profile) throw new NotFoundException('Profile not found');
    await this.assertNotBlocked(profile, viewerId);
    if (profile?.photos?.length) {
      profile.photos = profile.photos.filter(photo => photo.isActive === 1);
      profile.photos.sort(
        (a, b) => Number(b.isPrimary) - Number(a.isPrimary)
      );
    }
    return this.toProfileResponse(profile);
  }

  async findByUserId(userId: string) {
    const user = await this.userRepo.findOne({
      where: { id: userId, is_active: 1 },
      relations: ['profile', 'profile.photos'],
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (!user?.profile) throw new NotFoundException('Profile not found');
    if (user?.profile?.photos?.length) {
      user.profile.photos = user.profile.photos.filter(
        photo => photo.isActive === 1,
      );      
      user.profile.photos.sort(
        (a, b) => Number(b.isPrimary) - Number(a.isPrimary)
      );
    }
    return this.toUserProfileResponse(user);
  }

  async findByEmailId(email: string) {
    const user = await this.userRepo.findOne({
      where: { email: email, is_active: 1 },
      relations: ['profile', 'profile.photos'],
    });
    if (!user?.profile) throw new NotFoundException('Profile not found');
    
    if (user?.profile?.photos?.length) {
      user.profile.photos = user.profile.photos.filter(
        photo => photo.isActive === 1,
      );         
      user.profile.photos.sort(
        (a, b) => Number(b.isPrimary) - Number(a.isPrimary)
      );
    }
    return this.toUserProfileResponse(user);
  }

  
  async findNewUserByEmailId(email: string) {
    const user = await this.userRepo.findOne({
      where: { email: email },
      relations: ['profile', 'profile.photos'],
    });
    if (!user?.profile) throw new NotFoundException('Profile not found');
    
    if (user?.profile?.photos?.length) {
      user.profile.photos = user.profile.photos.filter(
        photo => photo.isActive === 1,
      );         
      user.profile.photos.sort(
        (a, b) => Number(b.isPrimary) - Number(a.isPrimary)
      );
    }
    return this.toUserProfileResponse(user);
  }

  async updateNew(domain: string, dto: UpdateProfileDto) {
    console.log(JSON.stringify(dto));
    this.logger.debug(`Updating new user information ${dto.userId}`);
    const user = await this.userRepo.findOne({
      where: {id: dto.userId, is_email_verified: false, temp_guid: dto.tempGuid}
    });
    if (!user) throw new NotFoundException('User not found');
    const response = await this.update(user.id, domain, dto);
    return response;
  }

  /** Everything a member types that others can read. */
  private assertCleanProfile(dto: UpdateProfileDto): void {
    const typed = dto as any;
    assertCleanText({
      'your name': [dto.firstName, dto.lastName],
      'About me': dto.aboutMe,
      'your education details': [dto.education?.level, dto.education?.field, dto.education?.institution],
      'your work details': [dto.occupation?.title, dto.occupation?.company],
      'your location': [
        dto.location?.city, dto.location?.state, dto.location?.country, dto.location?.addressLine1, dto.location?.addressLine2,
      ],
      'your family details': [
        dto.familyDetails?.fatherName, dto.familyDetails?.motherName, dto.familyDetails?.fatherOccupation,
        dto.familyDetails?.motherOccupation, dto.familyDetails?.brothers, dto.familyDetails?.sisters,
        dto.familyDetails?.familyValues, dto.familyDetails?.familyPreferenceNote,
      ],
      'your interests and preferences': [typed.interests, typed.lifestyleHabits, typed.partnerExpectations].flat(),
      'your community details': [dto.religion, dto.caste, dto.motherTongue],
    });
  }

  async update(userId: string, domain: string, dto: UpdateProfileDto) {
    this.assertCleanProfile(dto);
    try {
      const user = await this.userRepo.findOne({
        where: { id: userId, temp_guid: dto.tempGuid},
        relations: ['profile', 'profile.photos'],
      });
      if (!user?.profile) throw new NotFoundException('Profile not found');

      // Snapshot the pre-update state for audit change detection (before any mutation).
      const oldSnapshot = this.snapshotProfile(user.profile);

      // Photos are managed via dedicated endpoints (uploadProfileImage/addPhoto/deletePhoto).
      // Never let the profile update touch the eagerly-loaded `photos` collection: because the
      // relation is { cascade: true }, overwriting it with the DTO's (often empty) `photos`
      // makes TypeORM treat the existing rows as orphans and nullify their `profileId`.
      const { photos, ...profileData } = dto as any;
      Object.assign(user.profile, profileData);
      user.profile.firstName = user.first_name = dto.firstName || user.profile.firstName;
      user.profile.lastName = user.last_name = dto.lastName || user.profile.lastName;
      user.profile.age = dto.age || user.profile.age;
      user.profile.dateOfBirth = dto.dateOfBirth ? new Date(dto.dateOfBirth) : user.profile.dateOfBirth;
      user.profile.educationField = dto.education?.field || user.profile.educationField;
      user.profile.educationLevel = dto.education?.level || user.profile.educationLevel;
      user.profile.institution = dto.education?.institution || user.profile.institution;
      user.profile.occupationTitle = dto.occupation?.title || user.profile.occupationTitle;
      user.profile.company = dto.occupation?.company || user.profile.company;
      user.profile.annualIncome = dto.occupation?.annualIncome || user.profile.annualIncome;
      user.profile.workingStatus = dto.occupation?.workingStatus || user.profile.workingStatus;
      user.profile.city = dto.location?.city || user.profile.city;
      user.profile.state = dto.location?.state || user.profile.state;
      user.profile.country = dto.location?.country || user.profile.country;
      user.profile.willingToRelocate = dto.location?.willingToRelocate ?? user.profile.willingToRelocate;
      // Optional free-text fields: an explicit empty string clears the value, undefined leaves it untouched.
      user.profile.addressLine1 = this.optionalText(dto.location?.addressLine1, user.profile.addressLine1);
      user.profile.addressLine2 = this.optionalText(dto.location?.addressLine2, user.profile.addressLine2);
      user.profile.fatherName = this.optionalText(dto.familyDetails?.fatherName, user.profile.fatherName);
      user.profile.motherName = this.optionalText(dto.familyDetails?.motherName, user.profile.motherName);
      user.profile.brothers = this.optionalText(dto.familyDetails?.brothers, user.profile.brothers);
      user.profile.sisters = this.optionalText(dto.familyDetails?.sisters, user.profile.sisters);
      user.profile.height = dto.height || user.profile.height;
      user.profile.weight = dto.weight || user.profile.weight;
      user.profile.preferences.ageRange.min = dto.preferences?.ageRange?.min || user.profile.preferences.ageRange.min;
      user.profile.preferences.ageRange.max = dto.preferences?.ageRange?.max || user.profile.preferences.ageRange.max;
      user.profile.fatherOccupation = dto.familyDetails?.fatherOccupation || user.profile.fatherOccupation;
      user.profile.motherOccupation = dto.familyDetails?.motherOccupation || user.profile.motherOccupation;
      user.profile.siblings = dto.familyDetails?.siblings || user.profile.siblings;
      user.profile.familyValues = dto.familyDetails?.familyValues || user.profile.familyValues;
      user.profile.familyPreferenceNote = dto.familyDetails?.familyPreferenceNote || user.profile.familyPreferenceNote;
      user.profile.familyType = dto.familyDetails?.familyType;

      user.profile.horoscope = {
        dateOfBirth: dto.horoscope?.dateOfBirth ? new Date(dto.horoscope.dateOfBirth) : user.profile.horoscope?.dateOfBirth,
        timeOfBirth: dto.horoscope?.timeOfBirth || user.profile.horoscope?.timeOfBirth,
        placeOfBirth: dto.horoscope?.placeOfBirth || user.profile.horoscope?.placeOfBirth,
        rashi: dto.horoscope?.rashi || user.profile.horoscope?.rashi,
        nakshatra: dto.horoscope?.nakshatra || user.profile.horoscope?.nakshatra,
        lagna: this.optionalText(dto.horoscope?.lagna, user.profile.horoscope?.lagna),
        tossing: this.optionalText(dto.horoscope?.tossing, user.profile.horoscope?.tossing),
        manglikStatus: dto.horoscope?.manglikStatus || user.profile.horoscope?.manglikStatus,
        documentUrl: dto.horoscope?.documentUrl || user.profile.horoscope?.documentUrl,
      };
      //update UTC datetime for last updated and verification code expiry
      user.last_active = new Date();
      user.updated_at = new Date(await this.dateService.getCurrentDateTime());

      user.updated_at_utc = new Date(await this.dateService.getCurrentDateTimeInUTC());
      // Stored as wall-clock time in the user's own timezone (see shared/utils/user-time.util.ts).
      user.timezone = resolveUserZone(user.timezone);
      user.verification_code_expiry = wallClockAfterMinutes(15, user.timezone) as unknown as Date;
      user.profile.horoscopeDocUrl = dto.horoscope?.documentUrl || user.profile.horoscopeDocUrl;

      // Voice introduction: only changed when the key is actually present, so an
      // ordinary profile edit never wipes it. An explicit null clears it.
      //
      // Assigned in both branches on purpose: the Object.assign above copies the
      // DTO's `undefined` over the loaded value, and leaving it undefined would
      // show up as a spurious change in the audit diff below.
      user.profile.voiceIntroductionUrl =
        dto.voiceIntroductionUrl !== undefined
          ? (dto.voiceIntroductionUrl || null)
          : (oldSnapshot.voiceIntroductionUrl ?? null);
      // user.profile.photos.forEach((photo) => {
      //   const updatedPhoto = dto.photos?.find((p) => p.id === photo.id);
      //   if (updatedPhoto) {
      //     photo.profileId = user.profile.id;
      //   }
      // });
      user.profile.profileCompleteness = this.calculateCompleteness(user.profile);
      const userSaved = await this.userRepo.save(user);
      const saved = await this.profileRepo.save(user.profile);

      // Emit a domain audit event. The listener derives changed_fields from the
      // old/new snapshots and persists asynchronously — this never blocks or
      // fails the update.
      const newSnapshot = this.snapshotProfile(saved);
      const changed = Object.keys(newSnapshot).filter(
        (k) => JSON.stringify(newSnapshot[k]) !== JSON.stringify(oldSnapshot[k]),
      );
      if (changed.length) {
        this.auditEmitter.emit({
          eventType: AuditEventType.PROFILE_UPDATED,
          entityType: AuditEntityType.PROFILE,
          entityId: saved.id,
          userId,
          profileId: saved.id,
          oldValue: oldSnapshot,
          newValue: newSnapshot,
          description: 'Profile metadata updated',
        });
      }

      // Auto-capture unique city and occupation values for dropdown lookups
      await Promise.all([
        this.lookupService.upsertCity(saved.city),
        this.lookupService.upsertEducation(saved.educationLevel),
        this.lookupService.upsertOccupation(saved.occupationTitle),
      ]);

      // if dto.photos && dto.photos.length > 0, call the this.addPhoto for length of the photos array
      if (dto.photos && dto.photos.length > 0) {
        const existingPhoto = await this.photoRepo.find({ where: { profile: { id: user.profile.id } } });
        if (existingPhoto) {
          existingPhoto.forEach((photo) => {
            photo.isActive = 0;
          });
          await this.photoRepo.save(existingPhoto);
        }
        await Promise.all(dto.photos.map((photo) => this.addPhoto(userId, photo.url, photo.variants, photo.isPrimary)));
      }

      // if (dto.photos && dto.photos.length > 0) {
      //   await this.addPhoto(userId, dto.photos?.[0]?.url, dto.photos?.[0]?.variants, dto.photos?.[0]?.isPrimary);
      // }

      if (!userSaved.is_email_verified) {
        this.logger.debug(`Yet to verify email id: ${userSaved.email}`);
        //Send verification email
        this.logger.debug('Sending email...');
        const userFirstName = userSaved.first_name ? (userSaved.first_name === "" || userSaved.first_name === 'unknown' ? "User" : userSaved.first_name) : "User";

        await this.emailService.sendEmail({
          to: user.email,
          subject: 'Aurora - Verify Your Email Address',
          html: verifyEmailTemplate(user.verification_code, user.id, userFirstName, domain),
          history: {
            emailType: EmailType.EMAIL_VERIFICATION,
            fromUserId: user.id,
            toUserId: user.id,
            createdBy: user.id
          }
        });
        this.logger.debug('Email has been sent');
      }

      return this.toProfileResponse(saved, 'owner');
      
    } catch (err) {
      this.logger.debug(err as string);
      throw err;
    }
  }

  async addPhoto(userId: string, url: string, variants: any,  isPrimary = false) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['profile'],
    });
    if (!user?.profile) throw new NotFoundException('Profile not found');

    // const existingPhoto = await this.photoRepo.findOne({ where: { profile: { id: user.profile.id } } });
    // //const existingPhoto = await this.photoRepo.findOne({ where: { url, profile: { id: user.profile.id } } });
    // if (existingPhoto) {
    //   // existingPhoto.url = url;
    //   // existingPhoto.variants = { ...existingPhoto.variants, originalUrl: url };
    //   // existingPhoto.isPrimary = isPrimary;
    //   existingPhoto.isActive = 0;
    //   await this.photoRepo.save(existingPhoto);
    // }
    
    const photo = this.photoRepo.create({ url, variants, isPrimary, profile: user.profile });
    return this.photoRepo.save(photo);
  }

  
  async uploadProfileImage(userGuid: string, file: Express.Multer.File, isPrimary = false): Promise<{ message: string; imageUrl: string, profileId: string }> {
    try {
      const user = await this.userRepo.findOne({
        where: { id: userGuid },
        relations: ['profile'],
      });

      if (!user) {
        if (!user?.profile) throw new NotFoundException('Profile not found');
      }

      //const imageUrl = await this.storageService.uploadFile(file);
      const folder = `matrimony/gallery/${user?.profile.id}`;
      const imageUrl = await this.cloudStorageService.uploadFile(file, folder);
      
      // const photo = this.photoRepo.create({ url: imageUrl, isPrimary, profile: user.profile });
      // await this.photoRepo.save(photo);

      return {
        message: 'Profile image uploaded successfully',
        imageUrl,
        profileId: user?.profile.id
      };
    } catch (error) {
      throw error;
    }
  }

  async uploadHoroscopeDocument(userId: string, file: Express.Multer.File): Promise<{ message: string; url: string }> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['profile'],
    });
    if (!user?.profile) throw new NotFoundException('Profile not found');

    await this.cloudStorageService.isFileValid(file);

    const folder = `matrimony/horoscope/${user.profile.id}`;
    const url = await this.cloudStorageService.uploadFile(file, folder);

    return { message: 'Horoscope document uploaded successfully', url };
  }

  async shareProfile(userId: string, dto: ShareProfileDto, domain: string): Promise<{ message: string; data?: string }> {
    const user = await this.userRepo.findOne({ where: { id: userId }});
    if (!user) throw new NotFoundException('User not found');
    const profile = await this.profileRepo.findOne({ where: [{ id: dto.profileId  }, {profileCode: dto.profileCode}]  });
    if (!profile) throw new NotFoundException('Profile not found');

    const profileInfo = this.buildSharedProfileInfo(profile);
    const profileInfoV2 = this.buildSharedProfileV2Info(profile);

    const senderName = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'A Aurora member';
    const subject = dto.subject ?? `${senderName} wants to share a profile with you on Aurora Matrimony`;
    const html = shareProfileEmailTemplateV2({
      senderName,
      receiverName: dto.receiverName,
      profileUrl: dto.shareUrl,
      subject: dto.subject,
      body: dto.body,
      domain,
      posterImageUrl: this.safePosterUrl(dto.posterImageUrl),
      profile: profileInfoV2,
    });

    if (dto.preview) {
      return { data: html, message: 'Profile preview generated successfully' };
    }

    await this.emailService.sendEmail({ to: dto.toEmail, subject, html });
    return { message: 'Profile shared successfully' };
  }

  async shareMediaProfile(userId: string, dto: ShareProfileDto, domain: string): Promise<{ message: string; data?: string }> {
    const user = await this.userRepo.findOne({ where: { id: userId }});
    if (!user) throw new NotFoundException('User not found');
    const profile = await this.profileRepo.findOne({ where: [{ id: dto.profileId  }, {profileCode: dto.profileCode}]  });
    if (!profile) throw new NotFoundException('Profile not found');

    const profileInfoV2 = this.buildSharedProfileV2Info(profile);

    const senderName = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'A Aurora member';
    const subject = dto.subject ?? `${senderName} wants to share a profile with you on Aurora Matrimony`;
    const html = shareMediaProfileEmailTemplateV2({
      senderName,
      receiverName: dto.receiverName,
      profileUrl: dto.shareUrl,
      subject: dto.subject,
      body: dto.body,
      domain,
      posterImageUrl: this.safePosterUrl(dto.posterImageUrl),
      profile: profileInfoV2,
    });

    if (dto.preview) {
      return { data: html, message: 'Profile preview generated successfully' };
    }

    await this.emailService.sendEmail({ to: dto.toEmail, subject, html });
    return { message: 'Profile shared successfully' };
  }

  /**
   * Maps a stored Profile onto the shape shareProfileEmailTemplate expects.
   * Every field but `name` is optional — the template hides empty rows and drops
   * whole sections (Horoscope, Family) when they have nothing to show, so
   * `undefined` is the right value for anything the member hasn't filled in.
   */
  private buildSharedProfileInfo(profile: Profile): ShareProfileParams['profile'] {
    const fullName =
      [profile.firstName, profile.lastName].filter(Boolean).join(' ') || 'A Suhana member';

    // Primary active photo, falling back to the first active one.
    const activePhotos = (profile.photos ?? []).filter((ph) => Number(ph.isActive) === 1);
    const primaryPhoto = activePhotos.find((ph) => ph.isPrimary) ?? activePhotos[0];

    const location = [profile.city, profile.state].filter(Boolean).join(', ');
    const education = [profile.educationLevel, profile.educationField].filter(Boolean).join(', ');

    const siblingCount = profile.siblings;
    const siblings =
      siblingCount === null || siblingCount === undefined
        ? undefined
        : `${siblingCount} sibling${Number(siblingCount) === 1 ? '' : 's'}`;

    const horoscope = profile.horoscope ?? {};

    return {
      photoUrl: primaryPhoto?.variants?.displayUrl ?? primaryPhoto?.url ?? undefined,
      name: fullName,
      dateOfBirth: this.formatShareDate(profile.dateOfBirth),
      profileId: profile.profileCode ?? undefined,
      gender: profile.gender ?? undefined,      
      age: profile.age ?? undefined,
      height: profile.height ?? undefined,
      religion: profile.religion ?? undefined,
      caste: profile.caste ?? undefined,
      occupation: profile.occupationTitle ?? undefined,
      annualIncome: profile.annualIncome ?? undefined,
      education: education || undefined,
      motherTongue: profile.motherTongue ?? undefined,
      city: location || undefined,
      country: profile.country ?? undefined,
      willingToRelocate: profile.willingToRelocate ? 'Yes' : 'No',
      about: profile.aboutMe ?? undefined,

      // Horoscope — section auto-hides if all three are undefined.
      rasi: horoscope.rashi ?? undefined,
      nakshatra: horoscope.nakshatra ?? undefined,
      lagna: horoscope.lagna ?? undefined,
      tossing: horoscope.tossing ?? undefined,
      manglik: horoscope.manglikStatus ?? undefined,

      // Family — section auto-hides if all four are undefined.
      fatherOccupation: profile.fatherOccupation ?? undefined,
      motherOccupation: profile.motherOccupation ?? undefined,
      siblings,
      familyType: profile.familyType ?? undefined,
      familyNote: profile.familyPreferenceNote ?? undefined,
      
      // ── Partner preferences
      preferenceAge: profile.preferences?.ageRange.min.toString() ?? "",
      preferenceReligion: profile.preferences?.religions?.join(', ') ?? "",
      preferenceEducation: profile.preferences?.education?.join(', ') ?? "",
      preferenceNote: profile.familyPreferenceNote ?? undefined,
      preferenceFamilyType: profile.preferences?.familyType ?? undefined,      
    };
  }

  /**
   * Maps a stored Profile onto the shape shareProfileEmailTemplate expects.
   * Every field but `name` is optional — the template hides empty rows and drops
   * whole sections (Horoscope, Family) when they have nothing to show, so
   * `undefined` is the right value for anything the member hasn't filled in.
   */
  private buildSharedProfileV2Info(profile: Profile): ShareProfileV2Params['profile'] {
    const fullName =
      [profile.firstName, profile.lastName].filter(Boolean).join(' ') || 'A Suhana member';

    // Primary active photo, falling back to the first active one.
    const activePhotos = (profile.photos ?? []).filter((ph) => Number(ph.isActive) === 1);
    const primaryPhoto = activePhotos.find((ph) => ph.isPrimary) ?? activePhotos[0];

    const location = [profile.city, profile.state].filter(Boolean).join(', ');
    const education = [profile.educationLevel, profile.educationField].filter(Boolean).join(', ');

    const siblingCount = profile.siblings;
    const siblings =
      siblingCount === null || siblingCount === undefined
        ? undefined
        : `${siblingCount} sibling${Number(siblingCount) === 1 ? '' : 's'}`;

    const horoscope = profile.horoscope ?? {};

    return {
      photoUrl: primaryPhoto?.variants?.displayUrl ?? primaryPhoto?.url ?? undefined,
      name: fullName,
      dateOfBirth: this.formatShareDate(profile.dateOfBirth),
      profileId: profile.profileCode ?? undefined,
      gender: profile.gender ?? undefined,
      age: profile.age ?? undefined,
      height: profile.height ?? undefined,
      religion: profile.religion ?? undefined,
      caste: profile.caste ?? undefined,
      occupation: profile.occupationTitle ?? undefined,
      annualIncome: profile.annualIncome ?? undefined,
      education: education || undefined,
      motherTongue: profile.motherTongue ?? undefined,
      city: location || undefined,
      country: profile.country ?? undefined,
      willingToRelocate: profile.willingToRelocate ? 'Yes' : 'No',
      about: profile.aboutMe ?? undefined,

 
      // Horoscope — section auto-hides if all three are undefined.
      rasi: horoscope.rashi ?? undefined,
      nakshatra: horoscope.nakshatra ?? undefined,
      lagna: horoscope.lagna ?? undefined,
      tossing: horoscope.tossing ?? undefined,
      manglik: horoscope.manglikStatus ?? undefined,

      // Family — section auto-hides if all four are undefined.
      fatherOccupation: profile.fatherOccupation ?? undefined,
      motherOccupation: profile.motherOccupation ?? undefined,
      siblings,
      familyType: profile.familyType ?? undefined,
      familyNote: profile.familyPreferenceNote ?? undefined,
      
      // ── Partner preferences
      preferenceAge: profile.preferences?.ageRange.min.toString() ?? "",
      preferenceReligion: profile.preferences?.religions?.join(', ') ?? "",
      preferenceEducation: profile.preferences?.education?.join(', ') ?? "",
      preferenceNote: profile.familyPreferenceNote ?? undefined,
      preferenceFamilyType: profile.preferences?.familyType ?? undefined,
    };
  }

  /** "1993-09-21" | Date -> "21 Sep 1993". UTC-based so a date-only column never shifts a day. */
  private formatShareDate(value?: Date | string | null): string | undefined {
    if (!value) return undefined;
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return undefined;
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];
    return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }

async shareProfileByGuest(userId: string, dto: ShareProfileDto, domain: string): Promise<{ message: string; data?: string }> {
  
    const profile = await this.profileRepo.findOne({ where: [{ id: dto.profileId  }, {profileCode: dto.profileCode}]  });
    if (!profile) throw new NotFoundException('Profile not found');

    const profileInfo = this.buildSharedProfileInfo(profile);
    const profileInfoV2 = this.buildSharedProfileV2Info(profile);

    const senderName = userId;
    const subject = dto.subject ?? `${senderName} wants to share a profile with you on Aurora Matrimony`;
    const html = shareProfileEmailTemplateV2({
      senderName,
      receiverName: dto.receiverName,
      profileUrl: dto.shareUrl,
      subject: dto.subject,
      body: dto.body,
      domain,
      posterImageUrl: this.safePosterUrl(dto.posterImageUrl),
      profile: profileInfoV2
    });

    if (dto.preview) {
      return { data: html, message: 'Profile preview generated successfully' };
    }
    
    await this.emailService.sendEmail({ to: dto.toEmail, subject, html });
    return { message: 'Profile shared successfully' };
  }

  /** Only accept poster images we stored ourselves under social-media/ — never an arbitrary caller-supplied URL. */
  private safePosterUrl(url?: string): string | undefined {
    return this.cloudStorageService.isOwnUrlUnder(url, 'social-media') ? url : undefined;
  }

  async deletePhoto(userId: string, photoId: string) {
    const result = await this.photoRepo.delete(photoId);
    if (result.affected === 0) throw new NotFoundException('Photo not found');
    return { message: 'Photo deleted' };
  }

  private calculateCompleteness(profile: Profile): number {
    const fields = [
      profile.firstName, profile.lastName, profile.age, profile.religion,
      profile.motherTongue, profile.city, profile.state, profile.educationLevel,
      profile.occupationTitle, profile.height, profile.aboutMe,
      profile.familyType, profile.dateOfBirth,
    ];
    const filled = fields.filter((f) => f !== null && f !== undefined && f !== '' && f !== 0).length;
    return Math.round((filled / fields.length) * 100);
  }

  /**
   * Attach an uploaded voice introduction to the caller's profile.
   *
   * The URL is verified against the caller's own upload history rather than
   * trusted as-is — otherwise any member could point their profile at another
   * member's recording, or at an arbitrary external URL, simply by posting a
   * different string here.
   */
  async setVoiceIntroduction(userId: string, voiceIntroductionUrl: string) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['profile'],
    });
    if (!user) throw new NotFoundException('User not found');
    if (!user.profile) throw new NotFoundException('Profile not found');

    const media = await this.voiceUploadService.findOwnedVoiceByUrl(
      userId,
      voiceIntroductionUrl,
    );
    if (!media) {
      throw new BadRequestException(
        'Unknown voice introduction URL. Upload the recording via ' +
        '/profile/voice/upload first, then save the URL it returns.',
      );
    }

    const previous = user.profile.voiceIntroductionUrl ?? null;
    user.profile.voiceIntroductionUrl = voiceIntroductionUrl;
    const saved = await this.profileRepo.save(user.profile);

    this.auditEmitter.emit({
      eventType: AuditEventType.PROFILE_UPDATED,
      entityType: AuditEntityType.PROFILE,
      entityId: saved.id,
      userId,
      profileId: saved.id,
      oldValue: { voiceIntroductionUrl: previous },
      newValue: { voiceIntroductionUrl },
      changedFields: ['voiceIntroductionUrl'],
      description: 'Voice introduction attached to profile',
    });

    return {
      success: true,
      message: 'Voice introduction saved successfully.',
      data: {
        profileId: saved.id,
        voiceIntroductionUrl: saved.voiceIntroductionUrl,
        durationSeconds: media.durationSeconds,
      },
    };
  }

  /** Remove the voice introduction from the profile. The GCS object is retained. */
  async removeVoiceIntroduction(userId: string) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['profile'],
    });
    if (!user) throw new NotFoundException('User not found');
    if (!user.profile) throw new NotFoundException('Profile not found');

    const previous = user.profile.voiceIntroductionUrl ?? null;
    user.profile.voiceIntroductionUrl = null;
    const saved = await this.profileRepo.save(user.profile);

    if (previous) {
      this.auditEmitter.emit({
        eventType: AuditEventType.PROFILE_UPDATED,
        entityType: AuditEntityType.PROFILE,
        entityId: saved.id,
        userId,
        profileId: saved.id,
        oldValue: { voiceIntroductionUrl: previous },
        newValue: { voiceIntroductionUrl: null },
        changedFields: ['voiceIntroductionUrl'],
        description: 'Voice introduction removed from profile',
      });
    }

    return {
      success: true,
      message: 'Voice introduction removed successfully.',
      data: { profileId: saved.id, voiceIntroductionUrl: null },
    };
  }

  /**
   * Attach an uploaded video introduction to the caller's profile. Like the voice
   * introduction, the URL must be one of the caller's own uploads.
   */
  async setVideoIntroduction(userId: string, videoIntroUrl: string) {
    const user = await this.userRepo.findOne({ where: { id: userId }, relations: ['profile'] });
    if (!user) throw new NotFoundException('User not found');
    if (!user.profile) throw new NotFoundException('Profile not found');

    const media = await this.videoUploadService.findOwnedVideoByUrl(userId, videoIntroUrl);
    if (!media) {
      throw new BadRequestException(
        'Unknown video introduction URL. Upload the video via ' +
        '/profile/video/upload first, then save the URL it returns.',
      );
    }

    const previous = user.profile.videoIntroUrl ?? null;
    user.profile.videoIntroUrl = videoIntroUrl;
    const saved = await this.profileRepo.save(user.profile);

    this.auditEmitter.emit({
      eventType: AuditEventType.PROFILE_UPDATED,
      entityType: AuditEntityType.PROFILE,
      entityId: saved.id,
      userId,
      profileId: saved.id,
      oldValue: { videoIntroUrl: previous },
      newValue: { videoIntroUrl },
      changedFields: ['videoIntroUrl'],
      description: 'Video introduction attached to profile',
    });

    return {
      success: true,
      message: 'Video introduction saved successfully.',
      data: { profileId: saved.id, videoIntroUrl: saved.videoIntroUrl, durationSeconds: media.durationSeconds },
    };
  }

  /** Remove the video introduction from the profile. The stored file is retained. */
  async removeVideoIntroduction(userId: string) {
    const user = await this.userRepo.findOne({ where: { id: userId }, relations: ['profile'] });
    if (!user) throw new NotFoundException('User not found');
    if (!user.profile) throw new NotFoundException('Profile not found');

    const previous = user.profile.videoIntroUrl ?? null;
    user.profile.videoIntroUrl = null;
    const saved = await this.profileRepo.save(user.profile);

    if (previous) {
      this.auditEmitter.emit({
        eventType: AuditEventType.PROFILE_UPDATED,
        entityType: AuditEntityType.PROFILE,
        entityId: saved.id,
        userId,
        profileId: saved.id,
        oldValue: { videoIntroUrl: previous },
        newValue: { videoIntroUrl: null },
        changedFields: ['videoIntroUrl'],
        description: 'Video introduction removed from profile',
      });
    }

    return {
      success: true,
      message: 'Video introduction removed successfully.',
      data: { profileId: saved.id, videoIntroUrl: null },
    };
  }

  // Masks sensitive information in the email address.
  /** undefined = not sent (keep current); string = trimmed value, '' clears to null. */
  private optionalText(incoming: string | undefined | null, current: string | undefined | null): string | null {
    if (incoming === undefined) return current ?? null;
    if (incoming === null) return null;
    return incoming.trim() || null;
  }

  private mask(email: string): string {
    if (!email || email.length < 6) return '***';
    const [localPart, domain] = email.split('@');
    return `${localPart.slice(0, 3)}*****@${domain}`;
  }

  private toUserProfileResponse(user: User) {
    const userDetail = {
      id: user.id,
      email: user.email,
      mobile: user.mobile,
      gender: user.gender,
      membership: user.membership,
      isEmailVerified: user.is_email_verified,
      isMobileVerified: user.isMobileVerified === 1,
      isVerified: user.is_verified,
      profileImage: user.profile_image,
      lastActive: user.last_active,
      createdAt: user.created_at,
      tempGuid: user.temp_guid,
      firstName: user.first_name,
      lastName: user.last_name,
    }
    return {
      ...this.toProfileResponse(user.profile),
      user: userDetail,
    };
  }

  /**
   * `owner` keeps the previous shape (full user row, mobile/password masked) for the
   * member's own profile-update response; everyone else gets `toSafeUser`, which drops
   * email, verification code, temp_guid and other account secrets.
   */
  private toProfileResponse(profile: Profile, audience: UserAudience | 'owner' = 'public') {
    let user: unknown = profile?.user;
    if (profile?.user) {
      // 'owner' and 'admin' both keep email/temp_guid/role; only the secrets are dropped.
      user = toSafeUser(profile.user, audience === 'owner' ? 'admin' : audience);
    }
    return {
      user,
      userId: profile.id,
      firstName: profile.firstName,
      lastName: profile.lastName,
      age: profile.age,
      dateOfBirth: profile.dateOfBirth,
      gender: profile.gender,
      religion: profile.religion,
      caste: profile.caste,
      motherTongue: profile.motherTongue,
      maritalStatus: profile.maritalStatus ?? null,
      height: profile.height,
      weight: profile.weight,
      complexion: profile.complexion,
      aboutMe: profile.aboutMe,
      interests: profile.interests,
      photoPrivacy: profile.photoPrivacy,
      status: profile.status,
      profileCompleteness: profile.profileCompleteness,
      videoIntroUrl: profile.videoIntroUrl,
      voiceIntroductionUrl: profile.voiceIntroductionUrl ?? null,
      profileCode: profile.profileCode,
      //isMobileVerified: profile.user.isMobileVerified === 1,
      location: {
        city: profile.city,
        state: profile.state,
        country: profile.country,
        willingToRelocate: profile.willingToRelocate,
        addressLine1: profile.addressLine1 ?? null,
        addressLine2: profile.addressLine2 ?? null,
      },
      education: {
        level: profile.educationLevel,
        field: profile.educationField,
        institution: profile.institution,
      },
      occupation: {
        title: profile.occupationTitle,
        company: profile.company,
        annualIncome: profile.annualIncome,
        workingStatus: profile.workingStatus,
      },
      familyDetails: {
        familyType: profile.familyType,
        fatherName: profile.fatherName ?? null,
        motherName: profile.motherName ?? null,
        brothers: profile.brothers ?? null,
        sisters: profile.sisters ?? null,
        fatherOccupation: profile.fatherOccupation,
        motherOccupation: profile.motherOccupation,
        siblings: profile.siblings,
        familyValues: profile.familyValues,
        familyPreferenceNote: profile.familyPreferenceNote,
      },
      preferences: profile.preferences,
      horoscope: profile.horoscope,
      horoscopeDocUrl: profile.horoscopeDocUrl,
      photos: (profile.photos || []).map((ph) => ({
        id: ph.id,
        url: ph.url,
        variants: ph.variants,
        createdAt: ph.createdAt,
        isPrimary: ph.isPrimary,
        isVerified: ph.isVerified,
      })),
    };
  }

//response for unauthenticated users, hide sensitive information like email, mobile, password  
private toUAProfileResponse(profile: Profile) {
    // Email (even masked) and temp_guid are no longer sent to guests; temp_guid authorises PATCH /profiles/new.
    return {
      user: {
        id: profile.user.id,
        first_name: profile.user.first_name,
        last_name: profile.user.last_name,
        mobile: MASKED_MOBILE,
        gender: profile.user.gender,
        membership: profile.user.membership,
        is_email_verified: profile.user.is_email_verified,
        isMobileVerified: profile.user.isMobileVerified === 1,
        is_verified: profile.user.is_verified,
        profile_image: profile.user.profile_image,
        last_active: profile.user.last_active,
      },
      userId: profile.id,
      firstName: profile.firstName,
      lastName: profile.lastName,
      age: profile.age,
      dateOfBirth: profile.dateOfBirth,
      gender: profile.gender,
      religion: profile.religion,
      caste: profile.caste,
      motherTongue: profile.motherTongue,
      maritalStatus: profile.maritalStatus ?? null,
      height: profile.height,
      weight: profile.weight,
      complexion: profile.complexion,
      // aboutMe: profile.aboutMe,
      // interests: profile.interests,
      // photoPrivacy: profile.photoPrivacy,
      status: profile.status,
      profileCompleteness: profile.profileCompleteness,
      videoIntroUrl: profile.videoIntroUrl,
      voiceIntroductionUrl: profile.voiceIntroductionUrl ?? null,
      profileCode: profile.profileCode,
      //isMobileVerified: profile.user.isMobileVerified === 1,
      location: {
        city: profile.city,
        state: profile.state,
        country: profile.country,
        willingToRelocate: profile.willingToRelocate,
      },
      education: {
        level: profile.educationLevel,
        field: profile.educationField,
        institution: profile.institution,
      },
      occupation: {
        title: profile.occupationTitle,
        company: profile.company,
        annualIncome: profile.annualIncome,
        workingStatus: profile.workingStatus,
      },
      familyDetails: {
        familyType: profile.familyType,
      //   fatherOccupation: profile.fatherOccupation,
      //   motherOccupation: profile.motherOccupation,
      //   siblings: profile.siblings,
      //   familyValues: profile.familyValues,
      //   familyPreferenceNote: profile.familyPreferenceNote,
      },
      preferences: profile.preferences,
      // horoscope: profile.horoscope,
      // horoscopeDocUrl: profile.horoscopeDocUrl,
      photos: (profile.photos || []).map((ph) => ({
        id: ph.id,
        url: ph.url,
        variants: ph.variants,
        createdAt: ph.createdAt,
        isPrimary: ph.isPrimary,
        isVerified: ph.isVerified,
      })),
    };
  }  
}
