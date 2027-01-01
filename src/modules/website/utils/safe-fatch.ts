import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import * as http from 'node:http';
import * as https from 'node:https';
import { checkServerIdentity } from 'node:tls';
import * as ipaddr from 'ipaddr.js';

const MAX_REDIRECTS = 3;
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10_000;

export interface FetchResult {
  statusCode: number;
  finalUrl: string;
  headers: http.IncomingHttpHeaders;
  body: string;
  bodyBytes?: number;
  responseTimeMs: number;
}

function validateUrl(value: string): URL {
  const url = new URL(value);

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error('Unsafe website URL');
  }

  return url;
}

function isPublicIp(ip: string): boolean {
  const address = ipaddr.process(ip);

  if (address.range() !== 'unicast') return false;

  if (address instanceof ipaddr.IPv6) {
    return address.match(ipaddr.IPv6.parse('2000::'), 3);
  }

  return true;
}

async function resolvePublicIp(hostname: string) {
  const records = await lookup(hostname, { all: true });
  const record = records[0];

  if (!record || records.some((r) => !isPublicIp(r.address))) {
    throw new Error('Private or unsafe IP address blocked');
  }

  return record;
}

function requestPage(
  url: URL,
  hostname: string,
  ip: string,
  signal: AbortSignal,
): Promise<Omit<FetchResult, 'responseTimeMs'>> {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const transport = secure ? https : http;

    const options: https.RequestOptions = {
      hostname: ip,
      port: secure ? 443 : 80,
      path: url.pathname + url.search,
      method: 'GET',
      signal,
      agent: false,
      headers: {
        Host: url.host,
        'User-Agent': 'FlowPilot/1.0',
        'Accept-Encoding': 'identity',
      },
    };

    if (secure) {
      options.rejectUnauthorized = true;
      if (!isIP(hostname)) options.servername = hostname;
      options.checkServerIdentity = (_, cert) => checkServerIdentity(hostname, cert);
    }

    const req = transport.request(options, (res) => {
      const statusCode = res.statusCode ?? 0;
      const result = {
        statusCode,
        finalUrl: url.href,
        headers: res.headers,
      };

      if ([301, 302, 303, 307, 308].includes(statusCode)) {
        resolve({ ...result, body: '' });
        res.destroy();
        return;
      }

      let bytes = 0;
      const chunks: Buffer[] = [];

      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;

        if (bytes > MAX_BYTES) {
          res.destroy(new Error('Response exceeds 1 MB'));
          return;
        }

        chunks.push(chunk);
      });

      res.on('end', () => {
        resolve({
          ...result,
          bodyBytes: bytes,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });

      res.on('error', reject);
      res.on('aborted', () => reject(new Error('Response aborted')));
    });

    req.on('error', reject);
    req.end();
  });
}

export async function safeFetch(
  value: string,
  beforeRequest?: (url: URL) => Promise<void>,
): Promise<FetchResult> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const run = async (): Promise<FetchResult> => {
      let url = validateUrl(value);

      for (let i = 0; i <= MAX_REDIRECTS; i++) {
        await beforeRequest?.(url);
        const hostname = url.hostname.replace(/^\[|\]$/g, '');
        const record = await resolvePublicIp(hostname);
        controller.signal.throwIfAborted();

        const response = await requestPage(url, hostname, record.address, controller.signal);

        if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
          if (!response.headers.location || i === MAX_REDIRECTS) {
            throw new Error('Invalid or excessive redirects');
          }

          url = validateUrl(new URL(response.headers.location, url).href);
          continue;
        }

        return {
          ...response,
          responseTimeMs: Date.now() - start,
        };
      }

      throw new Error('Too many redirects');
    };

    const timeout = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => {
          reject(new Error('Website request timed out'));
        },
        { once: true },
      );
    });

    return await Promise.race([run(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
