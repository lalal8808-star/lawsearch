import { describe, expect, it } from 'vitest';
import { engineLabel, GENERATION_MODEL_LABEL } from './model';

describe('engineLabel', () => {
  it('drops the provider prefix for current and older jobs', () => {
    expect(GENERATION_MODEL_LABEL).toBe('claude-opus-5.6');
    expect(engineLabel('openai/gpt-6.1-sol')).toBe('gpt-6.1-sol');
    expect(engineLabel('gpt-5.6-sol')).toBe('gpt-5.6-sol');
  });
});
