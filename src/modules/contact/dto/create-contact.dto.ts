import { IsEmail, IsNotEmpty, IsOptional, Matches, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateContactDto {
  @ApiProperty({
    example: 'John Doe',
    description: 'first name of the contact',
  })
  @IsNotEmpty()
  @MinLength(2)
  firstName: string;

  @ApiProperty({
    example: 'Doe',
    description: 'last name of the contact (an initial is fine)',
  })
  @IsNotEmpty()
  lastName: string;


  @ApiProperty({
    example: 'john.doe@example.com',
    description: 'Email address',
  })
  @IsEmail({}, {
    message: 'Please provide a valid email address'
  })
  @Matches(
    /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/,
    {
      message: 'Invalid email format. Example: user@example.com'
    }
  )
  email: string;

  // Optional (the column is nullable). Blank, null or missing is stored as
  // null; a number, when given, must be an Indian 10-digit mobile — the same
  // rule as the website and the app. Spaces, dashes and a +91 / 0 prefix are
  // tolerated and removed.
  @ApiPropertyOptional({
    example: '9876543210',
    description: 'Mobile number (optional, Indian 10-digit)',
  })
  @Transform(({ value }) => {
    if (value === null || value === undefined) return undefined;
    const digits = String(value).replace(/[\s()-]/g, '').replace(/^(\+91|0)(?=\d{10}$)/, '');
    return digits === '' ? undefined : digits;
  })
  @IsOptional()
  @Matches(/^[6-9]\d{9}$/, {
    message: 'Please enter a valid 10-digit mobile number, or leave it blank',
  })
  mobile?: string;

  @ApiProperty({
    example: 'I would like to inquire about your services...',
    description: 'Message content',
  })
  @IsNotEmpty()
  @MinLength(10)
  message: string;

  
  @ApiProperty({
    example: 'I would like to inquire about your services...',
    description: 'Message subject',
  })
  @IsOptional()
  subject: string;
}