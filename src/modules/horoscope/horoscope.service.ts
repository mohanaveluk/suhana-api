import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI, Type, Schema } from '@google/genai';
import { MatchHoroscopeDto } from './dto/match-horoscope.dto';

export interface HoroscopeMatchResult {
  compatibilityScore: number;
  summary: string;
  emotionalCompatibility: string;
  communicationStyle: string;
  strengths: string[];
  challenges: string[];
}

@Injectable()
export class HoroscopeService {
  private readonly ai: GoogleGenAI;

  constructor(private readonly configService: ConfigService) {
    const apiKey = this.configService.getOrThrow<string>('GEMINI_API_KEY');
    this.ai = new GoogleGenAI({ apiKey });
  }

  async analyzeMatch(dto: MatchHoroscopeDto): Promise<HoroscopeMatchResult> {
    const tradition = dto.tradition ?? 'western';

    const matchSchema: Schema = {
      type: Type.OBJECT,
      properties: {
        compatibilityScore: {
          type: Type.INTEGER,
          description: 'Overall compatibility score from 0 to 100.',
        },
        summary: {
          type: Type.STRING,
          description: 'High-level overview of the pairing.',
        },
        emotionalCompatibility: {
          type: Type.STRING,
          description: 'Analysis of emotional dynamics and moon/water traits.',
        },
        communicationStyle: {
          type: Type.STRING,
          description: 'How the two individuals communicate and resolve conflict.',
        },
        strengths: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Key harmonious aspects of the match.',
        },
        challenges: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Potential friction areas and growth opportunities.',
        },
      },
      required: [
        'compatibilityScore',
        'summary',
        'emotionalCompatibility',
        'communicationStyle',
        'strengths',
        'challenges',
      ],
    };

    const prompt = `Analyze romantic and interpersonal horoscope compatibility using ${tradition} astrology:
Person A: ${JSON.stringify(dto.personA)}
Person B: ${JSON.stringify(dto.personB)}`;

    try {
      const response = await this.ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction:
            'You are an expert astrologer providing thoughtful, nuanced, and constructive compatibility readings.',
          responseMimeType: 'application/json',
          responseSchema: matchSchema,
          temperature: 0.7,
        },
      });

      if (!response.text) {
        throw new Error('Empty response received from Gemini.');
      }

      return JSON.parse(response.text) as HoroscopeMatchResult;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new InternalServerErrorException(
        `Failed to generate horoscope match: ${message}`,
      );
    }
  }
}