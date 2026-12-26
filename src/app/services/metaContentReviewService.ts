import { makeServerApi } from './internal/apiClient';

export type MetaContentReviewMetric = {
  name?: string;
  period?: string;
  values?: Array<{ value?: number; end_time?: string }>;
  title?: string;
  description?: string;
  id?: string;
};

export type MetaContentReviewResponse = {
  generatedAt: string;
  graphVersion: string;
  purpose: string;
  requiredScopes: string[];
  guardrails: string[];
  pages: Array<{
    id: string;
    name: string;
    category: string | null;
    fanCount: number | null;
    followersCount: number | null;
    posts: Array<{
      id: string | null;
      message: string;
      createdTime: string | null;
      permalink: string | null;
      from: { id: string | null; name: string | null } | null;
    }>;
    insights: MetaContentReviewMetric[];
    instagram: null | {
      id: string;
      username: string | null;
      name: string | null;
      media: Array<{
        id: string | null;
        caption: string;
        mediaType: string | null;
        permalink: string | null;
        timestamp: string | null;
        commentsCount: number | null;
        likeCount: number | null;
      }>;
      comments: Array<{
        id: string | null;
        text: string;
        timestamp: string | null;
        username: string | null;
      }>;
      insights: MetaContentReviewMetric[];
    };
  }>;
  catalogs: Array<{
    id: string | null;
    name: string;
    productCount: number | null;
    vertical: string | null;
    products: Array<{
      id?: string;
      name?: string;
      retailer_id?: string;
      availability?: string;
      price?: string;
      currency?: string;
    }>;
  }>;
  errors: Array<{ source: string; message: string }>;
};

export function fetchMetaContentReview(limit = 5) {
  return makeServerApi.get<MetaContentReviewResponse>('/meta/creator-marketplace/content-review', {
    query: { limit },
    timeoutMs: 30_000,
    timeoutMessage: 'Meta Content & Insights terlalu lama dimuat. Coba ulang.',
  });
}
