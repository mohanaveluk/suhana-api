import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDefined, IsIn, IsNotEmpty, IsOptional, IsString, Matches, ValidateNested,
} from 'class-validator';

export class PersonDetailsDto {
  @ApiProperty({ example: 'Priya' })
  @IsNotEmpty() @IsString()
  name: string;

  @ApiProperty({ example: '1996-08-14', format: 'date', description: 'Date of birth (YYYY-MM-DD)' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'birthDate must be YYYY-MM-DD' })
  birthDate: string;

  @ApiPropertyOptional({ example: '14:30', description: 'Time of birth, 24-hour (HH:mm)' })
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'birthTime must be HH:mm' })
  birthTime?: string;

  @ApiPropertyOptional({ example: 'Chennai, India' })
  @IsOptional() @IsString()
  birthPlace?: string;

  @ApiPropertyOptional({ example: 'Leo' })
  @IsOptional() @IsString()
  zodiacSign?: string;
}

export class MatchHoroscopeDto {
  @ApiProperty({ type: () => PersonDetailsDto })
  @IsDefined() @ValidateNested() @Type(() => PersonDetailsDto)
  personA: PersonDetailsDto;

  @ApiProperty({
    type: () => PersonDetailsDto,
    example: { name: 'Arjun', birthDate: '1994-03-02', birthTime: '06:15', birthPlace: 'Madurai, India', zodiacSign: 'Pisces' },
  })
  @IsDefined() @ValidateNested() @Type(() => PersonDetailsDto)
  personB: PersonDetailsDto;

  @ApiPropertyOptional({ enum: ['western', 'vedic'], default: 'western', description: 'Astrological tradition to use' })
  @IsOptional() @IsIn(['western', 'vedic'])
  tradition?: 'western' | 'vedic';
}
