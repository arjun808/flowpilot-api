import { z } from 'zod';

export const createWebsiteSchema = z.object({
  name: z.string().trim().min(2).max(100),
  url: z
    .string()
    .trim()
    .url()
    .max(2048)
    .refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.port
      );
    }, 'Enter a valid public HTTP or HTTPS URL')
    .transform((value) => new URL(value).origin),
});

export type CreateWebsiteInput = z.infer<typeof createWebsiteSchema>;

export const editWebsiteSchema = createWebsiteSchema
  .partial()
  .strict()
  .refine(
    (value) => value.name !== undefined || value.url !== undefined,
    'Provide a website name or URL',
  );
export type EditWebsiteInput = z.infer<typeof editWebsiteSchema>;
