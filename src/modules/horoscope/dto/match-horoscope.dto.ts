export class PersonDetailsDto {
  name: string;
  birthDate: string; // e.g., "1996-08-14"
  birthTime?: string; // e.g., "14:30"
  birthPlace?: string; // e.g., "Austin, TX"
  zodiacSign?: string;
}

export class MatchHoroscopeDto {
  personA: PersonDetailsDto;
  personB: PersonDetailsDto;
  tradition?: 'western' | 'vedic';
}