import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = process.cwd();
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhi-order-media-'));
const entry = path.join(tempDir, 'order-media.ts');
const output = path.join(tempDir, 'order-media.mjs');
const photoEntry = path.join(tempDir, 'order-photo-preview.ts');
const photoOutput = path.join(tempDir, 'order-photo-preview.mjs');
const serverSource = fs.readFileSync(path.join(root, 'supabase/functions/server/index.tsx'), 'utf8');
const photoViewerSource = fs.readFileSync(
  path.join(root, 'src/app/pages/orders/OrderPhotoViewerDialog.tsx'),
  'utf8',
);
const modalSource = fs.readFileSync(path.join(root, 'src/app/components/ui/Modal.tsx'), 'utf8');
const routeSource = serverSource.match(
  /\/\/ ORDER_MEDIA_ROUTE_START\n([\s\S]*?)\n\/\/ ORDER_MEDIA_ROUTE_END/,
)?.[1];
assert.ok(routeSource, 'self-contained order media route block must stay present in the production entrypoint');
fs.writeFileSync(entry, `${routeSource}\nexport { registerOrderMediaRoutes };\n`);

await build({
  entryPoints: [entry],
  outfile: output,
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'silent',
});

fs.writeFileSync(
  photoEntry,
  `export { getOrderPhotoPreviewUrl } from ${JSON.stringify(path.join(root, 'src/app/pages/orders/orderDocumentation.tsx'))};\n`,
);
await build({
  entryPoints: [photoEntry],
  outfile: photoOutput,
  bundle: true,
  platform: 'node',
  format: 'esm',
  define: {
    'import.meta.env.VITE_STORAGE_IMAGE_TRANSFORM_ENABLED': '"false"',
  },
  logLevel: 'silent',
});

const { registerOrderMediaRoutes } = await import(`${pathToFileURL(output).href}?v=${Date.now()}`);
const { getOrderPhotoPreviewUrl } = await import(`${pathToFileURL(photoOutput).href}?v=${Date.now()}`);

const originalPhotoUrl = 'https://api-rhi.polesheadlamp.id/storage/v1/object/public/orders/OP-TEST/payment/proof.jpg';
assert.equal(
  getOrderPhotoPreviewUrl(originalPhotoUrl, false),
  originalPhotoUrl,
  'VPS storage must skip the unavailable image transform endpoint',
);
assert.equal(
  getOrderPhotoPreviewUrl(originalPhotoUrl, true),
  'https://api-rhi.polesheadlamp.id/storage/v1/render/image/public/orders/OP-TEST/payment/proof.jpg?width=1200&quality=76&resize=contain',
  'the optional transform path must remain available when a provider is configured',
);
assert.match(
  photoViewerSource,
  /preventOutsideClose=\{isUploading\}/,
  'the photo viewer should only lock outside-close while an upload is running',
);
assert.match(modalSource, /event\.key !== 'Escape'/, 'standard modals should support Escape');

function createHarness(requester) {
  const routes = new Map();
  const uploads = [];
  const removals = [];
  const app = {
    post(route, handler) {
      routes.set(route, handler);
    },
  };
  const storageBucket = {
    async upload(objectPath, body, options) {
      uploads.push({ objectPath, body, options });
      return { error: null };
    },
    getPublicUrl(objectPath) {
      return { data: { publicUrl: `https://storage.test/storage/v1/object/public/orders/${objectPath}` } };
    },
    async remove(paths) {
      removals.push(paths);
      return { error: null };
    },
  };
  const supabase = {
    from(table) {
      assert.equal(table, 'orders');
      return {
        select() { return this; },
        eq(_column, orderId) {
          return {
            async maybeSingle() {
              return orderId === 'OP-TEST'
                ? { data: { id: orderId, technician_id: 'tech-1' }, error: null }
                : { data: null, error: null };
            },
          };
        },
      };
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, 'orders');
        return storageBucket;
      },
    },
  };

  registerOrderMediaRoutes(app, {
    supabase,
    requireAuthorizedRequester: async (context) => requester
      ? { requester, response: null }
      : { requester: null, response: context.json({ error: 'Unauthorized' }, 401) },
    logActivity: async () => undefined,
    runBackgroundTask: (_label, task) => { void task; },
  });

  return { routes, uploads, removals };
}

