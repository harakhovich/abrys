import { z } from 'zod';

export const deploymentSchema = z.object({
  vision: z.boolean().optional(),
  modelId: z.string().trim().min(1, 'Deployment name is required'),
  label: z.string().trim().min(1),
  purpose: z.enum(['chat', 'fast', 'embedding', 'any']),
});

export const azureProviderSchema = z.object({
  displayName: z.string().trim().min(1),
  endpoint: z
    .string()
    .trim()
    .url()
    .refine((value) => value.startsWith('https://'), 'Azure endpoint must be https'),
  apiMode: z.enum(['v1', 'legacy']).default('v1'),
  apiVersion: z.string().trim().optional(),
  authHeader: z.enum(['api-key', 'bearer']).default('api-key'),
  deployments: z.array(deploymentSchema).min(1, 'Add at least one deployment'),
});

export const compatibleProviderSchema = z.object({
  displayName: z.string().trim().min(1),
  baseUrl: z.string().trim().url(),
  models: z.array(deploymentSchema).min(1),
});

export const modelRefSchema = z.object({
  providerId: z.string().min(1),
  modelId: z.string().min(1),
});

export type AzureProviderInput = z.infer<typeof azureProviderSchema>;
export type CompatibleProviderInput = z.infer<typeof compatibleProviderSchema>;

export function validateAzureProvider(input: unknown) {
  return azureProviderSchema.safeParse(input);
}

export function validateCompatibleProvider(input: unknown) {
  return compatibleProviderSchema.safeParse(input);
}

export function providerErrorCopy(code: string): string {
  switch (code) {
    case 'auth':
      return 'Ключ Azure не принят';
    case 'not_found':
      return 'Deployment не найден';
    case 'rate_limit':
      return 'Слишком много запросов. Повторите чуть позже.';
    case 'content_filter':
      return 'Запрос отклонён фильтром контента Azure';
    case 'context_length':
      return 'Сообщение не помещается в окно модели';
    case 'network':
      return 'Нет сети';
    default:
      return 'Не удалось обратиться к модели';
  }
}
