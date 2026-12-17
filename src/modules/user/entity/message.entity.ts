import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, ManyToOne, JoinColumn,
} from 'typeorm';
import { Conversation } from './conversation.entity';

@Entity('messages')
export class Message {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Conversation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversationId' })
  conversation: Conversation;

  @Column()
  conversationId: string;

  @Column()
  senderId: string;

  @Column()
  receiverId: string;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'enum', enum: ['text', 'icebreaker', 'system', 'attachment'], default: 'text' })
  type: string;

  @Column({ type: 'text', nullable: true })
  attachmentUrl: string;

  @Column({ default: false })
  isRead: boolean;

  /** Deleted for everyone: the row is kept, but clients get no content (soft delete). */
  @Column({ type: 'datetime', nullable: true, default: null })
  deletedAt: Date | null;

  /** "Delete for me" by the sender: hidden from the sender only. */
  @Column({ default: false })
  deletedForSender: boolean;

  /** "Delete for me" by the receiver: hidden from the receiver only. */
  @Column({ default: false })
  deletedForReceiver: boolean;

  /** The message this one replies to (same conversation). */
  @Column({ type: 'varchar', length: 36, nullable: true, default: null })
  replyToId: string | null;

  /** Copied from another conversation with "Forward". */
  @Column({ default: false })
  isForwarded: boolean;

  @CreateDateColumn()
  timestamp: Date;
}