function contextForRequest(request) {
  return {
    req: {
      raw: request,
      json: () => request.json(),
    },
    json(payload, status = 200) {
      return new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    },
  };
}

function uploadRequest(category, file = new File(['image'], 'proof.jpg', { type: 'image/jpeg' })) {
  const form = new FormData();
  form.append('orderId', 'OP-TEST');
  form.append('category', category);
  form.append('file', file);
  return new Request('https://api.test/upload', { method: 'POST', body: form });
}

const cs = {
  authUser: { id: 'cs-1' },
  actorName: 'CS Test',
  isOwner: false,
  permissions: new Set(['order.edit']),
};
const tech = {
  authUser: { id: 'tech-1' },
  actorName: 'Teknisi Test',
  isOwner: false,
  permissions: new Set(['teknisi.view_mobile']),
};
const otherTech = { ...tech, authUser: { id: 'tech-2' } };

{
  const harness = createHarness(cs);
  const handler = harness.routes.get('/make-server-f781cd00/order-media/upload');
  const response = await handler(contextForRequest(uploadRequest('payment')));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.match(payload.url, /\/orders\/OP-TEST\/payment\//);
  assert.equal(harness.uploads.length, 1);
  assert.equal(harness.uploads[0].options.upsert, false);
}

{
  const harness = createHarness(tech);
  const handler = harness.routes.get('/make-server-f781cd00/order-media/upload');
  const response = await handler(contextForRequest(uploadRequest('after')));
  assert.equal(response.status, 200);
  assert.equal(harness.uploads.length, 1);
}

{
  const harness = createHarness(otherTech);
  const handler = harness.routes.get('/make-server-f781cd00/order-media/upload');
  const response = await handler(contextForRequest(uploadRequest('after')));
  assert.equal(response.status, 403);
  assert.equal(harness.uploads.length, 0);
}

{
  const harness = createHarness(null);
  const handler = harness.routes.get('/make-server-f781cd00/order-media/upload');
  const response = await handler(contextForRequest(uploadRequest('payment')));
  assert.equal(response.status, 401);
  assert.equal(harness.uploads.length, 0);
}

{
  const harness = createHarness(cs);
  const handler = harness.routes.get('/make-server-f781cd00/order-media/upload');
  const response = await handler(contextForRequest(uploadRequest(
    'payment',
    new File(['not-image'], 'proof.txt', { type: 'text/plain' }),
  )));
  assert.equal(response.status, 400);
  assert.equal(harness.uploads.length, 0);
}

{
  const harness = createHarness(cs);
  const handler = harness.routes.get('/make-server-f781cd00/order-media/remove');
  const validUrl = 'https://storage.test/storage/v1/object/public/orders/OP-TEST/payment/proof.jpg';
  const response = await handler(contextForRequest(new Request('https://api.test/remove', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'OP-TEST', category: 'payment', files: [validUrl] }),
  })));
  assert.equal(response.status, 200);
  assert.deepEqual(harness.removals, [['OP-TEST/payment/proof.jpg']]);
}

{
  const harness = createHarness(cs);
  const handler = harness.routes.get('/make-server-f781cd00/order-media/remove');
  const response = await handler(contextForRequest(new Request('https://api.test/remove', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orderId: 'OP-TEST', category: 'payment', files: ['OTHER/payment/proof.jpg'] }),
  })));
  assert.equal(response.status, 400);
  assert.equal(harness.removals.length, 0);
}

fs.rmSync(tempDir, { recursive: true, force: true });
console.log('PASS authenticated CS upload, assigned-technician scope, validation, and safe removal');

