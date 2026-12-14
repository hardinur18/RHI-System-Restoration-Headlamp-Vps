import { useEffect, useState } from 'react';
import { AlertTriangle, Boxes, ExternalLink, FileText, Instagram, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';

import { Badge } from '@/app/components/ui/badge';
import { Button } from '@/app/components/ui/button';
import { Card } from '@/app/components/ui/card';
import {
  MetaContentReviewResponse,
  fetchMetaContentReview,
} from '@/app/services/metaContentReviewService';

const compactNumber = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 });

function latestMetricValue(metrics: MetaContentReviewResponse['pages'][number]['insights']) {
  for (const metric of metrics) {
    const values = Array.isArray(metric.values) ? metric.values : [];
    const latest = [...values].reverse().find((item) => Number.isFinite(Number(item.value)));
    if (latest) return Number(latest.value);
  }
  return null;
}

export function MetaContentReviewPage() {
  const [data, setData] = useState<MetaContentReviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchMetaContentReview(5));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Data Meta gagal dimuat.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="min-h-full bg-slate-50 p-4 dark:bg-slate-950 md:p-7">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-col gap-4 rounded-2xl bg-gradient-to-r from-blue-700 to-indigo-700 p-6 text-white shadow-sm md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm text-blue-100">
              <ShieldCheck className="h-4 w-4" /> Meta owned-asset review
            </div>
            <h1 className="mt-2 text-2xl font-semibold">Meta Content &amp; Insights</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-blue-100">
              Bukti read-only untuk konten Page, insight Page/Instagram, komentar media milik bisnis, dan katalog. Tidak ada token atau secret yang dikirim ke browser.
            </p>
          </div>
          <Button variant="secondary" onClick={() => void load()} disabled={loading}>
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Muat ulang
          </Button>
        </div>

        {data ? (
          <Card className="border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">Graph {data.graphVersion}</Badge>
              <Badge variant="outline">{data.pages.length} Page</Badge>
              <Badge variant="outline">{data.catalogs.length} Catalog</Badge>
              <Badge variant="outline">Diperbarui {new Date(data.generatedAt).toLocaleString('id-ID')}</Badge>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {data.requiredScopes.map((scope) => <Badge key={scope} variant="outline">{scope}</Badge>)}
            </div>
            <ul className="mt-4 grid gap-2 text-sm text-slate-600 dark:text-slate-300 md:grid-cols-2">
              {data.guardrails.map((guardrail) => (
                <li key={guardrail} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">{guardrail}</li>
              ))}
            </ul>
          </Card>
        ) : null}

        {error ? (
          <Card className="border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
            <AlertTriangle className="mr-2 inline h-4 w-4" />{error}
          </Card>
        ) : null}

        {data?.errors.length ? (
          <Card className="border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950">
            <h2 className="font-semibold text-amber-900 dark:text-amber-100">Diagnostik scope</h2>
            <div className="mt-3 space-y-2 text-sm text-amber-800 dark:text-amber-200">
              {data.errors.map((item, index) => <p key={`${item.source}-${index}`}><strong>{item.source}:</strong> {item.message}</p>)}
            </div>
          </Card>
        ) : null}

        <div className="grid gap-5 xl:grid-cols-2">
          {data?.pages.map((page) => {
            const pageInsight = latestMetricValue(page.insights);
            const igInsight = page.instagram ? latestMetricValue(page.instagram.insights) : null;
            return (
              <Card key={page.id} className="border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <FileText className="h-5 w-5 text-blue-600" />
                      <h2 className="font-semibold text-slate-950 dark:text-slate-100">{page.name}</h2>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{page.category || 'Facebook Page'} · ID {page.id}</p>
                  </div>
                  <div className="text-right text-xs text-slate-500">
                    <div>{page.followersCount === null ? '—' : compactNumber.format(page.followersCount)} followers</div>
                    <div>{pageInsight === null ? '—' : compactNumber.format(pageInsight)} engagement</div>
                  </div>
                </div>

                <div className="mt-4 space-y-3">
                  {page.posts.length ? page.posts.map((post) => (
                    <div key={post.id || post.createdTime || post.message} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                      <div className="line-clamp-3 text-sm text-slate-700 dark:text-slate-200">{post.message || '[Post tanpa teks]'}</div>
                      <div className="mt-2 flex items-center justify-between gap-3 text-xs text-slate-500">
                        <span>{post.from?.name || page.name} · {post.createdTime ? new Date(post.createdTime).toLocaleString('id-ID') : '—'}</span>
                        {post.permalink ? <a className="text-blue-600" href={post.permalink} target="_blank" rel="noreferrer">Buka <ExternalLink className="inline h-3 w-3" /></a> : null}
                      </div>
                    </div>
                  )) : <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500 dark:bg-slate-950">Belum ada post yang dikembalikan API.</p>}
                </div>

                {page.instagram ? (
                  <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-700">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                        <Instagram className="h-4 w-4 text-pink-600" /> @{page.instagram.username || page.instagram.id}
                      </div>
                      <span className="text-xs text-slate-500">{igInsight === null ? '—' : compactNumber.format(igInsight)} reach</span>
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      {page.instagram.media.slice(0, 4).map((media) => (
                        <a key={media.id || media.permalink || media.timestamp} href={media.permalink || '#'} target={media.permalink ? '_blank' : undefined} rel="noreferrer" className="rounded-xl border border-slate-200 p-3 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300">
                          <div className="line-clamp-3 min-h-16">{media.caption || '[Media tanpa caption]'}</div>
                          <div className="mt-2 text-xs text-slate-500">{media.mediaType || 'MEDIA'} · {media.likeCount ?? 0} suka · {media.commentsCount ?? 0} komentar</div>
                        </a>
                      ))}
                    </div>
                    {page.instagram.comments.length ? (
                      <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950">
                        <strong className="text-slate-900 dark:text-slate-100">Komentar terbaru pada media pertama</strong>
                        {page.instagram.comments.map((comment) => (
                          <p key={comment.id || `${comment.username}-${comment.timestamp}`} className="mt-2 text-slate-600 dark:text-slate-300">@{comment.username || 'user'}: {comment.text}</p>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>

        <Card className="border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Boxes className="h-5 w-5 text-indigo-600" />
            <h2 className="font-semibold text-slate-950 dark:text-slate-100">Business Catalog</h2>
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {data?.catalogs.length ? data.catalogs.map((catalog) => (
              <div key={catalog.id || catalog.name} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                <div className="flex items-center justify-between gap-3">
                  <strong className="text-slate-900 dark:text-slate-100">{catalog.name}</strong>
                  <Badge variant="outline">{catalog.productCount ?? catalog.products.length} produk</Badge>
                </div>
                <div className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                  {catalog.products.length ? catalog.products.map((product) => (
                    <div key={product.id || product.retailer_id || product.name} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
                      {product.name || product.retailer_id || product.id}
                    </div>
                  )) : <p>Catalog terhubung; belum ada produk yang dikembalikan.</p>}
                </div>
              </div>
            )) : <p className="text-sm text-slate-500">Belum ada katalog bisnis yang dikembalikan API.</p>}
          </div>
        </Card>

        {loading && !data ? (
          <div className="flex items-center justify-center py-16 text-slate-500"><Loader2 className="mr-2 h-5 w-5 animate-spin" /> Memuat aset Meta…</div>
        ) : null}
      </div>
    </div>
  );
}
