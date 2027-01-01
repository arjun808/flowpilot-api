import * as cheerio from 'cheerio';
import type { safeFetch } from '../../website/utils/safe-fatch';

type Page = Awaited<ReturnType<typeof safeFetch>>;

export function analyzePage(page: Page) {
  const $ = cheerio.load(page.body.toString());

  const title = $('title').first().text().trim();
  const description = $('meta[name="description"]').attr('content')?.trim() ?? '';

  const imagesWithoutAlt = $('img:not([alt])').length;

  const unlabeledInputs = $(
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea',
  ).filter((_, element) => {
    const input = $(element);
    const id = input.attr('id');

    const hasLabel =
      !!id &&
      $('label')
        .toArray()
        .some((label) => $(label).attr('for') === id);

    return (
      !hasLabel &&
      !input.closest('label').length &&
      !input.attr('aria-label') &&
      !input.attr('aria-labelledby')
    );
  }).length;

  const hasStructuredData = $('script[type="application/ld+json"]')
    .toArray()
    .some((element) => {
      try {
        const data = JSON.parse($(element).text());
        return data !== null && typeof data === 'object';
      } catch {
        return false;
      }
    });

  return {
    url: page.finalUrl,
    statusCode: page.statusCode,
    performance: {
      responseTimeMs: page.responseTimeMs,
      pageSizeBytes: page.bodyBytes ?? Buffer.byteLength(page.body),
    },
    security: {
      https: new URL(page.finalUrl).protocol === 'https:',
    },
    seo: {
      title,
      description,
      h1Count: $('h1').length,
      headingCount: $('h1,h2,h3,h4,h5,h6').length,
      hasCanonical: !!$('link[rel="canonical"]').attr('href'),
      hasStructuredData,
    },
    accessibility: {
      totalImages: $('img').length,
      imagesWithoutAlt,
      unlabeledInputs,
      hasLanguage: !!$('html').attr('lang'),
    },
  };
}
