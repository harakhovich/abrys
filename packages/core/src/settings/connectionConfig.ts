import { compatibleProviderSchema } from './providerConfig';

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
  // Accept a pasted Azure resource URL as well as its full v1 base URL.
  if (providerNameFromUrl(url.href) === 'Azure' && ['/', ''].includes(url.pathname)) url.pathname = '/openai/v1';
  return compatibleProviderSchema.parse({
    displayName: providerNameFromUrl(url.href),
    baseUrl: url.href.replace(/\/+$/, ''),
    models: [{ modelId, label: modelId, purpose: 'chat' }],
  });
}
