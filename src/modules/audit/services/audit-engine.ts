import { safeFetch } from '../../website/utils/safe-fatch';
import { crawlWebsite } from '../utils/crawler';
import { analyzePage } from '../utils/page-analyzer';

async function checkFile(origin: string, path: string, check?: (url: URL) => Promise<void>) {
  const url = new URL(path, origin).href;

  try {
    const result = await safeFetch(url, check);
    const content = result.body.toString();
    const valid =
      path === '/sitemap.xml'
        ? /<(urlset|sitemapindex)\b/i.test(content)
        : !/<html\b/i.test(content);

    return {
      url,
      available: result.statusCode === 200 && valid,
      statusCode: result.statusCode,
    };
  } catch {
    return { url, available: false, statusCode: null };
  }
}

export async function runWebsiteAudit(url: string) {
  const { pages, failedLinks, check } = await crawlWebsite(url);
  const results = pages.map(analyzePage);

  const homepage = results[0];
  if (!homepage) throw new Error('No pages audited');

  const origin = new URL(homepage.url).origin;

  const [robots, sitemap] = await Promise.all([
    checkFile(origin, '/robots.txt'),
    checkFile(origin, '/sitemap.xml', check),
  ]);

  const checks = results.flatMap((page) => [
    page.security.https,
    page.performance.responseTimeMs <= 2000,
    page.seo.title.length > 0,
    page.seo.description.length > 0,
    page.seo.h1Count === 1,
    page.seo.hasCanonical,
    page.seo.hasStructuredData,
    page.accessibility.imagesWithoutAlt === 0,
    page.accessibility.unlabeledInputs === 0,
    page.accessibility.hasLanguage,
  ]);

  checks.push(robots.available, sitemap.available, failedLinks.length === 0);

  const score = Math.round((checks.filter(Boolean).length / checks.length) * 100);

  return {
    score,
    report: {
      auditedAt: new Date().toISOString(),
      websiteUrl: homepage.url,
      totalPages: results.length,
      pages: results,
      robots,
      sitemap,
      failedLinks,
    },
  };
}
