import { Hono } from "npm:hono";
import { createClient } from "npm:@supabase/supabase-js@2";

import {
  META_ACCESS_TOKEN,
  META_CREATOR_PAGE_ACCESS_TOKEN,
  META_CREATOR_PAGE_ID,
  META_DM_PAGE_TOKEN_MAP,
  META_GRAPH_VERSION,
  META_IG_ACCOUNT_ID,
  META_IG_USER_ID,
} from "./meta_messaging_config.ts";
import { requireAnyMessagingPermission } from "./meta_messaging_access.ts";
import { fetchMetaJson } from "./meta_messaging_http.ts";
import { createAppSecretProof } from "./meta_messaging_signature.ts";

const app = new Hono();

const ALLOWED_PLATFORMS = new Set(["instagram", "facebook", "both", "any"]);
const DEFAULT_FIELDS = [
  "id",
  "username",
  "page_id",
  "page_name",
  "platforms",
  "biography",
  "country",
  "is_account_verified",
  "onboarded_status",
  "profile_picture_url",
  "portfolio_url",
  "badges",
  "category",
  "is_brand_following_creator",
  "is_creator_following_brand",
  "insights.metrics(total_followers).period(overall).time_range(lifetime).platform(instagram,facebook)",
].join(",");

const MESSAGING_FIELDS = [
  "messaging_id",
  "is_paid_partnership_messages_enabled",
].join(",");

type CreatorMarketplaceRecord = {
  id?: string;
  username?: string;
  page_id?: string;
  page_name?: string;
  platforms?: string[];
  biography?: string;
  country?: string;
  is_account_verified?: boolean;
  onboarded_status?: string;
  profile_picture_url?: string;
  portfolio_url?: string;
  badges?: string[];
  category?: string;
  is_brand_following_creator?: boolean;
  is_creator_following_brand?: boolean;
  messaging_id?: string;
  is_paid_partnership_messages_enabled?: boolean;
  insights?: {
    data?: Array<{
      name?: string;
      platform?: string;
      period?: string;
      time_range?: string;
      total_value?: { value?: number };
    }>;
  };
};

type InstagramPublicContentRecord = {
  id?: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  permalink?: string;
  timestamp?: string;
  like_count?: number;
  comments_count?: number;
};

type MetaContentReviewError = {
  source: string;
  message: string;
};

const META_BUSINESS_ID = Deno.env.get("META_BUSINESS_ID")?.trim() ||
  "329276652382022";

function safeGraphMessage(error: unknown) {
  const message = error instanceof Error
    ? error.message
    : "Meta Graph request gagal.";
  return message.replace(/access_token=[^&\s]+/gi, "access_token=[REDACTED]")
    .slice(0, 240);
}

