function normalizeBaseUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the canonical public base URL for payment links, seller links,
 * buyer tracking links, and OpenGraph metadata.
 * Prefers NEXT_PUBLIC_APP_URL so copied/shared links never point to an old
 * or preview origin when configured.
 */
export function getAppBaseUrl(): string {
  const configured = normalizeBaseUrl(process.env.NEXT_PUBLIC_APP_URL);
  if (configured) return configured;

  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }

  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProd) {
    const normalized = normalizeBaseUrl(`https://${vercelProd}`);
    if (normalized) return normalized;
  }

  const vercelPreview = process.env.VERCEL_URL?.trim();
  if (vercelPreview) {
    const normalized = normalizeBaseUrl(`https://${vercelPreview}`);
    if (normalized) return normalized;
  }

  return "http://localhost:3000";
}

export function buildAppUrl(path: string): string {
  const base = getAppBaseUrl();
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}
