import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { GalleryService } from './gallery.service';

/**
 * Gallery writes are limited to the profile's owner (or an admin).
 * Before this fix any signed-in member could upload to or delete from any gallery.
 */
describe('GalleryService ownership', () => {
  const OWNER = 'account-owner';
  const OTHER = 'account-other';
  const PROFILE = 'profile-1';

  let galleryRepo: any;
  let userRepo: any;
  let imageService: any;
  let service: GalleryService;

  beforeEach(() => {
    galleryRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (g) => ({ id: 'g-new', ...g })),
      create: jest.fn((g) => g),
    };
    // The account whose profile is PROFILE.
    userRepo = {
      findOne: jest.fn(async ({ where }) => (where?.profile?.id === PROFILE ? { id: OWNER } : null)),
    };
    imageService = {
      uploadImageWithVariants: jest.fn(async () => ({
        success: true,
        data: { originalUrl: 'https://x/o.jpg', displayUrl: 'https://x/d.jpg', thumbnailUrl: 'https://x/t.jpg' },
      })),
    };
    const cloudStorage = { isFileValid: jest.fn(async () => true) };
    service = new GalleryService(galleryRepo, userRepo, cloudStorage as any, imageService);
  });

  const file = { originalname: 'a.jpg', size: 10, mimetype: 'image/jpeg', buffer: Buffer.from('x') } as any;

  describe('upload', () => {
    it('rejects uploading into someone else’s gallery, before anything is stored', async () => {
      await expect(
        service.uploadGalleryVariantImage(PROFILE, file, { userId: OTHER, isAdmin: false }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(imageService.uploadImageWithVariants).not.toHaveBeenCalled();
      expect(galleryRepo.save).not.toHaveBeenCalled();
    });

    it('rejects an unknown profile id', async () => {
      await expect(
        service.uploadGalleryVariantImage('no-such-profile', file, { userId: OWNER, isAdmin: false }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lets the owner upload', async () => {
      await service.uploadGalleryVariantImage(PROFILE, file, { userId: OWNER, isAdmin: false });
      expect(imageService.uploadImageWithVariants).toHaveBeenCalled();
      expect(galleryRepo.save).toHaveBeenCalled();
    });

    it('lets an admin upload to any gallery without an ownership lookup', async () => {
      await service.uploadGalleryVariantImage(PROFILE, file, { userId: OTHER, isAdmin: true });
      expect(userRepo.findOne).not.toHaveBeenCalled();
      expect(galleryRepo.save).toHaveBeenCalled();
    });
  });

  describe('delete', () => {
    beforeEach(() => {
      galleryRepo.findOne.mockResolvedValue({ id: 'g1', profileId: PROFILE, isDeleted: false });
    });

    it('rejects deleting another member’s photo and leaves it in place', async () => {
      await expect(service.deleteGalleryImage('g1', { userId: OTHER, isAdmin: false })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(galleryRepo.save).not.toHaveBeenCalled();
    });

    it('lets the owner delete (soft delete)', async () => {
      await service.deleteGalleryImage('g1', { userId: OWNER, isAdmin: false });
      expect(galleryRepo.save).toHaveBeenCalledWith(expect.objectContaining({ isDeleted: true }));
    });

    it('lets an admin delete', async () => {
      await service.deleteGalleryImage('g1', { userId: OTHER, isAdmin: true });
      expect(galleryRepo.save).toHaveBeenCalled();
    });

    it('still reports a missing photo as 404', async () => {
      galleryRepo.findOne.mockResolvedValue(null);
      await expect(service.deleteGalleryImage('gone', { userId: OWNER, isAdmin: false })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