async function ownedAssetGraphRequest(
  path: string,
  accessToken: string,
  params: Record<string, string>,
) {
  const url = new URL(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${path}`,
  );
  Object.entries(params).forEach(([key, value]) =>
    url.searchParams.set(key, value)
  );
  url.searchParams.set("access_token", accessToken);
  const proof = await createAppSecretProof(accessToken);
  if (proof) url.searchParams.set("appsecret_proof", proof);
  return fetchMetaJson(url.toString());
}

function pageContentCredentials() {
  const credentials = Object.entries(META_DM_PAGE_TOKEN_MAP).map((
    [pageId, accessToken],
  ) => ({ pageId, accessToken }));
  if (
    META_CREATOR_PAGE_ID &&
    META_CREATOR_PAGE_ACCESS_TOKEN &&
    !credentials.some((item) => item.pageId === META_CREATOR_PAGE_ID)
  ) {
    credentials.push({
      pageId: META_CREATOR_PAGE_ID,
      accessToken: META_CREATOR_PAGE_ACCESS_TOKEN,
    });
  }
  return credentials;
}

function resolveCreatorPageCredential() {
  if (META_CREATOR_PAGE_ACCESS_TOKEN) {
    return {
      pageId: META_CREATOR_PAGE_ID || null,
      accessToken: META_CREATOR_PAGE_ACCESS_TOKEN,
      source: "creator-page-secret" as const,
    };
  }

  if (META_CREATOR_PAGE_ID && META_DM_PAGE_TOKEN_MAP[META_CREATOR_PAGE_ID]) {
    return {
      pageId: META_CREATOR_PAGE_ID,
      accessToken: META_DM_PAGE_TOKEN_MAP[META_CREATOR_PAGE_ID],
      source: "dm-page-token-map" as const,
    };
  }

  return { pageId: null, accessToken: "", source: "missing" as const };
}

function normalizeText(value: string | undefined, maxLength = 120) {
  return (value || "").trim().slice(0, maxLength);
}

function normalizeLimit(value: string | undefined) {
  const parsed = Number(value || "12");
  if (!Number.isFinite(parsed)) return 12;
  return Math.min(25, Math.max(1, Math.trunc(parsed)));
}

function normalizeCountry(value: string | undefined) {
  const country = normalizeText(value, 2).toUpperCase();
  return /^[A-Z]{2}$/.test(country) ? country : "";
}

function sanitizeCreator(record: CreatorMarketplaceRecord) {
  const insights = Array.isArray(record.insights?.data)
    ? record.insights.data
      .map((item) => ({
        name: item?.name || null,
        platform: item?.platform || null,
        period: item?.period || null,
        timeRange: item?.time_range || null,
        value: Number.isFinite(Number(item?.total_value?.value))
          ? Number(item?.total_value?.value)
          : null,
      }))
      .filter((item) => Boolean(item.name))
    : [];

  return {
    id: record.id || null,
    username: record.username || null,
    pageId: record.page_id || null,
    pageName: record.page_name || null,
    platforms: Array.isArray(record.platforms) ? record.platforms : [],
    biography: record.biography || null,
    country: record.country || null,
    verified: Boolean(record.is_account_verified),
    onboardedStatus: record.onboarded_status || null,
    profilePictureUrl: record.profile_picture_url || null,
    portfolioUrl: record.portfolio_url || null,
    badges: Array.isArray(record.badges) ? record.badges : [],
    category: record.category || null,
    brandFollowsCreator: Boolean(record.is_brand_following_creator),
    creatorFollowsBrand: Boolean(record.is_creator_following_brand),
    messagingId: record.messaging_id || null,
    paidPartnershipMessagesEnabled: Boolean(
      record.is_paid_partnership_messages_enabled,
    ),
    insights,
  };
}

async function requireCreatorAccess(c: any) {
  return requireAnyMessagingPermission(c, ["monitoring.marketing.view"]);
}

async function requireCreatorManageAccess(c: any) {
  return requireAnyMessagingPermission(c, ["ads.manage"]);
}

async function hashAuditValue(value: string) {
  const payload = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", payload);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function createCreatorStorageClient() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi.",
    );
  }
  return createClient(supabaseUrl, serviceRoleKey);
}

async function readCreatorStorage(key: string) {
  const client = createCreatorStorageClient();
  const { data, error } = await client
    .from("kv_store_f781cd00")
    .select("value")
    .eq("key", key)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.value || null;
}

async function insertCreatorStorage(key: string, value: unknown) {
  const client = createCreatorStorageClient();
  const { error } = await client.from("kv_store_f781cd00").insert({
    key,
    value,
  });
  if (error) throw error;
}

async function writeCreatorStorage(key: string, value: unknown) {
  const client = createCreatorStorageClient();
  const { error } = await client.from("kv_store_f781cd00").upsert({
    key,
    value,
  });
  if (error) throw new Error(error.message);
}

function sanitizeStoredMessageResult(value: any) {
  return {
    messageId: typeof value?.messageId === "string" ? value.messageId : null,
    recipientId: typeof value?.recipientId === "string"
      ? value.recipientId
      : null,
    threadKey: typeof value?.threadKey === "string" ? value.threadKey : null,
    sentAt: typeof value?.sentAt === "string" ? value.sentAt : null,
  };
}

function sanitizeConversation(row: any) {
  const people = Array.isArray(row?.participants?.data)
    ? row.participants.data
    : Array.isArray(row?.participants)
    ? row.participants
    : [];
  const messages = Array.isArray(row?.messages?.data) ? row.messages.data : [];

  return {
    id: typeof row?.id === "string" ? row.id : null,
    updatedTime: typeof row?.updated_time === "string"
      ? row.updated_time
      : null,
    messageCount: Number.isFinite(Number(row?.message_count))
      ? Number(row.message_count)
      : null,
    participants: people.map((person: any) => ({
      id: typeof person?.id === "string" ? person.id : null,
      username: typeof person?.username === "string" ? person.username : null,
      name: typeof person?.name === "string" ? person.name : null,
    })),
    messages: messages.map((message: any) => ({
      id: typeof message?.id === "string" ? message.id : null,
      createdTime: typeof message?.created_time === "string"
        ? message.created_time
        : null,
      text: typeof message?.message === "string" ? message.message : "",
      from: message?.from && typeof message.from === "object"
        ? {
          id: typeof message.from.id === "string" ? message.from.id : null,
          username: typeof message.from.username === "string"
            ? message.from.username
            : null,
          name: typeof message.from.name === "string"
            ? message.from.name
            : null,
        }
        : null,
    })),
  };
}

app.get("/readiness", async (c) => {
  const access = await requireCreatorAccess(c);
  if (access.error) return access.error;

  const credential = resolveCreatorPageCredential();
  const igUserId = META_IG_USER_ID || META_IG_ACCOUNT_ID;

  return c.json({
    ok: Boolean(credential.accessToken && igUserId),
    graphVersion: META_GRAPH_VERSION,
    pageId: credential.pageId,
    igUserId: igUserId || null,
    tokenSource: credential.source,
    requiredScopes: [
      "instagram_creator_marketplace_discovery",
      "facebook_creator_marketplace_discovery",
      "instagram_basic",
      "pages_manage_metadata",
      "pages_show_list",
      "business_management",
    ],
    messaging: {
      ok: Boolean(credential.accessToken && credential.pageId),
      requiredScopes: [
        "instagram_creator_marketplace_messaging",
        "instagram_basic",
        "pages_read_user_content",
        "pages_show_list",
      ],
      pageId: credential.pageId,
      guardrail:
        "Pesan partnership hanya dikirim setelah tindakan eksplisit manusia; tidak ada bulk-send.",
    },
    publicContent: {
      ok: Boolean(credential.accessToken && igUserId),
      requiredScopes: [
        "instagram_basic",
        "pages_read_engagement",
        "Instagram Public Content Access",
      ],
      guardrail:
        "Konten publik hanya dipakai untuk riset hashtag dan inspirasi kreatif internal; tidak ada profiling individu atau penjualan ulang data.",
    },
    notes: credential.accessToken && igUserId
      ? "Credential server-side tersedia. Hasil nyata tetap memerlukan Advanced Access dan brand eligibility."
      : "Page access token atau Instagram business user ID Creator Marketplace belum lengkap.",
  });
});

app.get("/content-review", async (c) => {
  const access = await requireCreatorAccess(c);
  if (access.error) return access.error;

  const limit = Math.min(10, normalizeLimit(c.req.query("limit")));
  const errors: MetaContentReviewError[] = [];
  const credentials = pageContentCredentials();

  const pages = await Promise.all(
    credentials.slice(0, 10).map(async ({ pageId, accessToken }) => {
      let profile: any = null;
      let posts: any[] = [];
      let pageInsights: any[] = [];
      let instagram: any = null;

      try {
        profile = await ownedAssetGraphRequest(pageId, accessToken, {
          fields:
            "id,name,category,fan_count,followers_count,instagram_business_account{id,username,name}",
        });
      } catch (error) {
        errors.push({
          source: `page:${pageId}:profile`,
          message: safeGraphMessage(error),
        });
      }

      try {
        const payload = await ownedAssetGraphRequest(
          `${pageId}/feed`,
          accessToken,
          {
            fields: "id,message,created_time,from{id,name},permalink_url",
            limit: String(limit),
          },
        );
        posts = Array.isArray(payload?.data) ? payload.data : [];
      } catch (error) {
        errors.push({
          source: `page:${pageId}:content`,
          message: safeGraphMessage(error),
        });
      }

      try {
        const payload = await ownedAssetGraphRequest(
          `${pageId}/insights`,
          accessToken,
          {
            metric: "page_post_engagements",
            period: "day",
            since: new Date(Date.now() - 14 * 86_400_000).toISOString().slice(
              0,
              10,
            ),
            until: new Date().toISOString().slice(0, 10),
          },
        );
        pageInsights = Array.isArray(payload?.data) ? payload.data : [];
      } catch (error) {
        errors.push({
          source: `page:${pageId}:insights`,
          message: safeGraphMessage(error),
        });
      }

      const ig = profile?.instagram_business_account;
      if (ig?.id) {
        let media: any[] = [];
        let insights: any[] = [];
        let comments: any[] = [];

        try {
          const payload = await ownedAssetGraphRequest(
            `${ig.id}/media`,
            accessToken,
            {
              fields:
                "id,caption,media_type,permalink,timestamp,comments_count,like_count",
              limit: String(limit),
            },
          );
          media = Array.isArray(payload?.data) ? payload.data : [];
        } catch (error) {
          errors.push({
            source: `instagram:${ig.id}:media`,
            message: safeGraphMessage(error),
          });
        }

        if (media[0]?.id) {
          try {
            const payload = await ownedAssetGraphRequest(
              `${media[0].id}/comments`,
              accessToken,
              {
                fields: "id,text,timestamp,username",
                limit: String(limit),
              },
            );
            comments = Array.isArray(payload?.data) ? payload.data : [];
          } catch (error) {
            errors.push({
              source: `instagram:${ig.id}:comments`,
              message: safeGraphMessage(error),
            });
          }
        }

        if (META_ACCESS_TOKEN) {
          try {
            const payload = await ownedAssetGraphRequest(
              `${ig.id}/insights`,
              META_ACCESS_TOKEN,
              {
                metric: "reach",
                period: "day",
                since: new Date(Date.now() - 14 * 86_400_000).toISOString()
                  .slice(0, 10),
                until: new Date().toISOString().slice(0, 10),
              },
            );
            insights = Array.isArray(payload?.data) ? payload.data : [];
          } catch (error) {
            errors.push({
              source: `instagram:${ig.id}:insights`,
              message: safeGraphMessage(error),
            });
          }
        }

        instagram = {
          id: ig.id,
          username: ig.username || null,
          name: ig.name || null,
          media: media.map((item) => ({
            id: item.id || null,
            caption: typeof item.caption === "string"
              ? item.caption.slice(0, 500)
              : "",
            mediaType: item.media_type || null,
            permalink: item.permalink || null,
            timestamp: item.timestamp || null,
            commentsCount: Number.isFinite(Number(item.comments_count))
              ? Number(item.comments_count)
              : null,
            likeCount: Number.isFinite(Number(item.like_count))
              ? Number(item.like_count)
              : null,
          })),
          comments: comments.map((item) => ({
            id: item.id || null,
            text: typeof item.text === "string" ? item.text.slice(0, 300) : "",
            timestamp: item.timestamp || null,
            username: item.username || null,
          })),
          insights,
        };
      }

      return {
        id: profile?.id || pageId,
        name: profile?.name || `Page ${pageId}`,
        category: profile?.category || null,
        fanCount: Number.isFinite(Number(profile?.fan_count))
          ? Number(profile.fan_count)
          : null,
        followersCount: Number.isFinite(Number(profile?.followers_count))
          ? Number(profile.followers_count)
          : null,
        posts: posts.map((item) => ({
          id: item.id || null,
          message: typeof item.message === "string"
            ? item.message.slice(0, 600)
            : "",
          createdTime: item.created_time || null,
          permalink: item.permalink_url || null,
          from: item.from
            ? { id: item.from.id || null, name: item.from.name || null }
            : null,
        })),
        insights: pageInsights,
        instagram,
      };
    }),
  );

  let catalogs: any[] = [];
  if (META_ACCESS_TOKEN && META_BUSINESS_ID) {
    try {
      const payload = await ownedAssetGraphRequest(
        `${META_BUSINESS_ID}/owned_product_catalogs`,
        META_ACCESS_TOKEN,
        {
          fields: "id,name,product_count,vertical",
          limit: "10",
        },
      );
      const rows = Array.isArray(payload?.data) ? payload.data : [];
      catalogs = await Promise.all(rows.map(async (catalog: any) => {
        try {
          const productsPayload = await ownedAssetGraphRequest(
            `${catalog.id}/products`,
            META_ACCESS_TOKEN,
            {
              fields: "id,name,retailer_id,availability,price,currency",
              limit: String(limit),
            },
          );
          return {
            id: catalog.id || null,
            name: catalog.name || "Catalog",
            productCount: Number.isFinite(Number(catalog.product_count))
              ? Number(catalog.product_count)
              : null,
            vertical: catalog.vertical || null,
            products: Array.isArray(productsPayload?.data)
              ? productsPayload.data
              : [],
          };
        } catch (error) {
          errors.push({
            source: `catalog:${catalog.id}:products`,
            message: safeGraphMessage(error),
          });
          return {
            id: catalog.id || null,
            name: catalog.name || "Catalog",
            productCount: Number.isFinite(Number(catalog.product_count))
              ? Number(catalog.product_count)
              : null,
            vertical: catalog.vertical || null,
            products: [],
          };
        }
      }));
    } catch (error) {
      errors.push({ source: "catalogs", message: safeGraphMessage(error) });
    }
  }

  return c.json({
    generatedAt: new Date().toISOString(),
    graphVersion: META_GRAPH_VERSION,
    purpose:
      "Read-only owned asset review for CRM operations and Meta App Review evidence",
    requiredScopes: [
      "pages_show_list",
      "pages_read_engagement",
      "pages_read_user_content",
      "read_insights",
      "instagram_basic",
      "instagram_manage_insights",
      "catalog_management",
      "business_management",
    ],
    guardrails: [
      "Only business-owned assets configured on the server are queried.",
      "No token or app secret is returned to the browser.",
      "This workflow is read-only and restricted to authorized marketing staff.",
      "Public content is not sold, exported in bulk, or used for sensitive profiling.",
    ],
    pages,
    catalogs,
    errors,
  });
});

app.get("/public-content/hashtag-search", async (c) => {
  const access = await requireCreatorAccess(c);
  if (access.error) return access.error;

  const credential = resolveCreatorPageCredential();
  const igUserId = META_IG_USER_ID || META_IG_ACCOUNT_ID;
  if (!credential.accessToken || !igUserId) {
    return c.json({
      error: "Credential Instagram Public Content belum lengkap di server.",
      code: "INSTAGRAM_PUBLIC_CONTENT_NOT_CONFIGURED",
    }, 503);
  }

  const hashtag = normalizeText(c.req.query("hashtag"), 80)
    .replace(/^#+/, "")
    .replace(/[^\p{L}\p{N}_]/gu, "");
  const limit = normalizeLimit(c.req.query("limit"));
  if (!hashtag) {
    return c.json({
      error: "Hashtag wajib diisi tanpa spasi atau simbol lain.",
    }, 400);
  }

  try {
    const searchUrl = new URL(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${
        encodeURIComponent(igUserId)
      }/ig_hashtag_search`,
    );
    searchUrl.searchParams.set("user_id", igUserId);
    searchUrl.searchParams.set("q", hashtag);
    searchUrl.searchParams.set("access_token", credential.accessToken);
    const proof = await createAppSecretProof(credential.accessToken);
    if (proof) searchUrl.searchParams.set("appsecret_proof", proof);

    const searchPayload = await fetchMetaJson(searchUrl.toString());
    const hashtagId = Array.isArray(searchPayload?.data)
      ? searchPayload.data[0]?.id
      : null;
    if (!hashtagId) {
      return c.json({
        source: "instagram-public-content",
        generatedAt: new Date().toISOString(),
        hashtag,
        hashtagId: null,
        media: [],
      });
    }

    const mediaUrl = new URL(
      `https://graph.facebook.com/${META_GRAPH_VERSION}/${
        encodeURIComponent(hashtagId)
      }/recent_media`,
    );
    mediaUrl.searchParams.set("user_id", igUserId);
    mediaUrl.searchParams.set(
      "fields",
      "id,caption,media_type,media_url,permalink,timestamp,like_count,comments_count",
    );
    mediaUrl.searchParams.set("limit", String(limit));
    mediaUrl.searchParams.set("access_token", credential.accessToken);
    if (proof) mediaUrl.searchParams.set("appsecret_proof", proof);

    const mediaPayload = await fetchMetaJson(mediaUrl.toString());
    const media = Array.isArray(mediaPayload?.data)
      ? mediaPayload.data.map((item: InstagramPublicContentRecord) => ({
        id: item.id || null,
        caption: item.caption || "",
        mediaType: item.media_type || null,
        mediaUrl: item.media_url || null,
        permalink: item.permalink || null,
        timestamp: item.timestamp || null,
        likeCount: Number.isFinite(Number(item.like_count))
          ? Number(item.like_count)
          : null,
        commentsCount: Number.isFinite(Number(item.comments_count))
          ? Number(item.comments_count)
          : null,
      }))
      : [];

    return c.json({
      source: "instagram-public-content",
      generatedAt: new Date().toISOString(),
      hashtag,
      hashtagId,
      media,
      paging: {
        before: mediaPayload?.paging?.cursors?.before || null,
        after: mediaPayload?.paging?.cursors?.after || null,
        hasNext: Boolean(mediaPayload?.paging?.next),
      },
      metadata: {
        purpose: "Riset hashtag untuk Creative Lab internal",
        realDataRequiresAdvancedAccess: true,
      },
    });
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "Instagram Public Content request gagal.";
    const normalized = message.toLowerCase();
    const permissionRelated = normalized.includes("permission") ||
      normalized.includes("access");
    return c.json({
      error: message,
      code: permissionRelated
        ? "INSTAGRAM_PUBLIC_CONTENT_PERMISSION_REQUIRED"
        : "INSTAGRAM_PUBLIC_CONTENT_UPSTREAM_ERROR",
      nextAction: permissionRelated
        ? "Selesaikan App Review untuk Instagram Public Content Access."
        : "Periksa Instagram business account, token, dan hashtag.",
    }, permissionRelated ? 403 : 502);
  }
});

