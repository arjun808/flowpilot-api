import { scoreAudit } from '../utils/score';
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

  const { score, categoryScores, issues } = scoreAudit(
    results,
    robots.available,
    sitemap.available,
    failedLinks.length,
  );
  return {
    score,
    report: {
      score,
      categoryScores,
      issues,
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
