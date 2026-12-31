export const FIRECRAWL_API_URL = 'https://api.firecrawl.dev/v2';
export const FIRECRAWL_KEYS_URL = 'https://www.firecrawl.dev/app/api-keys';
export const FIRECRAWL_BILLING_URL = 'https://www.firecrawl.dev/app/billing';

/** Whether Firecrawl turns this key down. An unanswered check says no, so it never blocks. */
export const isFirecrawlKeyRejected = async (apiKey: string) => {
  try {
    const response = await fetch(`${FIRECRAWL_API_URL}/team/credit-usage`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    return response.status === 401 || response.status === 403;
  } catch {
    return false;
  }
};
