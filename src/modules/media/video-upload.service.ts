import {
  BadRequestException, Injectable, InternalServerErrorException,
  NotFoundException, PayloadTooLargeException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'crypto';

import { MediaFile } from './entity/media-file.entity';
import { MediaContext, StorageProvider } from './enums/media-context.enum';
import { AudioMetadataService } from './audio-metadata.service';
import { UploadVideoResponseDto, VideoUploadItemDto } from './dto/video-upload.dto';
import {
  ALLOWED_VIDEO_EXTENSIONS, VIDEO_MAX_DURATION_SECONDS, VIDEO_MAX_FILE_SIZE_BYTES,
  VIDEO_MIME_BY_EXTENSION, videoContainerFromExtension, videoContainerFromMime,
} from './config/video.config';

import { CloudStorageService } from 'src/common/services/cloud-storage.service';
import { User } from '../user/entity';
import { CustomLoggerService } from '../logger/custom-logger.service';

/**
 * Video introductions (≤ 30 s). Same shape as {@link VoiceUploadService}:
 * validate → upload to GCS → record history, and never touch the profile — the
 * client attaches the returned URL with `PUT /profiles/me/video-introduction`.
 *
 * No transcoding: there is no ffmpeg in the production image. MP4/MOV/3GP and
 * WebM are stored as uploaded; duration comes from the container header
 * (`moov/mvhd` for ISO-BMFF, the EBML Duration element for WebM).
 */
@Injectable()
export class VideoUploadService {
  private static readonly FOLDER_ROOT = 'matrimony/video-introduction';

  constructor(
    @InjectRepository(MediaFile)
    private readonly mediaRepo: Repository<MediaFile>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly cloudStorageService: CloudStorageService,
    private readonly metadata: AudioMetadataService,
    private readonly logger: CustomLoggerService,
  ) {}

  async uploadVideoIntroduction(
    userId: string,
    file: Express.Multer.File,
  ): Promise<UploadVideoResponseDto> {
    const { container, extension } = this.validateVideoFile(file);

    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: ['profile'],
    });
    if (!user) throw new NotFoundException('User not found');
    if (!user.profile) throw new NotFoundException('Profile not found');

    const rawDuration = this.metadata.getDurationSeconds(file.buffer, container);
    if (rawDuration === null) {
      throw new BadRequestException(
        'Unable to read the video length. The file may be corrupted or not a ' +
        'valid video. Please record it again and try once more.',
      );
    }
    if (rawDuration <= 0) {
      throw new BadRequestException('The video appears to be empty.');
    }
    // Half a second of grace: phone recorders stopped at 30 s often write 30.2 s.
    if (rawDuration > VIDEO_MAX_DURATION_SECONDS + 0.5) {
      throw new BadRequestException(
        `Video introduction must not exceed ${VIDEO_MAX_DURATION_SECONDS} seconds.`,
      );
    }
    const durationSeconds = Math.max(1, Math.min(VIDEO_MAX_DURATION_SECONDS, Math.round(rawDuration)));

    const mimeType = VIDEO_MIME_BY_EXTENSION[extension] ?? 'video/mp4';
    const folder = `${VideoUploadService.FOLDER_ROOT}/${user.profile.id}`;
    const fileName = this.buildFileName(extension);

    let uploaded: Awaited<ReturnType<CloudStorageService['uploadVoiceFile']>>;
    try {
      // uploadVoiceFile is a generic "store these bytes, never overwrite" upload.
      uploaded = await this.cloudStorageService.uploadVoiceFile(
        { ...file, mimetype: mimeType },
        folder,
        fileName,
      );
    } catch (error: any) {
      this.logger.error(
        `Video upload to GCS failed for user ${userId}: ${error?.message}`,
        error?.stack,
      );
      throw new InternalServerErrorException(
        'Unable to upload video introduction. Please try again.',
      );
    }

    try {
      const saved = await this.mediaRepo.save(
        this.mediaRepo.create({
          userId,
          profileId: user.profile.id,
          context: MediaContext.VIDEO_INTRODUCTION,
          fileName: uploaded.fileName,
          originalFileName: file.originalname ?? null,
          mimeType: uploaded.mimeType,
          fileExtension: extension,
          fileSize: uploaded.size,
          durationSeconds,
          storageProvider: StorageProvider.GCS,
          bucketName: uploaded.bucket,
          folderPath: uploaded.folder,
          publicUrl: uploaded.url,
          isDeleted: false,
          createdBy: userId,
        }),
      );
      return {
        success: true,
        message: 'Video introduction uploaded successfully.',
        data: this.toItemDto(saved),
      };
    } catch (error: any) {
      this.logger.error(
        `Video upload succeeded but history insert failed for user ${userId} ` +
        `(orphaned object: ${uploaded.url}): ${error?.message}`,
        error?.stack,
      );
      throw new InternalServerErrorException(
        'Unable to upload video introduction. Please try again.',
      );
    }
  }

  /**
   * One of *this user's own* live video uploads, by public URL — or null. Used
   * before attaching a URL to a profile so a member cannot point their profile at
   * someone else's video or an arbitrary host.
   */
  async findOwnedVideoByUrl(userId: string, url: string): Promise<MediaFile | null> {
    if (!url) return null;
    return this.mediaRepo.findOne({
      where: {
        userId,
        publicUrl: url,
        context: MediaContext.VIDEO_INTRODUCTION,
        isDeleted: false,
      },
    });
  }

  /**
   * Extension and declared MIME type must name a video format, and the magic
   * bytes must agree. Some Android pickers send `application/octet-stream`; the
   * extension then decides the declared format, and the bytes still have to match.
   */
  private validateVideoFile(file: Express.Multer.File) {
    if (!file || !file.buffer) {
      throw new BadRequestException('No video file was provided.');
    }
    if (file.buffer.length === 0 || file.size === 0) {
      throw new BadRequestException('The uploaded file is empty.');
    }
    if (file.size > VIDEO_MAX_FILE_SIZE_BYTES) {
      throw new PayloadTooLargeException(
        `Video introduction must not exceed ${VIDEO_MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB.`,
      );
    }

    const extension = file.originalname?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? null;
    const byExtension = extension ? videoContainerFromExtension(extension) : null;
    if (!extension || !byExtension) {
      throw new BadRequestException(
        `Unsupported video format. Accepted formats: ${ALLOWED_VIDEO_EXTENSIONS.join(', ')}.`,
      );
    }

    const mime = file.mimetype?.toLowerCase().split(';')[0].trim();
    const byMime = videoContainerFromMime(mime);
    if (!byMime && mime !== 'application/octet-stream') {
      throw new BadRequestException('Unsupported video format.');
    }
    const declared = byMime ?? byExtension;

    const actual = this.metadata.sniffContainer(file.buffer);
    if (actual === null || actual !== declared) {
      throw new BadRequestException(
        'The file contents do not match its video format. Please upload a valid video.',
      );
    }
    return { container: actual, extension };
  }

  /** `video-YYYYMMDD-HHMMSS-<6 hex>.<ext>` — the suffix keeps uploads from colliding. */
  private buildFileName(extension: string): string {
    const now = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}` +
      `-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
    return `video-${stamp}-${randomBytes(3).toString('hex')}.${extension}`;
  }

  private toItemDto(media: MediaFile): VideoUploadItemDto {
    return {
      id: media.id,
      videoUrl: media.publicUrl,
      durationSeconds: media.durationSeconds,
      mimeType: media.mimeType,
      fileSize: media.fileSize,
      uploadedAt: media.createdAt,
    };
  }
}
