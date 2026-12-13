import { FormEvent, useEffect, useState } from 'react';
import {
  BadgeCheck,
  ExternalLink,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';

import { Badge } from '@/app/components/ui/badge';
import { Button } from '@/app/components/ui/button';
import { Card } from '@/app/components/ui/card';
import {
  CreatorMarketplaceCreator,
  CreatorMarketplaceReadiness,
  CreatorPartnershipConversation,
  CreatorPlatform,
  InstagramPublicContentItem,
  fetchCreatorPartnershipConversations,
  fetchCreatorMarketplaceReadiness,
  searchCreatorMarketplace,
  searchInstagramPublicContent,
  sendCreatorPartnershipMessage,
} from '@/app/services/metaCreatorMarketplaceService';

const PLATFORM_OPTIONS: Array<{ value: CreatorPlatform; label: string }> = [
  { value: 'any', label: 'Facebook + Instagram' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'both', label: 'Aktif di keduanya' },
];

function getCreatorName(creator: CreatorMarketplaceCreator) {
  return creator.username ? `@${creator.username}` : creator.pageName || 'Creator tanpa nama';
}

function formatMetric(value: number | null) {
  if (value === null) return null;
  return new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function CreatorCard({
  creator,
  onMessage,
}: {
  creator: CreatorMarketplaceCreator;
  onMessage: (creator: CreatorMarketplaceCreator) => void;
}) {
  const profileUrl = creator.username
    ? `https://www.instagram.com/${encodeURIComponent(creator.username)}/`
    : creator.pageId
      ? `https://www.facebook.com/${encodeURIComponent(creator.pageId)}`
      : null;
  const followerInsights = creator.insights.filter((insight) => insight.name === 'total_followers');

  return (
    <Card className="overflow-hidden border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="p-5">
        <div className="flex items-start gap-4">
          {creator.profilePictureUrl ? (
            <img
              src={creator.profilePictureUrl}
              alt=""
              className="h-14 w-14 rounded-full border border-slate-200 object-cover dark:border-slate-700"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300">
              <Users className="h-6 w-6" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate font-semibold text-slate-950 dark:text-slate-100">
                {getCreatorName(creator)}
              </h3>
              {creator.verified ? <BadgeCheck className="h-4 w-4 text-blue-600" aria-label="Verified" /> : null}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {[creator.country, creator.category].filter(Boolean).join(' • ') || 'Profil Creator Marketplace'}
            </p>
          </div>
        </div>

        <p className="mt-4 line-clamp-3 min-h-16 text-sm leading-6 text-slate-600 dark:text-slate-300">
          {creator.biography || 'Bio tidak dibagikan oleh creator.'}
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          {creator.platforms.map((platform) => (
            <Badge key={platform} variant="outline">{platform}</Badge>
          ))}
          {creator.onboardedStatus ? <Badge variant="outline">{creator.onboardedStatus}</Badge> : null}
          {creator.badges.slice(0, 3).map((badge) => (
            <Badge key={badge} variant="outline">{badge}</Badge>
          ))}
          {followerInsights.map((insight, index) => (
            <Badge key={`${insight.platform || 'unknown'}-${index}`} variant="outline">
              {insight.platform || 'Platform'}: {formatMetric(insight.value) || '—'} followers
            </Badge>
          ))}
          {creator.brandFollowsCreator ? <Badge variant="outline">Brand mengikuti</Badge> : null}
          {creator.creatorFollowsBrand ? <Badge variant="outline">Creator mengikuti brand</Badge> : null}
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {profileUrl ? (
            <Button asChild size="sm" variant="outline">
              <a href={profileUrl} target="_blank" rel="noreferrer">
                Buka profil <ExternalLink className="ml-2 h-3.5 w-3.5" />
              </a>
            </Button>
          ) : null}
          {creator.portfolioUrl ? (
            <Button asChild size="sm" variant="outline">
              <a href={creator.portfolioUrl} target="_blank" rel="noreferrer">Portfolio</a>
            </Button>
          ) : null}
          {creator.messagingId && creator.paidPartnershipMessagesEnabled ? (
            <Button size="sm" onClick={() => onMessage(creator)}>
              <MessageCircle className="mr-2 h-3.5 w-3.5" /> Pesan partnership
            </Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

export function CreatorMarketplacePage() {
  const [readiness, setReadiness] = useState<CreatorMarketplaceReadiness | null>(null);
  const [query, setQuery] = useState('otomotif mobil');
  const [platform, setPlatform] = useState<CreatorPlatform>('any');
  const [country, setCountry] = useState('ID');
  const [includeMessaging, setIncludeMessaging] = useState(false);
  const [creators, setCreators] = useState<CreatorMarketplaceCreator[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedCreator, setSelectedCreator] = useState<CreatorMarketplaceCreator | null>(null);
  const [messageText, setMessageText] = useState('');
  const [messageConfirmed, setMessageConfirmed] = useState(false);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [messageStatus, setMessageStatus] = useState<string | null>(null);
  const [conversations, setConversations] = useState<CreatorPartnershipConversation[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [hashtag, setHashtag] = useState('detailingmobil');
  const [publicContent, setPublicContent] = useState<InstagramPublicContentItem[]>([]);
  const [loadingPublicContent, setLoadingPublicContent] = useState(false);
  const [publicContentStatus, setPublicContentStatus] = useState<string | null>(null);

  useEffect(() => {
    void fetchCreatorMarketplaceReadiness()
      .then(setReadiness)
      .catch((requestError) => setError(requestError instanceof Error ? requestError.message : 'Readiness gagal.'));
  }, []);

  const runSearch = async (append = false) => {
    append ? setLoadingMore(true) : setLoading(true);
    setError(null);
    try {
      const response = await searchCreatorMarketplace({
        query: query.trim() || undefined,
        platform,
        country: country.trim().toUpperCase() || undefined,
        limit: 12,
        after: append ? nextCursor || undefined : undefined,
        includeMessaging,
      });
      setCreators((current) => append ? [...current, ...response.creators] : response.creators);
      setNextCursor(response.paging.hasNext ? response.paging.after : null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Pencarian creator gagal.');
      if (!append) setCreators([]);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void runSearch(false);
  };

  const handleSendPartnershipMessage = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedCreator?.messagingId || !messageText.trim() || !messageConfirmed) return;

    setSendingMessage(true);
    setMessageStatus(null);
    try {
      const response = await sendCreatorPartnershipMessage({
        messagingId: selectedCreator.messagingId,
        text: messageText.trim(),
        clientRequestId: crypto.randomUUID(),
        humanConfirmed: true,
      });
      setMessageStatus(
        response.duplicate
          ? 'Permintaan yang sama sudah diproses; pesan tidak dikirim dua kali.'
          : `Pesan terkirim${response.result.messageId ? ` (${response.result.messageId})` : ''}.`,
      );
      setMessageText('');
      setMessageConfirmed(false);
    } catch (requestError) {
      setMessageStatus(requestError instanceof Error ? requestError.message : 'Pesan partnership gagal dikirim.');
    } finally {
      setSendingMessage(false);
    }
  };

  const loadPartnershipConversations = async () => {
    setLoadingConversations(true);
    setMessageStatus(null);
    try {
      const response = await fetchCreatorPartnershipConversations({ limit: 12 });
      setConversations(response.conversations);
    } catch (requestError) {
      setMessageStatus(requestError instanceof Error ? requestError.message : 'Percakapan partnership gagal dimuat.');
    } finally {
      setLoadingConversations(false);
    }
  };

  const handlePublicContentSearch = async (event: FormEvent) => {
    event.preventDefault();
    const normalizedHashtag = hashtag.trim().replace(/^#+/, '');
    if (!normalizedHashtag) return;
    setLoadingPublicContent(true);
    setPublicContentStatus(null);
    try {
      const response = await searchInstagramPublicContent({ hashtag: normalizedHashtag, limit: 9 });
      setPublicContent(response.media);
      setPublicContentStatus(
        response.media.length > 0
          ? `${response.media.length} konten publik terbaru dimuat untuk riset Creative Lab.`
          : 'Hashtag valid, tetapi belum ada konten yang dapat ditampilkan untuk akun uji ini.',
      );
    } catch (requestError) {
      setPublicContent([]);
      setPublicContentStatus(
        requestError instanceof Error ? requestError.message : 'Riset hashtag Instagram gagal.',
      );
    } finally {
      setLoadingPublicContent(false);
    }
  };

  return (
    <div className="min-h-full bg-slate-50 p-4 dark:bg-slate-950 md:p-7">
      <div className="mx-auto max-w-7xl space-y-6">
        <section className="overflow-hidden rounded-3xl border border-blue-100 bg-gradient-to-br from-blue-700 via-blue-600 to-cyan-500 p-6 text-white shadow-lg shadow-blue-900/10 md:p-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-3xl">
              <div className="flex items-center gap-2 text-sm font-semibold text-blue-100">
                <Sparkles className="h-4 w-4" /> Meta Creator Discovery API
              </div>
              <h1 className="mt-3 text-3xl font-bold tracking-tight md:text-4xl">Creator Marketplace</h1>
              <p className="mt-3 text-sm leading-6 text-blue-50 md:text-base">
                Temukan creator Facebook dan Instagram untuk konten otomotif, shortlist berbasis data, lalu gunakan izin partnership ads secara terukur.
              </p>
            </div>
            <div className="rounded-2xl border border-white/20 bg-white/10 px-4 py-3 text-sm backdrop-blur">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldCheck className="h-4 w-4" /> {readiness?.ok ? 'Server siap diuji' : 'Setup permission diperlukan'}
              </div>
              <div className="mt-1 text-xs text-blue-100">
                Data nyata aktif setelah Advanced Access dan eligibility brand disetujui Meta.
              </div>
            </div>
          </div>
        </section>

        <Card className="border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <form onSubmit={handleSubmit} className="grid gap-4 p-5 md:grid-cols-[1fr_220px_110px_auto] md:items-end">
            <label className="space-y-2 text-sm font-medium text-slate-700 dark:text-slate-200">
              Kata kunci creator/konten
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="otomotif, detailing mobil, bengkel..."
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none ring-blue-500 transition focus:ring-2 dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <label className="space-y-2 text-sm font-medium text-slate-700 dark:text-slate-200">
              Platform
              <select
                value={platform}
                onChange={(event) => setPlatform(event.target.value as CreatorPlatform)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none ring-blue-500 transition focus:ring-2 dark:border-slate-700 dark:bg-slate-950"
              >
                {PLATFORM_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="space-y-2 text-sm font-medium text-slate-700 dark:text-slate-200">
              Negara
              <input
                value={country}
                maxLength={2}
                onChange={(event) => setCountry(event.target.value.toUpperCase())}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm uppercase outline-none ring-blue-500 transition focus:ring-2 dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
            <Button type="submit" disabled={loading || readiness?.ok === false}>
              {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
              Cari creator
            </Button>
            <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300 md:col-span-4">
              <input
                type="checkbox"
                checked={includeMessaging}
                onChange={(event) => setIncludeMessaging(event.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span>
                Sertakan kesiapan pesan partnership. Aktifkan untuk demo scope{' '}
                <code>instagram_creator_marketplace_messaging</code>; pencarian discovery biasa tetap dapat diuji tanpa scope pesan.
              </span>
            </label>
          </form>
        </Card>

        {readiness ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            <strong className="text-slate-900 dark:text-slate-100">Status:</strong> {readiness.notes}
            <div className="mt-2 flex flex-wrap gap-2">
              {readiness.requiredScopes.map((scope) => <Badge key={scope} variant="outline">{scope}</Badge>)}
            </div>
            <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-700">
              <strong className="text-slate-900 dark:text-slate-100">Creator messaging:</strong>{' '}
              {readiness.messaging.ok ? 'credential server siap.' : 'Page ID/token belum lengkap.'}{' '}
              {readiness.messaging.guardrail}
              <div className="mt-2 flex flex-wrap gap-2">
                {readiness.messaging.requiredScopes.map((scope) => <Badge key={scope} variant="outline">{scope}</Badge>)}
              </div>
            </div>
            <div className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-700">
              <strong className="text-slate-900 dark:text-slate-100">Instagram Public Content:</strong>{' '}
              {readiness.publicContent.ok ? 'credential server siap.' : 'Instagram user/token belum lengkap.'}{' '}
              {readiness.publicContent.guardrail}
              <div className="mt-2 flex flex-wrap gap-2">
                {readiness.publicContent.requiredScopes.map((scope) => <Badge key={scope} variant="outline">{scope}</Badge>)}
              </div>
            </div>
          </div>
        ) : null}

        <Card className="border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <form onSubmit={handlePublicContentSearch} className="p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div className="max-w-2xl">
                <h2 className="font-semibold text-slate-950 dark:text-slate-100">Instagram Public Content Research</h2>
                <p className="mt-1 text-sm leading-6 text-slate-500 dark:text-slate-400">
                  Cari konten publik berdasarkan hashtag untuk inspirasi Creative Lab. Data hanya dipakai internal dan tidak untuk profiling individu.
                </p>
              </div>
              <div className="flex w-full gap-2 lg:w-auto">
                <label className="sr-only" htmlFor="public-hashtag">Hashtag Instagram</label>
                <input
                  id="public-hashtag"
                  value={hashtag}
                  onChange={(event) => setHashtag(event.target.value)}
                  placeholder="detailingmobil"
                  className="h-10 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none ring-blue-500 transition focus:ring-2 dark:border-slate-700 dark:bg-slate-950 lg:w-64"
                />
                <Button type="submit" variant="outline" disabled={loadingPublicContent || readiness?.publicContent.ok === false}>
                  {loadingPublicContent ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
                  Riset hashtag
                </Button>
              </div>
            </div>
            {publicContentStatus ? (
              <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                {publicContentStatus}
              </p>
            ) : null}
            {publicContent.length > 0 ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {publicContent.map((item, index) => (
                  <a
                    key={item.id || index}
                    href={item.permalink || '#'}
                    target={item.permalink ? '_blank' : undefined}
                    rel="noreferrer"
                    className="rounded-xl border border-slate-200 p-3 text-sm text-slate-600 transition hover:border-blue-300 dark:border-slate-700 dark:text-slate-300"
                  >
                    <div className="line-clamp-3 min-h-16">{item.caption || '[Konten tanpa caption]'}</div>
                    <div className="mt-3 text-xs text-slate-500">
                      {item.mediaType || 'MEDIA'} · {item.likeCount ?? 0} suka · {item.commentsCount ?? 0} komentar
                    </div>
                  </a>
                ))}
              </div>
            ) : null}
          </form>
        </Card>

        {selectedCreator ? (
          <Card className="border-blue-200 bg-white shadow-sm dark:border-blue-900 dark:bg-slate-900">
            <form onSubmit={handleSendPartnershipMessage} className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-slate-950 dark:text-slate-100">
                    Pesan partnership ke {getCreatorName(selectedCreator)}
                  </h2>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Tulis brief personal. Sistem tidak menyediakan blast atau pesan otomatis.
                  </p>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedCreator(null)}>
                  Tutup
                </Button>
              </div>
              <textarea
                value={messageText}
                onChange={(event) => setMessageText(event.target.value)}
                maxLength={2_000}
                rows={5}
                placeholder="Tulis brief kolaborasi berbayar yang relevan untuk creator ini..."
                className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm outline-none ring-blue-500 transition focus:ring-2 dark:border-slate-700 dark:bg-slate-950"
              />
              <label className="flex items-start gap-3 text-sm text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={messageConfirmed}
                  onChange={(event) => setMessageConfirmed(event.target.checked)}
                  className="mt-0.5 h-4 w-4"
                />
                Saya meninjau sendiri pesan ini dan mengonfirmasi pengiriman dari akun brand.
              </label>
              <Button
                type="submit"
                disabled={sendingMessage || !messageText.trim() || !messageConfirmed}
              >
                {sendingMessage ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                Kirim satu pesan
              </Button>
            </form>
          </Card>
        ) : null}

        <Card className="border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold text-slate-950 dark:text-slate-100">Percakapan partnership</h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Bukti read-flow untuk App Review; hanya folder Partnership Instagram.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => void loadPartnershipConversations()}
                disabled={loadingConversations || readiness?.messaging.ok === false}
              >
                {loadingConversations ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                Muat percakapan
              </Button>
            </div>
            {conversations.length > 0 ? (
              <div className="mt-4 space-y-3">
                {conversations.map((conversation, index) => (
                  <div key={conversation.id || index} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                    <div className="flex flex-wrap justify-between gap-2 text-sm">
                      <strong className="text-slate-900 dark:text-slate-100">
                        {conversation.participants.map((person) => person.username || person.name).filter(Boolean).join(', ') || 'Percakapan partnership'}
                      </strong>
                      <span className="text-slate-500">{conversation.messageCount ?? conversation.messages.length} pesan</span>
                    </div>
                    {conversation.messages.slice(-3).map((message, messageIndex) => (
                      <p key={message.id || messageIndex} className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                        <span className="font-medium">{message.from?.username || message.from?.name || 'Akun'}:</span>{' '}
                        {message.text || '[Lampiran]'}
                      </p>
                    ))}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </Card>

        {error ? (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            {error}
          </div>
        ) : null}

        {messageStatus ? (
          <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100">
            {messageStatus}
          </div>
        ) : null}

        {!loading && creators.length === 0 && !error ? (
          <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center dark:border-slate-700 dark:bg-slate-900">
            <Users className="mx-auto h-10 w-10 text-slate-400" />
            <h2 className="mt-4 font-semibold text-slate-900 dark:text-slate-100">Siap mencari creator</h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Standard Access dapat menampilkan data uji untuk rekaman App Review.
            </p>
          </div>
        ) : null}

        {creators.length > 0 ? (
          <section>
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold text-slate-950 dark:text-slate-100">Hasil creator</h2>
                <p className="text-sm text-slate-500 dark:text-slate-400">{creators.length} profil dimuat.</p>
              </div>
            </div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {creators.map((creator, index) => (
                <CreatorCard
                  key={creator.id || `${creator.username || creator.pageName}-${index}`}
                  creator={creator}
                  onMessage={(selected) => {
                    setSelectedCreator(selected);
                    setMessageStatus(null);
                  }}
                />
              ))}
            </div>
            {nextCursor ? (
              <div className="mt-6 flex justify-center">
                <Button variant="outline" disabled={loadingMore} onClick={() => void runSearch(true)}>
                  {loadingMore ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Muat lebih banyak
                </Button>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
