import { GUARDS_METADATA } from '@nestjs/common/constants';
import { EmailHistoryController } from './email-history.controller';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { ROLES_KEY } from 'src/common/decorators/roles.decorator';

const proto = EmailHistoryController.prototype as any;
const guardsOf = (h: string) => Reflect.getMetadata(GUARDS_METADATA, proto[h]) ?? [];

describe('EmailHistoryController guards', () => {
  it('creating a record is admin-only', () => {
    expect(guardsOf('create')).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, proto.create)).toEqual(['admin']);
  });

  it.each(['getSentByMe', 'getReceivedByMe', 'getNotifications', 'getConversation', 'findById', 'markRead', 'markAllAsRead', 'markOpened'])(
    '%s needs a signed-in member',
    (h) => expect(guardsOf(h)).toEqual([JwtAuthGuard]),
  );

  it('passes the caller to every per-email route', () => {
    const svc = {
      findByGuid: jest.fn(), markAsRead: jest.fn(), markAsOpened: jest.fn(), getConversation: jest.fn(),
    };
    const ctl = new EmailHistoryController(svc as any);
    const member = { user: { id: 'me', role: 'registered' } };
    const admin = { user: { id: 'a', role: 'admin' } };
    ctl.findById('g', member);
    ctl.findById('g', admin);
    ctl.markRead(1, member);
    ctl.markOpened(2, member);
    ctl.getConversation('x', 'y', member);
    expect(svc.findByGuid).toHaveBeenNthCalledWith(1, 'g', 'me', false);
    expect(svc.findByGuid).toHaveBeenNthCalledWith(2, 'g', 'a', true);
    expect(svc.markAsRead).toHaveBeenCalledWith(1, 'me');
    expect(svc.markAsOpened).toHaveBeenCalledWith(2, 'me');
    expect(svc.getConversation).toHaveBeenCalledWith('x', 'y', 'me', false);
  });
});
