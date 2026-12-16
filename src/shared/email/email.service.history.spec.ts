import { EmailService } from './email.service';

describe('EmailService — history', () => {
  const history = { emailType: 'INTEREST_SENT', fromUserId: 'a', toUserId: 'b', createdBy: 'a' };

  function setup(sendMail: jest.Mock) {
    const historyService: any = { saveEmailHistory: jest.fn().mockResolvedValue({}) };
    const service = new EmailService(historyService);
    (service as any).transporter = { sendMail };
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    return { service, historyService };
  }

  afterEach(() => jest.restoreAllMocks());

  it('records a sent email', async () => {
    const { service, historyService } = setup(jest.fn().mockResolvedValue({ messageId: 'm1', accepted: ['x'] }));
    await expect(service.sendEmail({ to: 'x@example.com', subject: 's', html: 'h', history })).resolves.toBe(true);
    expect(historyService.saveEmailHistory).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'SENT', toUserId: 'b', providerMessageId: 'm1' }),
    );
  });

  it('still records an email whose send failed, so the member sees it in the app', async () => {
    const { service, historyService } = setup(jest.fn().mockRejectedValue(new Error('domain does not accept mail')));
    await expect(service.sendEmail({ to: 'x@example.com', subject: 's', html: 'h', history })).resolves.toBe(false);
    expect(historyService.saveEmailHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'FAILED',
        toUserId: 'b',
        providerMessageId: undefined,
        metadata: expect.objectContaining({ errorMessage: 'domain does not accept mail' }),
      }),
    );
  });
});
