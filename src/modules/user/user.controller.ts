/*
https://docs.nestjs.com/controllers#controllers
*/

import { Body, Controller, Delete, Get, HttpException, HttpStatus, Param, Patch, Post, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { UserService } from './user.service';
import { ResponseDto } from 'src/common/dto/response.dto';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';

@Controller('User')
@ApiTags('user')
export class UserController {
    constructor(private readonly userService: UserService) { }

    @Get('validate/:unique_id')
    @ApiOperation({ summary: 'Validate User Account' })
    @ApiResponse({ status: 200, description: 'User account validated successfully.' })
    @ApiResponse({ status: 400, description: 'Validation failed.' })
    async validateUserAccount(@Param('unique_id') uniqueId: string): Promise<{ message: string }> {
        try {
            // Call the service method to validate the user account
            const result = await this.userService.validateAccount(uniqueId);
            return new ResponseDto(true, null, result);
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            throw new HttpException(
                new ResponseDto(false, `Failed to validate user account - ${errorMessage}`, null, errorMessage),
                HttpStatus.BAD_REQUEST,
            );
        }
    }

    // Account management below is admin-only. These routes were open to any member (or, for
    // new/:email, to anyone) and returned password hashes and verification codes, or let a
    // member change any account's role, membership or delete it. No app screen calls them.
    @Get()
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles('admin')
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Get all users' })
    @ApiResponse({ status: 200, description: 'List of all users' })
    findAll() {
        return this.userService.findAll();
    }

    //fetch user role by user id
    @Get('role')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Get user role by ID' })
    @ApiResponse({ status: 200, description: 'User role found' })
    @ApiResponse({ status: 404, description: 'User or role not found' })
    getUserRoleById(@Request() req: any) {
        return this.userService.getUserRoleById(req.user.id);
    }

    // Must stay above @Get(':id'), which would otherwise take "blocked" as an id.
    @Get('blocked')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Members the caller has blocked (name and profile code only)' })
    @ApiResponse({ status: 200, description: 'Blocked members, newest first' })
    getBlockedUsers(@Request() req: any) {
        return this.userService.getBlockedUsers(req.user.id);
    }

    @Get(':id')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles('admin')
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Get user by ID' })
    @ApiResponse({ status: 200, description: 'User found' })
    @ApiResponse({ status: 404, description: 'User not found' })
    findById(@Param('id') id: string) {
        return this.userService.findById(id);
    }

    @Get('new/:email')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles('admin')
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Get user by email ' })
    @ApiResponse({ status: 200, description: 'User found' })
    @ApiResponse({ status: 404, description: 'User not found' })
    findByEmail(@Param('email') email: string) {
        return this.userService.findByEmail(email);
    }

    @Patch(':id/membership')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles('admin')
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Update user membership tier' })
    updateMembership(@Param('id') id: string, @Body('membership') membership: string) {
        return this.userService.updateMembership(id, membership);
    }

    @Patch(':id/role')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles('admin')
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Update user role' })
    updateRole(@Param('id') id: string, @Body('role') role: string) {
        return this.userService.updateRole(id, role);
    }

    @Delete(':id')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @Roles('admin')
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Delete a user' })
    @ApiResponse({ status: 200, description: 'User deleted' })
    deleteUser(@Param('id') id: string) {
        return this.userService.deleteUser(id);
    }

    @Post('heartbeat')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Update presence — call every 2 minutes while app is open' })
    @ApiResponse({ status: 201, description: 'Presence updated' })
    heartbeat(@Request() req: any) {
        return this.userService.heartbeat(req.user.id);
    }

    @Get(':id/status')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Get user online status' })
    @ApiResponse({ status: 200, description: 'User online status' })
    getStatus(@Param('id') id: string) {
        return this.userService.getStatus(id);
    }

    @Get(':id/phone')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Reveal phone number (premium feature)' })
    @ApiResponse({ status: 200, description: 'User phone number' })
    getPhone(@Param('id') id: string, @Request() req: any) {
        return this.userService.getPhone(req.user.id, id);
    }

    @Post(':id/block')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Block a user' })
    @ApiResponse({ status: 201, description: 'User blocked' })
    blockUser(@Param('id') id: string, @Request() req: any) {
        return this.userService.blockUser(req.user.id, id);
    }

    @Delete(':id/block')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Unblock a member the caller blocked' })
    @ApiResponse({ status: 200, description: 'User unblocked' })
    unblockUser(@Param('id') id: string, @Request() req: any) {
        return this.userService.unblockUser(req.user.id, id);
    }

    @Post(':id/report')
    @UseGuards(JwtAuthGuard)
    @ApiBearerAuth('JWT-auth')
    @ApiOperation({ summary: 'Report a user' })
    @ApiResponse({ status: 201, description: 'User reported' })
    reportUser(@Param('id') id: string, @Request() req: any, @Body('reason') reason: string) {
        return this.userService.reportUser(req.user.id, id, reason);
    }
}
