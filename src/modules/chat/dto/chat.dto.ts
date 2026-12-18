import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID,
} from 'class-validator';

export class SendMessageDto {
  @ApiProperty({ example: 'Hello! How are you?' })
  @IsNotEmpty() @IsString()
  content: string;

  @ApiPropertyOptional({ enum: ['text', 'icebreaker', 'system'], default: 'text' })
  @IsOptional() @IsEnum(['text', 'icebreaker', 'system'])
  type?: string;

  @ApiPropertyOptional({ description: 'Id of the message in this conversation being replied to' })
  @IsOptional() @IsUUID()
  replyToId?: string;
}

export type DeleteScope = 'me' | 'everyone';

export class DeleteMessagesDto {
  @ApiProperty({ type: [String], description: 'Messages in this conversation (max 100)' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('all', { each: true })
  messageIds: string[];

  @ApiProperty({ enum: ['me', 'everyone'] })
  @IsIn(['me', 'everyone'])
  for: DeleteScope;
}

export class ForwardMessagesDto {
  @ApiProperty({ type: [String], description: 'Messages to forward, in order (max 10)' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsUUID('all', { each: true })
  messageIds: string[];

  @ApiProperty({ type: [String], description: 'Conversations to forward to (max 5)' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @IsUUID('all', { each: true })
  conversationIds: string[];
}

export class StartConversationDto {
  @ApiProperty({ description: 'User ID of the person to chat with' })
  @IsNotEmpty() @IsString()
  receiverId: string;
}

export class TypingDto {
  @ApiProperty({ description: 'Whether the user is currently typing' })
  isTyping: boolean;
}
