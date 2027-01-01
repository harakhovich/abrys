import { compatibleModelDefaults, explicitChatApi } from '../llm/openaiCompatible';
import type { ChatApi, ModelCapabilities } from '../llm/types';
import { compatibleProviderSchema, type CompatibleProviderInput } from './providerConfig';

export function providerNameFromUrl(endpoint: string): string {
  const url = new URL(endpoint);
  const host = url.hostname.toLowerCase();
  if (['openai.azure.com', 'cognitiveservices.azure.com', 'services.ai.azure.com'].some((domain) => host.endsWith(`.${domain}`))) return 'Azure';
  if (['nebius.com', 'nebius.ai'].some((domain) => host === domain || host.endsWith(`.${domain}`))) return 'Nebius';
  if (host === 'api.openai.com') return 'OpenAI';
  return url.host;
}

/** New connections share the OpenAI-compatible API; the URL controls routing. */
export function compatibleModelConfig(endpoint: string, modelId: string) {
  const url = new URL(endpoint.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('invalid API URL');
  const displayName = providerNameFromUrl(url.href);
  if (displayName === 'Azure' && url.pathname === '/') url.pathname = '/openai/v1';
  return compatibleProviderSchema.parse({
    displayName,
    baseUrl: explicitChatApi(url.href) ? url.href : url.href.replace(/\/+$/, ''),
    models: [{ modelId, label: modelId, purpose: 'chat' }],
  });
}

export function compatibleModelCapabilities(
  baseUrl: string,
  modelId: string,
  purpose: CompatibleProviderInput['models'][number]['purpose'],
  checkedApi?: ChatApi,
): ModelCapabilities {
  const provider = providerNameFromUrl(baseUrl);
  const interactive = purpose === 'chat' || purpose === 'any';
  const api = explicitChatApi(baseUrl) ?? checkedApi ?? (
    interactive && (provider === 'Azure' || provider === 'Nebius') ? 'responses' : 'chat/completions'
  );
  return {
    ...compatibleModelDefaults(baseUrl, modelId),
    ...(api === 'responses' ? { responses: true } : {}),
  };
}
