import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';

/** The web apps rely on `code` to choose the next step (register, verify, sign in…). */
describe('AllExceptionsFilter — error body', () => {
  const logger: any = { error: jest.fn() };
  const filter = new AllExceptionsFilter(logger);
  const run = (exception: unknown) => {
    const json = jest.fn();
    const res: any = { status: jest.fn(() => ({ json })) };
    const host: any = { switchToHttp: () => ({ getRequest: () => ({ method: 'POST', url: '/x' }), getResponse: () => res }) };
    filter.catch(exception, host);
    return { status: res.status.mock.calls[0][0], body: json.mock.calls[0][0] };
  };

  it('passes a machine-readable code through, with the message', () => {
    const { status, body } = run(new NotFoundException({ statusCode: 404, code: 'NO_PROVIDER_ACCOUNT', message: 'No provider account.' }));
    expect(status).toBe(404);
    expect(body).toMatchObject({ statusCode: 404, code: 'NO_PROVIDER_ACCOUNT', message: 'No provider account.' });
  });

  it('responses without a code are unchanged (no code key)', () => {
    const { body } = run(new ConflictException('Email already exist'));
    expect(body.message).toBe('Email already exist');
    expect(body).not.toHaveProperty('code');
  });

  it('validation errors still return the first message', () => {
    const { body } = run(new BadRequestException(['email must be an email', 'other']));
    expect(body.message).toBe('email must be an email');
    expect(body).not.toHaveProperty('code');
  });

  it('ignores anything that is not a short UPPER_SNAKE code', () => {
    const { body } = run(new BadRequestException({ message: 'x', code: '<script>' }));
    expect(body).not.toHaveProperty('code');
  });
});
