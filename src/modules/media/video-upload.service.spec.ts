import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { VideoUploadService } from './video-upload.service';
import { AudioMetadataService } from './audio-metadata.service';
import { MediaContext } from './enums/media-context.enum';
import { VIDEO_MAX_FILE_SIZE_BYTES } from './config/video.config';

/** A minimal ISO-BMFF file: ftyp + moov/mvhd (version 0) with the given length. */
function mp4(seconds: number): Buffer {
  const ftyp = Buffer.alloc(16);
  ftyp.writeUInt32BE(16, 0);
  ftyp.write('ftypmp42', 4, 'binary');
  const mvhd = Buffer.alloc(8 + 20);
  mvhd.writeUInt32BE(mvhd.length, 0);
  mvhd.write('mvhd', 4, 'binary');
  mvhd.writeUInt32BE(1000, 8 + 4 + 8); // timescale
  mvhd.writeUInt32BE(Math.round(seconds * 1000), 8 + 4 + 12); // duration
  const moov = Buffer.alloc(8);
  moov.writeUInt32BE(8 + mvhd.length, 0);
  moov.write('moov', 4, 'binary');
  return Buffer.concat([ftyp, moov, mvhd]);
}

function file(buffer: Buffer, originalname = 'intro.mp4', mimetype = 'video/mp4'): Express.Multer.File {
  return { buffer, size: buffer.length, originalname, mimetype } as Express.Multer.File;
}

describe('VideoUploadService', () => {
  let service: VideoUploadService;
  let storage: { uploadVoiceFile: jest.Mock };
  let mediaRepo: { save: jest.Mock; create: jest.Mock; findOne: jest.Mock };

  beforeEach(() => {
    storage = {
      uploadVoiceFile: jest.fn(async (f: any, folder: string, name: string) => ({
        url: `https://storage.googleapis.com/b/${folder}/${name}`,
        bucket: 'b', fileName: name, folder, mimeType: f.mimetype, size: f.size,
      })),
    };
    mediaRepo = {
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => ({ ...x, id: 'm1', createdAt: new Date(0) })),
      findOne: jest.fn(),
    };
    const userRepo = { findOne: jest.fn(async () => ({ id: 'u1', profile: { id: 'p1' } })) };
    const logger = { error: jest.fn() };
    service = new VideoUploadService(
      mediaRepo as any, userRepo as any, storage as any, new AudioMetadataService(), logger as any,
    );
  });

  it('stores a 24-second mp4 under the profile folder and records it', async () => {
    const res = await service.uploadVideoIntroduction('u1', file(mp4(24)));
    expect(res.data.durationSeconds).toBe(24);
    expect(res.data.videoUrl).toMatch(/matrimony\/video-introduction\/p1\/video-\d{8}-\d{6}-[0-9a-f]{6}\.mp4$/);
    expect(storage.uploadVoiceFile.mock.calls[0][0].mimetype).toBe('video/mp4');
    expect(mediaRepo.create.mock.calls[0][0].context).toBe(MediaContext.VIDEO_INTRODUCTION);
  });

  it('accepts a 30.2-second recording but rejects 31 seconds', async () => {
    await expect(service.uploadVideoIntroduction('u1', file(mp4(30.2)))).resolves.toBeDefined();
    await expect(service.uploadVideoIntroduction('u1', file(mp4(31)))).rejects.toThrow(BadRequestException);
  });

  it('accepts application/octet-stream when the extension and bytes agree', async () => {
    await expect(
      service.uploadVideoIntroduction('u1', file(mp4(10), 'clip.mov', 'application/octet-stream')),
    ).resolves.toBeDefined();
    expect(storage.uploadVoiceFile.mock.calls[0][0].mimetype).toBe('video/quicktime');
  });

  it('rejects non-video files, mismatched bytes and oversized uploads', async () => {
    await expect(service.uploadVideoIntroduction('u1', file(mp4(10), 'intro.exe'))).rejects.toThrow(BadRequestException);
    await expect(service.uploadVideoIntroduction('u1', file(mp4(10), 'a.mp4', 'image/png'))).rejects.toThrow(BadRequestException);
    await expect(
      service.uploadVideoIntroduction('u1', file(Buffer.from('MZ this is not a video at all'), 'a.mp4')),
    ).rejects.toThrow(BadRequestException);
    const big = { ...file(mp4(10)), size: VIDEO_MAX_FILE_SIZE_BYTES + 1 } as Express.Multer.File;
    await expect(service.uploadVideoIntroduction('u1', big)).rejects.toThrow(PayloadTooLargeException);
    expect(storage.uploadVoiceFile).not.toHaveBeenCalled();
  });

  it('only finds the caller\'s own live video uploads', async () => {
    await service.findOwnedVideoByUrl('u1', 'https://x/y.mp4');
    expect(mediaRepo.findOne).toHaveBeenCalledWith({
      where: { userId: 'u1', publicUrl: 'https://x/y.mp4', context: MediaContext.VIDEO_INTRODUCTION, isDeleted: false },
    });
    expect(await service.findOwnedVideoByUrl('u1', '')).toBeNull();
  });
});