app.get("/creators", async (c) => {
  const access = await requireCreatorAccess(c);
  if (access.error) return access.error;

  const credential = resolveCreatorPageCredential();
  const igUserId = META_IG_USER_ID || META_IG_ACCOUNT_ID;
  if (!credential.accessToken || !igUserId) {
    return c.json({
      error: "Credential Creator Marketplace belum lengkap di server.",
      code: "CREATOR_MARKETPLACE_NOT_CONFIGURED",
    }, 503);
  }

  const platformInput = normalizeText(c.req.query("platform"), 16)
    .toLowerCase();
  const platform = ALLOWED_PLATFORMS.has(platformInput) ? platformInput : "any";
  const query = normalizeText(c.req.query("query"));
  const country = normalizeCountry(c.req.query("country"));
  const pageName = normalizeText(c.req.query("pageName"));
  const username = normalizeText(c.req.query("username"));
  const includeMessaging = c.req.query("includeMessaging") === "true";
  const after = normalizeText(c.req.query("after"), 512);
  const limit = normalizeLimit(c.req.query("limit"));

  const url = new URL(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${
      encodeURIComponent(igUserId)
    }/creator_marketplace_creators`,
  );
  url.searchParams.set("access_token", credential.accessToken);
  url.searchParams.set(
    "fields",
    includeMessaging ? `${DEFAULT_FIELDS},${MESSAGING_FIELDS}` : DEFAULT_FIELDS,
  );
  url.searchParams.set("platform", platform);
  url.searchParams.set("limit", String(limit));
  if (query) url.searchParams.set("query", query);
  if (country) {
    url.searchParams.set("creator_countries", JSON.stringify([country]));
  }
  if (pageName) url.searchParams.set("page_name", pageName);
  if (username) url.searchParams.set("username", username);
  if (after) url.searchParams.set("after", after);

  const proof = await createAppSecretProof(credential.accessToken);
  if (proof) url.searchParams.set("appsecret_proof", proof);

  try {
    const payload = await fetchMetaJson(url.toString());
    const rows = Array.isArray(payload?.data)
      ? payload.data.map((record: CreatorMarketplaceRecord) =>
        sanitizeCreator(record)
      )
      : [];

    return c.json({
      source: "meta-creator-discovery",
      generatedAt: new Date().toISOString(),
      platform,
      query: { query, country, pageName, username, limit, includeMessaging },
      creators: rows,
      paging: {
        before: payload?.paging?.cursors?.before || null,
        after: payload?.paging?.cursors?.after || null,
        hasNext: Boolean(payload?.paging?.next),
      },
      metadata: {
        standardAccessMayReturnTestData: true,
        realDataRequiresAdvancedAccess: true,
        tokenSource: credential.source,
      },
    });
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "Creator Marketplace request gagal.";
    const normalized = message.toLowerCase();
    const permissionRelated = normalized.includes("permission") ||
      normalized.includes("access");
    return c.json({
      error: message,
      code: permissionRelated
        ? "CREATOR_MARKETPLACE_PERMISSION_REQUIRED"
        : "CREATOR_MARKETPLACE_UPSTREAM_ERROR",
      nextAction: permissionRelated
        ? "Tambahkan instagram_creator_marketplace_discovery ke login dan App Review."
        : "Periksa eligibility brand, Page token, dan Instagram business account.",
    }, permissionRelated ? 403 : 502);
  }
});

app.get("/partnership/conversations", async (c) => {
  const access = await requireCreatorAccess(c);
  if (access.error) return access.error;

  const credential = resolveCreatorPageCredential();
  if (!credential.accessToken || !credential.pageId) {
    return c.json({
      error:
        "Page ID atau Page access token Creator Marketplace belum lengkap.",
      code: "CREATOR_MESSAGING_NOT_CONFIGURED",
    }, 503);
  }

  const limit = normalizeLimit(c.req.query("limit"));
  const after = normalizeText(c.req.query("after"), 512);
  const url = new URL(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${
      encodeURIComponent(credential.pageId)
    }/conversations`,
  );
  url.searchParams.set("platform", "instagram");
  url.searchParams.set("folder", "partnership");
  url.searchParams.set(
    "fields",
    "id,updated_time,message_count,participants{id,name,username},messages.limit(20){id,created_time,from,to,message}",
  );
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("access_token", credential.accessToken);
  if (after) url.searchParams.set("after", after);

  const proof = await createAppSecretProof(credential.accessToken);
  if (proof) url.searchParams.set("appsecret_proof", proof);

  try {
    const payload = await fetchMetaJson(url.toString());
    return c.json({
      conversations: Array.isArray(payload?.data)
        ? payload.data.map((row: any) => sanitizeConversation(row))
        : [],
      paging: {
        before: payload?.paging?.cursors?.before || null,
        after: payload?.paging?.cursors?.after || null,
        hasNext: Boolean(payload?.paging?.next),
      },
    });
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "Percakapan partnership gagal dimuat.";
    return c.json({
      error: message,
      code: "CREATOR_PARTNERSHIP_CONVERSATIONS_ERROR",
      nextAction:
        "Pastikan scope messaging, onboarding brand, Page token, dan test account sudah benar.",
    }, 502);
  }
});

