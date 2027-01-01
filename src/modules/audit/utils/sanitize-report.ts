import { z } from 'zod';

const reportSchema = z.object({
  pages: z
    .array(
      z.object({
        statusCode: z.number(),
        performance: z.object({ responseTimeMs: z.number(), pageSizeBytes: z.number().optional() }),
        security: z.object({ https: z.boolean() }),
        seo: z.object({
          title: z.string(),
          description: z.string(),
          h1Count: z.number(),
          headingCount: z.number().optional(),
          hasCanonical: z.boolean(),
          hasStructuredData: z.boolean(),
        }),
        accessibility: z.object({
          totalImages: z.number(),
          imagesWithoutAlt: z.number(),
          unlabeledInputs: z.number(),
          hasLanguage: z.boolean(),
        }),
      }),
    )
    .max(6),
  robots: z.object({ available: z.boolean() }),
  sitemap: z.object({ available: z.boolean() }),
  failedLinks: z.array(z.unknown()),
});

export function sanitizeAuditReport(report: unknown) {
  const data = reportSchema.parse(report);

  return {
    pages: data.pages.map((page, index) => ({
      ...page,
      pageNumber: index + 1,
      seo: {
        titleLength: page.seo.title.length,
        descriptionLength: page.seo.description.length,
        h1Count: page.seo.h1Count,
        headingCount: page.seo.headingCount,
        hasCanonical: page.seo.hasCanonical,
        hasStructuredData: page.seo.hasStructuredData,
      },
    })),
    robotsAvailable: data.robots.available,
    sitemapAvailable: data.sitemap.available,
    failedLinksCount: data.failedLinks.length,
  };
}
