import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import {
  ALLOWED_VIDEO_EXTENSIONS, VIDEO_MAX_DURATION_SECONDS, VIDEO_MAX_FILE_SIZE_BYTES,
} from '../config/video.config';

/** multipart/form-data body — declared so Swagger renders a file picker. */
export class UploadVideoBodyDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description:
      `Video file. Accepted: ${ALLOWED_VIDEO_EXTENSIONS.join(', ')}. ` +
      `Max ${VIDEO_MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB and ${VIDEO_MAX_DURATION_SECONDS} seconds.`,
  })
  file: any;
}

export class VideoUploadItemDto {
  @ApiProperty({ example: '9f1c2b7e-4d3a-4c8e-9a1b-2f6d5e8c7a90' })
  id: string;

  @ApiProperty({
    example:
      'https://storage.googleapis.com/inv-images/matrimony/video-introduction/p123/video-20261214-143522-a1b2c3.mp4',
    description: 'Public URL of the uploaded video. Attach it with PUT /profiles/me/video-introduction.',
  })
  videoUrl: string;

  @ApiPropertyOptional({ example: 24, description: 'Measured length in whole seconds' })
  durationSeconds: number | null;

  @ApiPropertyOptional({ example: 'video/mp4' })
  mimeType: string | null;

  @ApiProperty({ example: 9832211 })
  fileSize: number;

  @ApiProperty()
  uploadedAt: Date;
}

export class UploadVideoResponseDto {
  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: 'Video introduction uploaded successfully.' })
  message: string;

  @ApiProperty({ type: VideoUploadItemDto })
  data: VideoUploadItemDto;
}

/** Body for attaching an already-uploaded video introduction to the profile. */
export class SetVideoIntroductionDto {
  @ApiProperty({ description: 'videoUrl returned by POST /profile/video/upload' })
  @IsNotEmpty()
  @IsString()
  @MaxLength(255)
  videoIntroUrl: string;
}
