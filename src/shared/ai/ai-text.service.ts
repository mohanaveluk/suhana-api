import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';

/** The AI providers a feature can be pointed at. */
export type AiProviderName = 'claude' | 'gemini' | 'chatgpt';

export const AI_PROVIDERS: readonly AiProviderName[] = ['claude', 'gemini', 'chatgpt'];

/** Other names people use for the same providers in env files. */
const PROVIDER_ALIASES: Record<string, AiProviderName> = {
  claude: 'claude',
  anthropic: 'claude',
  gemini: 'gemini',
  google: 'gemini',
  chatgpt: 'chatgpt',
  openai: 'chatgpt',
  gpt: 'chatgpt',
};

export interface AiTextRequest {
  system: string;
  prompt: string;
  maxTokens: number;
  /** Ask the provider for a JSON-only answer where it supports that. */
  json?: boolean;
  temperature?: number;
  /** Model to use; falls back to `DEFAULT_MODELS` for the provider. */
  model?: string;
}

const DEFAULT_MODELS: Record<AiProviderName, string> = {
  claude: 'claude-sonnet-4-5',
  gemini: 'gemini-3.5-flash-lite',
  chatgpt: 'gpt-4.1-mini',
};

const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';

/**
 * One text-generation call that can go to Claude, Gemini or ChatGPT with the same
 * inputs and output (the model's text). Which provider a feature uses is read from
 * an env variable named by the caller (e.g. `HOROSCOPE_AI_PROVIDER`), so it can be
 * switched without a code change when one provider is out of credit or too costly.
 *
 * Clients are created on first use, so a missing key only matters for the provider
 * that is actually selected. ChatGPT is called over HTTPS without an SDK.
 */
@Injectable()
export class AiTextService {
  private gemini?: GoogleGenAI;

  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly anthropic?: Anthropic,
  ) {}

  /**
   * The provider to use: `override` when it names a known provider, else the value of
   * the env variable `envKey`, else `fallback`.
   */
  resolveProvider(
    envKey: string,
    override?: string | null,
    fallback: AiProviderName = 'claude',
  ): AiProviderName {
    return (
      this.parseProvider(override) ??
      this.parseProvider(this.config.get<string>(envKey)) ??
      fallback
    );
  }

  parseProvider(value?: string | null): AiProviderName | undefined {
    if (!value) return undefined;
    return PROVIDER_ALIASES[value.trim().toLowerCase()];
  }

  /** The model for `provider`: env variable `envKey` when set, else the built-in default. */
  modelFor(provider: AiProviderName, envKey?: string): string {
    const fromEnv = envKey ? this.config.get<string>(envKey)?.trim() : undefined;
    return fromEnv || DEFAULT_MODELS[provider];
  }

  /** Sends the request to `provider` and returns the model's text. Throws on any failure. */
  async generate(provider: AiProviderName, req: AiTextRequest): Promise<string> {
    const model = req.model || DEFAULT_MODELS[provider];
    switch (provider) {
      case 'claude':
        return this.generateWithClaude(model, req);
      case 'gemini':
        return this.generateWithGemini(model, req);
      case 'chatgpt':
        return this.generateWithChatGpt(model, req);
    }
  }

  private async generateWithClaude(model: string, req: AiTextRequest): Promise<string> {
    const client =
      this.anthropic ??
      new Anthropic({ apiKey: this.requireKey('CLAUDE_API_KEY') });
    const response = await client.messages.create({
      model,
      max_tokens: req.maxTokens,
      system: req.system,
      messages: [{ role: 'user', content: req.prompt }],
      ...(req.temperature != null ? { temperature: req.temperature } : {}),
    });
    const block = response.content[0];
    return block?.type === 'text' ? block.text : '';
  }

  private async generateWithGemini(model: string, req: AiTextRequest): Promise<string> {
    this.gemini ??= new GoogleGenAI({ apiKey: this.requireKey('GEMINI_API_KEY') });
    const response = await this.gemini.models.generateContent({
      model,
      contents: req.prompt,
      config: {
        systemInstruction: req.system,
        maxOutputTokens: req.maxTokens,
        ...(req.json ? { responseMimeType: 'application/json' } : {}),
        ...(req.temperature != null ? { temperature: req.temperature } : {}),
      },
    });
    if (!response.text) throw new Error('Empty response received from Gemini.');
    return response.text;
  }

  private async generateWithChatGpt(model: string, req: AiTextRequest): Promise<string> {
    const res = await fetch(OPENAI_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.requireKey('OPENAI_API_KEY')}`,
      },
      body: JSON.stringify({
        model,
        max_completion_tokens: req.maxTokens,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.prompt },
        ],
        ...(req.json ? { response_format: { type: 'json_object' } } : {}),
        ...(req.temperature != null ? { temperature: req.temperature } : {}),
      }),
    });
    const body: any = await res.json().catch(() => null);
    if (!res.ok) {
      const reason = body?.error?.message ?? res.statusText;
      throw new Error(`ChatGPT request failed (${res.status}): ${reason}`);
    }
    const text = body?.choices?.[0]?.message?.content;
    if (!text) throw new Error('Empty response received from ChatGPT.');
    return text;
  }

  private requireKey(name: string): string {
    const key = this.config.get<string>(name);
    if (!key) throw new Error(`${name} is not set.`);
    return key;
  }
}
