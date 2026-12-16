import {
  Controller, Get, Patch, Post, Put, Delete, Body, Param,
  Query, UseGuards, Request,
  UseInterceptors,
  UploadedFile,
  ParseFilePipe,
  FileTypeValidator,
  MaxFileSizeValidator,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { AccountRole, hasAnyRole } from 'src/modules/account-roles/account-role.enum';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiConsumes, ApiBody } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { ProfilesService } from './profiles.service';
import { UpdateProfileDto, SearchProfilesDto } from './dto/profile.dto';
import { ShareProfileDto } from './dto/share-profile.dto';
import {
  SetVoiceIntroductionDto, VoiceIntroductionResponseDto,
} from './dto/voice-introduction.dto';
import { SetVideoIntroductionDto } from '../media/dto/video-upload.dto';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard, OptionalJwtRejectInvalidGuard } from 'src/common/guards/optional-jwt-auth.guard';
import { ProfileVisitsService } from '../profile-visits/profile-visits.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { maxFileSize } from 'src/shared/utils/file-validation.util';

@ApiTags('profiles')
@Controller('profiles')
export class ProfilesController {
  constructor(
    private readonly profilesService: ProfilesService,
    private readonly profileVisitsService: ProfileVisitsService,
  ) {}

  @Get()
  // An expired token must get a 401 (so the client refreshes), not a silent guest view.
  @UseGuards(OptionalJwtRejectInvalidGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Search and list profiles with filters',
    description:
      'Public. Guests get one capped page with a reduced user projection; a valid Bearer token ' +
      'unlocks paging and personality types; admins may also filter by `status`. The legacy ' +
      '`isAuthenticated` query flag is ignored.',
  })
  @ApiResponse({ status: 200, description: 'Paginated profile results' })
  findAll(@Request() req: any, @Query() search: SearchProfilesDto) {
    return this.profilesService.findAll(search, {
      id: req.user?.id,
      isAdmin: hasAnyRole(req.user?.roles, [AccountRole.ADMIN, AccountRole.SUPER_ADMIN]),
    });
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get current user profile' })
  getMyProfile(@Request() req: any) {
    return this.profilesService.findByUserId(req.user.id);
  }

  // Both email lookups were public, so anyone could fetch any member's profile, email and
  // temp_guid by email address. Now: the signed-in owner of that email, or an admin.
  // The web registration flow calls `newemail` right after auto-login, so it still works.
  @Get('email/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get own profile by email (owner or admin)' })
  getMyProfileByEmail(@Request() req: any, @Param('id') id: string) {
    this.assertOwnEmailOrAdmin(req, id);
    return this.profilesService.findByEmailId(id);
  }

  @Get('newemail/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get own (possibly unverified) profile by email (owner or admin)' })
  findNewUserByEmailId(@Request() req: any, @Param('id') id: string) {
    this.assertOwnEmailOrAdmin(req, id);
    return this.profilesService.findNewUserByEmailId(id);
  }

  private assertOwnEmailOrAdmin(req: any, email: string): void {
    const own = String(req.user?.email ?? '').trim().toLowerCase();
    const asked = String(email ?? '').trim().toLowerCase();
    const isAdmin = hasAnyRole(req.user?.roles, [AccountRole.ADMIN, AccountRole.SUPER_ADMIN]);
    if (!isAdmin && (!own || own !== asked)) {
      throw new ForbiddenException('You can only look up your own profile.');
    }
  }

  @Get('admx/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get profile by ID' })
  getAdminProfile(@Request() req: any, @Param('id') id: string) {
    return this.profilesService.findByUserId(id);
  }
  

  @Get(':id')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Get profile by ID',
    description:
      'Public endpoint. When called with a valid Bearer token, the view is recorded ' +
      'in the caller\'s "recently visited" list. Guests and members viewing their own ' +
      'profile are not recorded.',
  })
  @ApiResponse({ status: 200, description: 'Profile found' })
  @ApiResponse({ status: 404, description: 'Profile not found' })
  async findById(@Request() req: any, @Param('id') id: string) {
    const profile = await this.profilesService.findById(id, req.user?.id);
    // Fire-and-forget: recording a visit must never delay or fail the response.
    void this.profileVisitsService.recordVisit(req.user?.id, id);
    return profile;
  }

  @Get('code/:id')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({ summary: 'Get profile by code' })
  @ApiResponse({ status: 200, description: 'Profile found' })
  @ApiResponse({ status: 404, description: 'Profile not found' })
  findByCode(@Request() req: any, @Param('id') id: string) {
    return this.profilesService.findByCode(id, req.user?.id);
  }

  @Patch('new')
  @ApiOperation({ summary: 'Update current user profile' })
  updateProfileNew(@Request() req: any, @Body() dto: UpdateProfileDto) {
    const domain = `${req.get('origin')}`; 
    return this.profilesService.updateNew(domain, dto);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Update current user profile' })
  updateProfile(@Request() req: any, @Body() dto: UpdateProfileDto) {
    const domain = `${req.get('origin')}`; 
    return this.profilesService.update(req.user.id, domain, dto);
  }


  // @Patch('me')
  // @UseGuards(JwtAuthGuard)
  // @ApiBearerAuth('JWT-auth')
  // @ApiOperation({ summary: 'Update current user profile' })
  // updateProfile(@Request() req: any, @Body() dto: UpdateProfileDto) {
  //   const domain = `${req.get('origin')}`; 
  //   return this.profilesService.update(req.user.id, domain, dto);
  // }

  @Patch('admx/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Update current user profile' })
  updateProfileByAdmx(@Request() req: any, @Param('id') id: string, @Body() dto: UpdateProfileDto) {
    const domain = `${req.get('origin')}`; 
    return this.profilesService.update(id, domain, dto);
  }

  // PUT /api/v1/profiles/me/voice-introduction
  @Put('me/voice-introduction')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Save the voice introduction URL on the profile',
    description:
      'Attaches an already-uploaded voice introduction to the authenticated user\'s profile.\n\n' +
      'Upload the recording first via `POST /profile/voice/upload`, then send the `audioUrl` it ' +
      'returned here. The URL is validated against your own upload history — a URL belonging to ' +
      'another member, or any external URL, is rejected.\n\n' +
      'The same field can also be set through `PATCH /profiles/me` as part of a wider profile edit.',
  })
  @ApiBody({ type: SetVoiceIntroductionDto })
  @ApiResponse({
    status: 200,
    description: 'Voice introduction saved',
    type: VoiceIntroductionResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Missing or unrecognised voice introduction URL' })
  @ApiResponse({ status: 401, description: 'Unauthorized — missing or invalid JWT' })
  @ApiResponse({ status: 404, description: 'User or profile not found' })
  setVoiceIntroduction(@Request() req: any, @Body() dto: SetVoiceIntroductionDto) {
    return this.profilesService.setVoiceIntroduction(req.user.id, dto.voiceIntroductionUrl);
  }

  // DELETE /api/v1/profiles/me/voice-introduction
  @Delete('me/voice-introduction')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Remove the voice introduction from the profile',
    description:
      'Clears `voiceIntroductionUrl` on the profile. The uploaded file itself is retained in ' +
      'storage and stays listed under `GET /profile/voice/my`.',
  })
  @ApiResponse({ status: 200, description: 'Voice introduction removed' })
  @ApiResponse({ status: 401, description: 'Unauthorized — missing or invalid JWT' })
  @ApiResponse({ status: 404, description: 'User or profile not found' })
  removeVoiceIntroduction(@Request() req: any) {
    return this.profilesService.removeVoiceIntroduction(req.user.id);
  }

  // PUT /api/v1/profiles/me/video-introduction
  @Put('me/video-introduction')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Save the video introduction URL on the profile',
    description:
      'Attaches a video uploaded via `POST /profile/video/upload`. The URL is checked against ' +
      'your own upload history; another member\'s video or any external URL is rejected.',
  })
  @ApiBody({ type: SetVideoIntroductionDto })
  @ApiResponse({ status: 200, description: 'Video introduction saved' })
  @ApiResponse({ status: 400, description: 'Missing or unrecognised video URL' })
  setVideoIntroduction(@Request() req: any, @Body() dto: SetVideoIntroductionDto) {
    return this.profilesService.setVideoIntroduction(req.user.id, dto.videoIntroUrl);
  }

  // DELETE /api/v1/profiles/me/video-introduction
  @Delete('me/video-introduction')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({
    summary: 'Remove the video introduction from the profile',
    description: 'Clears `videoIntroUrl` on the profile. The uploaded file is retained in storage.',
  })
  @ApiResponse({ status: 200, description: 'Video introduction removed' })
  removeVideoIntroduction(@Request() req: any) {
    return this.profilesService.removeVideoIntroduction(req.user.id);
  }

  @Post('share')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Share a profile link via email' })
  @ApiResponse({ status: 201, description: 'Profile shared successfully', schema: { example: { message: 'Profile shared successfully' } } })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Logged-in user not found' })
  shareProfile(@Request() req: any, @Body() dto: ShareProfileDto) {
    const domain = req.get('origin') ?? req.get('host') ?? '';
    return this.profilesService.shareProfile(req.user.id, dto, domain);
  }

  @Post('share-media')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Share a profile link with media via email' })
  @ApiResponse({ status: 201, description: 'Profile shared successfully', schema: { example: { message: 'Profile shared successfully' } } })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'Logged-in user not found' })
  shareMediaProfile(@Request() req: any, @Body() dto: ShareProfileDto) {
    const domain = req.get('origin') ?? req.get('host') ?? '';
    return this.profilesService.shareMediaProfile(req.user.id, dto, domain);
  }

  @Post('gshare')
  @ApiOperation({ summary: 'Share a profile link via email by a guest user' })
  @ApiResponse({ status: 201, description: 'Profile shared successfully', schema: { example: { message: 'Profile shared successfully' } } })
  shareProfileBySystem(@Request() req: any, @Body() dto: ShareProfileDto) {
    const domain = req.get('origin') ?? req.get('host') ?? '';
    return this.profilesService.shareProfileByGuest('system', dto, domain);
  }

  @Post('me/photos')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Add a photo to profile' })
  addPhoto(@Request() req: any, @Body('url') url: string, @Body('isPrimary') isPrimary: boolean) {
    return this.profilesService.addPhoto(req.user.id, url, isPrimary);
  }

  @Post('profile/image')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Upload profile image' })
  @ApiConsumes('multipart/form-data')
  @ApiResponse({ status: 200, description: 'Image uploaded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid file type or size' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @UseInterceptors(FileInterceptor('file'))
  async uploadProfileImage(
    @Request() req,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: maxFileSize }),
          new FileTypeValidator({ fileType: /(jpg|jpeg|png)$/ }),
        ],
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.profilesService.uploadProfileImage(req.user.id, file);
  }

  @Post('horoscope/document')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Upload horoscope document (image or PDF)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiResponse({ status: 201, description: 'Document uploaded, returns URL' })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage() }))
  async uploadHoroscopeDocument(
    @Request() req: any,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file provided');
    return this.profilesService.uploadHoroscopeDocument(req.user.id, file);
  }

  @Delete('me/photos/:photoId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Delete a photo from profile' })
  deletePhoto(@Request() req: any, @Param('photoId') photoId: string) {
    return this.profilesService.deletePhoto(req.user.id, photoId);
  }


  //Admin

  @Post('profile/admx/image/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Upload profile image' })
  @ApiConsumes('multipart/form-data')
  @ApiResponse({ status: 200, description: 'Image uploaded successfully' })
  @ApiResponse({ status: 400, description: 'Invalid file type or size' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @UseInterceptors(FileInterceptor('file'))
  async uploadProfileAdmxImage(
    @Request() req,
    @Param('id') id: string,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: maxFileSize }),
          new FileTypeValidator({ fileType: /(jpg|jpeg|png)$/ }),
        ],
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.profilesService.uploadProfileImage(id, file);
  }  

  @Post('horoscope/admx/document/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Upload horoscope document (image or PDF)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @ApiResponse({ status: 201, description: 'Document uploaded, returns URL' })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage() }))
  async uploadHoroscopeDocumentAdmx(
    @Request() req: any,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file provided');
    return this.profilesService.uploadHoroscopeDocument(id, file);
  }

}
