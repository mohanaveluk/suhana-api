import {
  Controller, Post, Request, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';

import { VideoUploadService } from './video-upload.service';
import { UploadVideoBodyDto, UploadVideoResponseDto } from './dto/video-upload.dto';
import {
  ALLOWED_VIDEO_EXTENSIONS, VIDEO_MAX_DURATION_SECONDS, VIDEO_MAX_FILE_SIZE_BYTES,
} from './config/video.config';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';

@ApiTags('profile / video')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('profile/video')
export class VideoUploadController {
  constructor(private readonly videoUploadService: VideoUploadService) {}

  // POST /api/v1/profile/video/upload
  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      // Coarse backstop; the exact limit is enforced in the service (413 + message).
      limits: { fileSize: VIDEO_MAX_FILE_SIZE_BYTES + 1024 * 1024, files: 1 },
    }),
  )
  @ApiOperation({
    summary: 'Upload a video introduction',
    description:
      `Stores the video in Google Cloud Storage under ` +
      `\`matrimony/video-introduction/{profileId}/\` and records it in the media history.\n\n` +
      `**Accepted formats:** ${ALLOWED_VIDEO_EXTENSIONS.join(', ')}\n` +
      `**Limits:** ${VIDEO_MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB, ${VIDEO_MAX_DURATION_SECONDS} seconds\n\n` +
      `**This endpoint does not modify the profile.** Send the returned \`videoUrl\` to ` +
      `\`PUT /profiles/me/video-introduction\` to publish it.`,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadVideoBodyDto })
  @ApiResponse({ status: 201, type: UploadVideoResponseDto })
  @ApiResponse({ status: 400, description: 'No file, unsupported or mismatched format, unreadable, or longer than 30 s' })
  @ApiResponse({ status: 413, description: 'File exceeds the size limit' })
  uploadVideoIntroduction(
    @Request() req: any,
    @UploadedFile() file: Express.Multer.File,
  ): Promise<UploadVideoResponseDto> {
    return this.videoUploadService.uploadVideoIntroduction(req.user.id, file);
  }
}
