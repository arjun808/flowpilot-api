import robotsParser from 'robots-parser';
import * as cheerio from 'cheerio';
import { safeFetch } from '../../website/utils/safe-fatch';

const MAX_INTERNAL_PAGES = 5;

type Page = Awaited<ReturnType<typeof safeFetch>>;

export async function crawlWebsite(url: string) {
  const policies = new Map<string, ReturnType<typeof robotsParser>>();
  async function check(url: URL) {
    let policy = policies.get(url.origin);
    if (!policy) {
      const robotsUrl = new URL('/robots.txt', url).href;
      const response = await safeFetch(robotsUrl);
      if (
        response.statusCode !== 404 &&
        response.statusCode !== 410 &&
        (response.statusCode < 200 || response.statusCode >= 300)
      )
        throw new Error('Cannot verify robots policy');
      policy = robotsParser(robotsUrl, response.statusCode === 200 ? response.body : '');
      policies.set(url.origin, policy);
    }
    if (!policy.isAllowed(url.href, 'FlowPilot')) throw new Error('Blocked by robots.txt');
  }
  const homepage = await safeFetch(url, check);

  if (homepage.statusCode < 200 || homepage.statusCode >= 300) {
    throw new Error('Homepage is not reachable');
  }

  const origin = new URL(homepage.finalUrl).origin;
  const $ = cheerio.load(homepage.body.toString());

  const links = new Set<string>();
  const homeUrl = new URL(homepage.finalUrl);
  homeUrl.hash = '';

  $('a[href]').each((_, element) => {
    if (links.size >= MAX_INTERNAL_PAGES) return false;

    const href = $(element).attr('href');
    if (!href) return;

    try {
      const link = new URL(href, homepage.finalUrl);
      link.hash = '';

      if (
        link.origin === origin &&
        link.href !== homeUrl.href &&
        !/\.(pdf|png|jpg|jpeg|zip|svg|mp4)$/i.test(link.pathname)
      ) {
        links.add(link.href);
      }
    } catch {
      // Ignore invalid URLs.
    }
  });

  const pages: Page[] = [homepage];
  const failedLinks: { url: string; reason: string }[] = [];

  for (const link of links) {
    try {
      const page = await safeFetch(link, async (target) => {
        if (target.origin !== origin) throw new Error('External redirect');
        await check(target);
      });

      if (new URL(page.finalUrl).origin !== origin) {
        continue;
      }

      if (page.statusCode >= 400) {
        failedLinks.push({ url: link, reason: `HTTP ${page.statusCode}` });
        continue;
      }

      const contentType = String(page.headers['content-type'] ?? '');
      if (contentType.includes('text/html')) {
        pages.push(page);
      }
    } catch {
      failedLinks.push({ url: link, reason: 'Request failed' });
    }
  }

  return { pages, failedLinks, check };
}
