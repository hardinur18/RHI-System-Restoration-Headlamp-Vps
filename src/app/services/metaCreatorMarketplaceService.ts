import { makeServerApi } from './internal/apiClient';

export type CreatorPlatform = 'instagram' | 'facebook' | 'both' | 'any';

export type CreatorMarketplaceCreator = {
  id: string | null;
  username: string | null;
  pageId: string | null;
  pageName: string | null;
  platforms: string[];
  biography: string | null;
  country: string | null;
  verified: boolean;
  onboardedStatus: string | null;
  profilePictureUrl: string | null;
  portfolioUrl: string | null;
  badges: string[];
  category: string | null;
  brandFollowsCreator: boolean;
  creatorFollowsBrand: boolean;
  messagingId: string | null;
  paidPartnershipMessagesEnabled: boolean;
  insights: Array<{
    name: string | null;
    platform: string | null;
    period: string | null;
    timeRange: string | null;
    value: number | null;
  }>;
};

export type CreatorMarketplaceReadiness = {
  ok: boolean;
  graphVersion: string;
  pageId: string | null;
  igUserId: string | null;
  tokenSource: string;
  requiredScopes: string[];
  notes: string;
  messaging: {
    ok: boolean;
    requiredScopes: string[];
    pageId: string | null;
    guardrail: string;
  };
  publicContent: {
    ok: boolean;
    requiredScopes: string[];
    guardrail: string;
  };
};

export type InstagramPublicContentItem = {
  id: string | null;
  caption: string;
  mediaType: string | null;
  mediaUrl: string | null;
  permalink: string | null;
  timestamp: string | null;
  likeCount: number | null;
  commentsCount: number | null;
};

export type InstagramPublicContentResponse = {
  source: 'instagram-public-content';
  generatedAt: string;
  hashtag: string;
  hashtagId: string | null;
  media: InstagramPublicContentItem[];
  paging?: {
    before: string | null;
    after: string | null;
    hasNext: boolean;
  };
  metadata?: {
    purpose: string;
    realDataRequiresAdvancedAccess: boolean;
  };
};

export type CreatorMarketplaceSearchResponse = {
  source: 'meta-creator-discovery';
  generatedAt: string;
  platform: CreatorPlatform;
  creators: CreatorMarketplaceCreator[];
  paging: {
    before: string | null;
    after: string | null;
    hasNext: boolean;
  };
  metadata: {
    standardAccessMayReturnTestData: boolean;
    realDataRequiresAdvancedAccess: boolean;
    tokenSource: string;
  };
};

export type CreatorPartnershipConversation = {
  id: string | null;
  updatedTime: string | null;
  messageCount: number | null;
  participants: Array<{
    id: string | null;
    username: string | null;
    name: string | null;
  }>;
  messages: Array<{
    id: string | null;
    createdTime: string | null;
    text: string;
    from: {
      id: string | null;
      username: string | null;
      name: string | null;
    } | null;
  }>;
};

export type CreatorPartnershipConversationsResponse = {
  conversations: CreatorPartnershipConversation[];
  paging: {
    before: string | null;
    after: string | null;
    hasNext: boolean;
  };
};

export function fetchCreatorMarketplaceReadiness() {
  return makeServerApi.get<CreatorMarketplaceReadiness>('/meta/creator-marketplace/readiness');
}

export function searchCreatorMarketplace(params: {
  query?: string;
  platform?: CreatorPlatform;
  country?: string;
  pageName?: string;
  username?: string;
  limit?: number;
  after?: string;
  includeMessaging?: boolean;
}) {
  return makeServerApi.get<CreatorMarketplaceSearchResponse>('/meta/creator-marketplace/creators', {
    query: params,
    timeoutMs: 20_000,
    timeoutMessage: 'Pencarian Creator Marketplace terlalu lama. Coba ulang.',
  });
}

export function searchInstagramPublicContent(params: { hashtag: string; limit?: number }) {
  return makeServerApi.get<InstagramPublicContentResponse>(
    '/meta/creator-marketplace/public-content/hashtag-search',
    {
      query: params,
      timeoutMs: 20_000,
      timeoutMessage: 'Riset hashtag Instagram terlalu lama. Coba ulang.',
    },
  );
}

export function fetchCreatorPartnershipConversations(params: {
  limit?: number;
  after?: string;
} = {}) {
  return makeServerApi.get<CreatorPartnershipConversationsResponse>(
    '/meta/creator-marketplace/partnership/conversations',
    {
      query: params,
      timeoutMs: 20_000,
      timeoutMessage: 'Percakapan partnership terlalu lama dimuat. Coba ulang.',
    },
  );
}

export function sendCreatorPartnershipMessage(input: {
  messagingId: string;
  text: string;
  clientRequestId: string;
  humanConfirmed: true;
}) {
  return makeServerApi.post<{
    success: boolean;
    duplicate: boolean;
    result: {
      messageId: string | null;
      recipientId: string;
      threadKey: string | null;
      sentAt: string;
    };
  }>('/meta/creator-marketplace/partnership/messages', input, {
    timeoutMs: 20_000,
    timeoutMessage: 'Pesan partnership terlalu lama diproses. Coba ulang sebelum mengirim ulang.',
  });
}
