import {
    Controller,
    Get,
    Post,
    Body,
    Param,
    Delete,
    Query,
    HttpStatus,
    UseGuards,
    BadRequestException,
    Req,
    Request,
    Patch,
    UseInterceptors,
    UploadedFile,
} from '@nestjs/common';
import {
    ApiTags,
    ApiOperation,
    ApiResponse,
    ApiParam,
    ApiQuery,
    ApiBearerAuth,
    ApiBody,
    ApiConsumes,
} from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Request as ExpRequest } from 'express';
import { ResponseDto } from 'src/common/dto/response.dto';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { CloudStorageService } from 'src/common/services/cloud-storage.service';
import { ChatService } from './chat.service';
import {
    DeleteMessagesDto, DeleteScope, ForwardMessagesDto, SendMessageDto, StartConversationDto, TypingDto,
} from './dto/chat.dto';


@ApiTags('chat')
@Controller('chat')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
export class ChatController {
    constructor(
        private readonly chatService: ChatService,
        private readonly cloudStorageService: CloudStorageService,
    ) { }


    @Get('conversations')
    @ApiOperation({ summary: 'Get all conversations for the current user' })
    @ApiResponse({ status: 200, description: 'List of conversations' })
    getConversations(@Request() req: any) {
        return this.chatService.getConversations(req.user.id);
    }

    @Get('conversations/:id/messages')
    @ApiOperation({ summary: 'Get messages for a conversation' })
    @ApiResponse({ status: 200, description: 'List of messages' })
    getMessages(@Param('id') id: string, @Request() req: any) {
        return this.chatService.getMessages(id, req.user.id);
    }

    @Post('conversations')
    @ApiOperation({ summary: 'Start a new conversation' })
    @ApiResponse({ status: 201, description: 'Conversation created' })
    startConversation(@Request() req: any, @Body() dto: StartConversationDto) {
        return this.chatService.startConversation(req.user.id, dto.receiverId);
    }

    @Post('conversations/:id/messages')
    @ApiOperation({ summary: 'Send a message in a conversation' })
    @ApiResponse({ status: 201, description: 'Message sent' })
    sendMessage(@Param('id') id: string, @Request() req: any, @Body() dto: SendMessageDto) {
        return this.chatService.sendMessage(id, req.user.id, dto.content, dto.type, dto.replyToId);
    }

    @Patch('conversations/:id/read')
    @ApiOperation({ summary: 'Mark all messages as read in a conversation' })
    markAsRead(@Param('id') id: string, @Request() req: any) {
        return this.chatService.markAsRead(id, req.user.id);
    }

    @Post('conversations/:id/attachments')
    @ApiOperation({ summary: 'Send a file attachment in a conversation' })
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            properties: {
                file: { type: 'string', format: 'binary' },
                replyToId: { type: 'string', description: 'Optional: message being replied to' },
            },
        },
    })
    @ApiResponse({ status: 201, description: 'Attachment sent' })
    @UseInterceptors(FileInterceptor('file', { storage: memoryStorage() }))
    async sendAttachment(
        @Param('id') id: string,
        @Request() req: any,
        @UploadedFile() file: Express.Multer.File,
        @Body('replyToId') replyToId?: string,
    ) {
        if (!file) throw new BadRequestException('No file provided');
        // Check membership before uploading, so outsiders can't store files in the bucket.
        await this.chatService.requireCanMessage(id, req.user.id);
        const reply = typeof replyToId === 'string' && replyToId ? replyToId : undefined;
        await this.chatService.checkReplyTarget(id, reply);
        await this.cloudStorageService.isFileValid(file);
        const url = await this.cloudStorageService.uploadFile(file, 'chat-attachments');
        return this.chatService.sendAttachment(id, req.user.id, url, reply);
    }

    @Get('conversations/:id/typing')
    @ApiOperation({ summary: 'Get partner typing status' })
    @ApiResponse({ status: 200, description: 'Typing status' })
    getTypingIndicator(@Param('id') id: string, @Request() req: any) {
        return this.chatService.getTyping(id, req.user.id);
    }

    @Post('conversations/:id/typing')
    @ApiOperation({ summary: 'Send typing indicator' })
    @ApiResponse({ status: 200, description: 'Typing indicator acknowledged' })
    sendTypingIndicator(@Param('id') id: string, @Request() req: any, @Body() dto: TypingDto) {
        return this.chatService.setTyping(id, req.user.id, dto.isTyping);
    }

    @Delete('conversations/:id/messages/:messageId')
    @ApiOperation({
        summary: 'Delete a message (soft delete)',
        description: 'for=everyone (default): sender only, within an hour of sending. for=me: hides it from the caller only.',
    })
    @ApiQuery({ name: 'for', required: false, enum: ['everyone', 'me'] })
    @ApiResponse({ status: 200, description: 'Message deleted' })
    @ApiResponse({ status: 403, description: 'Not the sender, or too late to delete for everyone' })
    deleteMessage(
        @Param('id') id: string,
        @Param('messageId') messageId: string,
        @Request() req: any,
        @Query('for') scope?: string,
    ) {
        if (scope !== undefined && scope !== 'me' && scope !== 'everyone') {
            throw new BadRequestException("for must be 'me' or 'everyone'");
        }
        return this.chatService.deleteMessage(id, messageId, req.user.id, (scope ?? 'everyone') as DeleteScope);
    }

    @Post('conversations/:id/messages/delete')
    @ApiOperation({ summary: 'Delete several messages at once (soft delete)' })
    @ApiResponse({ status: 201, description: 'Messages deleted' })
    deleteMessages(@Param('id') id: string, @Request() req: any, @Body() dto: DeleteMessagesDto) {
        return this.chatService.deleteMessages(id, dto.messageIds, req.user.id, dto.for);
    }

    @Post('messages/forward')
    @ApiOperation({ summary: 'Forward messages to other conversations' })
    @ApiResponse({ status: 201, description: 'Messages forwarded' })
    forwardMessages(@Request() req: any, @Body() dto: ForwardMessagesDto) {
        return this.chatService.forwardMessages(req.user.id, dto.messageIds, dto.conversationIds);
    }

    @Get('icebreakers')
    @ApiOperation({ summary: 'Get list of icebreaker messages' })
    @ApiResponse({ status: 200, description: 'List of icebreaker suggestions' })
    getIcebreakers() {
        return this.chatService.getIcebreakers();
    }
}