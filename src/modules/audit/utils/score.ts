import type { analyzePage } from './page-analyzer';

type Category = 'security' | 'performance' | 'seo' | 'accessibility';
export interface Issue {
  category: Category;
  code: string;
  message: string;
  url: string | null;
}
export function scoreAudit(
  pages: ReturnType<typeof analyzePage>[],
  robots: boolean,
  sitemap: boolean,
  failedLinks: number,
) {
  const counts: Record<Category, boolean[]> = {
    security: [],
    performance: [],
    seo: [],
    accessibility: [],
  };
  const issues: Issue[] = [];
  function check(
    category: Category,
    passed: boolean,
    code: string,
    message: string,
    url: string | null = null,
  ) {
    counts[category].push(passed);
    if (!passed) issues.push({ category, code, message, url });
  }
  for (const { url, security, performance, seo, accessibility: a } of pages) {
    check('security', security.https, 'HTTPS', 'Serve this page over HTTPS.', url);
    check(
      'performance',
      performance.responseTimeMs <= 2000,
      'RESPONSE_TIME',
      'Reduce response time below two seconds.',
      url,
    );
    check('seo', !!seo.title, 'TITLE', 'Add a descriptive page title.', url);
    check('seo', !!seo.description, 'DESCRIPTION', 'Add a meta description.', url);
    check('seo', seo.h1Count === 1, 'H1', 'Use exactly one H1 heading.', url);
    check('seo', seo.hasCanonical, 'CANONICAL', 'Specify a canonical URL.', url);
    check(
      'seo',
      seo.hasStructuredData,
      'STRUCTURED_DATA',
      'Check for valid JSON-LD structured data.',
      url,
    );
    check(
      'accessibility',
      a.imagesWithoutAlt === 0,
      'ALT',
      'Provide alt attributes on images.',
      url,
    );
    check('accessibility', a.unlabeledInputs === 0, 'LABEL', 'Label form inputs.', url);
    check('accessibility', a.hasLanguage, 'LANGUAGE', 'Declare the document language.', url);
  }
  check('seo', robots, 'ROBOTS', 'Check the robots.txt file.');
  check('seo', sitemap, 'SITEMAP', 'Check the XML sitemap.');
  check('seo', failedLinks === 0, 'LINKS', 'Review unreachable internal links.');
  const percent = (values: boolean[]) =>
    values.length ? Math.round((values.filter(Boolean).length * 100) / values.length) : 0;
  const categoryScores = {
    seo: percent(counts.seo),
    security: percent(counts.security),
    performance: percent(counts.performance),
    accessibility: percent(counts.accessibility),
  };
  return { score: percent(Object.values(counts).flat()), categoryScores, issues };
}
