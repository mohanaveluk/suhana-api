import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateContactDto } from './create-contact.dto';

const base = {
  firstName: 'Priya',
  lastName: 'S',
  email: 'priya@example.com',
  message: 'I would like to know more about Aurora.',
};

async function check(mobile: unknown) {
  const dto = plainToInstance(CreateContactDto, mobile === 'omit' ? base : { ...base, mobile });
  const errors = await validate(dto);
  return { dto, mobileErrors: errors.filter(e => e.property === 'mobile') };
}

describe('CreateContactDto mobile', () => {
  it.each(['omit', undefined, null, '', '   '])('accepts no number (%p)', async m => {
    const { dto, mobileErrors } = await check(m);
    expect(mobileErrors).toHaveLength(0);
    expect(dto.mobile).toBeUndefined();
  });

  it.each([
    ['9876543210', '9876543210'],
    ['98765 43210', '9876543210'],
    ['+91 98765-43210', '9876543210'],
    ['09876543210', '9876543210'],
  ])('accepts a valid number %p', async (m, stored) => {
    const { dto, mobileErrors } = await check(m);
    expect(mobileErrors).toHaveLength(0);
    expect(dto.mobile).toBe(stored);
  });

  it.each(['12345', '5876543210', '98765432101', 'abcdefghij'])('rejects %p', async m => {
    const { mobileErrors } = await check(m);
    expect(mobileErrors).toHaveLength(1);
    expect(Object.values(mobileErrors[0].constraints!)[0]).toContain('leave it blank');
  });
});