app.post("/partnership/messages", async (c) => {
  const access = await requireCreatorManageAccess(c);
  if (access.error) return access.error;

  const body = await c.req.json().catch(() => ({}));
  const messagingId = normalizeText(
    typeof body?.messagingId === "string" ? body.messagingId : "",
    256,
  );
  const text = normalizeText(
    typeof body?.text === "string" ? body.text : "",
    2_000,
  );
  const clientRequestId = normalizeText(
    typeof body?.clientRequestId === "string" ? body.clientRequestId : "",
    128,
  );
  const humanConfirmed = body?.humanConfirmed === true;

  if (!messagingId || !text || !clientRequestId) {
    return c.json({
      error: "messagingId, text, dan clientRequestId wajib diisi.",
    }, 400);
  }
  if (!humanConfirmed) {
    return c.json({
      error: "Konfirmasi manusia wajib sebelum mengirim pesan partnership.",
      code: "HUMAN_CONFIRMATION_REQUIRED",
    }, 400);
  }

  const credential = resolveCreatorPageCredential();
  if (!credential.accessToken || !credential.pageId) {
    return c.json({
      error:
        "Page ID atau Page access token Creator Marketplace belum lengkap.",
      code: "CREATOR_MESSAGING_NOT_CONFIGURED",
    }, 503);
  }

  const idempotencyHash = await hashAuditValue(clientRequestId);
  const idempotencyKey = `meta:creator-marketplace:message:${idempotencyHash}`;
  let existing: any;
  try {
    existing = await readCreatorStorage(idempotencyKey);
  } catch (storageError) {
    return c.json({
      error: storageError instanceof Error
        ? storageError.message
        : "Penyimpanan audit tidak tersedia.",
      code: "CREATOR_AUDIT_UNAVAILABLE",
    }, 503);
  }
  if (existing?.status === "completed") {
    return c.json({
      success: true,
      duplicate: true,
      result: sanitizeStoredMessageResult(existing),
    });
  }
  if (existing) {
    return c.json({
      error:
        "Permintaan dengan clientRequestId ini sudah sedang atau pernah diproses.",
      code: "CREATOR_MESSAGE_IDEMPOTENCY_CONFLICT",
      status: existing?.status || "unknown",
    }, 409);
  }

  const reservation = {
    status: "pending",
    actorId: access.requester.authUser.id,
    actorName: access.requester.actorName,
    recipientHash: await hashAuditValue(messagingId),
    messageHash: await hashAuditValue(text),
    messageLength: text.length,
    channel: "instagram_creator_marketplace_partnership",
    createdAt: new Date().toISOString(),
  };
  try {
    await insertCreatorStorage(idempotencyKey, reservation);
  } catch (storageError: any) {
    return c.json({
      error: storageError?.code === "23505"
        ? "Permintaan yang sama sudah diproses oleh request lain."
        : storageError?.message || "Reservasi audit gagal.",
      code: storageError?.code === "23505"
        ? "CREATOR_MESSAGE_IDEMPOTENCY_CONFLICT"
        : "CREATOR_AUDIT_UNAVAILABLE",
    }, storageError?.code === "23505" ? 409 : 503);
  }

  const url = new URL(
    `https://graph.facebook.com/${META_GRAPH_VERSION}/${
      encodeURIComponent(credential.pageId)
    }/messages`,
  );
  url.searchParams.set("access_token", credential.accessToken);
  const proof = await createAppSecretProof(credential.accessToken);
  if (proof) url.searchParams.set("appsecret_proof", proof);

  try {
    const payload = await fetchMetaJson(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { id: messagingId },
        message: { text },
        folder: "PARTNERSHIP",
      }),
    });

    const result = {
      messageId: payload?.message_id || null,
      recipientId: payload?.recipient_id || messagingId,
      threadKey: payload?.thread_key || null,
      sentAt: new Date().toISOString(),
    };
    await writeCreatorStorage(idempotencyKey, {
      ...reservation,
      ...result,
      status: "completed",
      completedAt: new Date().toISOString(),
    }).catch((auditError) => {
      console.warn(
        "[CreatorMarketplace] Audit log gagal disimpan.",
        auditError instanceof Error ? auditError.message : auditError,
      );
    });

    return c.json({ success: true, duplicate: false, result });
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "Pesan partnership gagal dikirim.";
    await writeCreatorStorage(idempotencyKey, {
      ...reservation,
      status: "failed",
      failedAt: new Date().toISOString(),
      errorHash: await hashAuditValue(message),
    }).catch(() => undefined);
    return c.json({
      error: message,
      code: "CREATOR_PARTNERSHIP_SEND_ERROR",
      nextAction:
        "Periksa eligibility creator, batas pengiriman, permission, dan Page token.",
    }, 502);
  }
});

export default app;
