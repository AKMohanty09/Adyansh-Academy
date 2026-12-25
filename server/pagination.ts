export interface PaginationParams {
  enabled: boolean;
  page: number;
  limit: number;
  search: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

/**
 * Parses optional ?page=&limit=&search= query parameters.
 * Backward compatible: if neither page nor limit is supplied, enabled=false so callers
 * can return the full list without breaking existing UI components.
 */
export function parsePaginationQuery(
  query: Record<string, unknown>,
  defaults: { defaultLimit?: number; maxLimit?: number } = {},
): PaginationParams {
  const maxLimit = defaults.maxLimit ?? 200;
  const defaultLimit = defaults.defaultLimit ?? 50;
  const rawPage = query.page;
  const rawLimit = query.limit;
  const enabled = rawPage !== undefined || rawLimit !== undefined;

  const parsedPage = Number(rawPage);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.floor(parsedPage) : 1;

  const parsedLimit = Number(rawLimit);
  const limit =
    Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? Math.min(maxLimit, Math.floor(parsedLimit))
      : defaultLimit;

  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';

  return { enabled, page, limit, search };
}

export function paginateArray<T>(
  items: readonly T[],
  params: PaginationParams,
): { items: T[]; pagination: PaginationMeta } {
  const total = items.length;
  if (!params.enabled) {
    return {
      items: items as T[],
      pagination: {
        page: 1,
        limit: Math.max(1, total),
        total,
        totalPages: 1,
        hasNext: false,
        hasPrev: false,
      },
    };
  }
  const totalPages = Math.max(1, Math.ceil(total / params.limit));
  const safePage = Math.min(params.page, totalPages);
  const start = (safePage - 1) * params.limit;
  const sliced = items.slice(start, start + params.limit);
  return {
    items: sliced,
    pagination: {
      page: safePage,
      limit: params.limit,
      total,
      totalPages,
      hasNext: safePage < totalPages,
      hasPrev: safePage > 1,
    },
  };
}
