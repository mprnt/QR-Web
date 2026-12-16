import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMockBackend } from '../scripts/mock-backend.js';

// The harness itself: checks that it answers the routes the app uses, the way
// the real backend does, so the browser tests can rely on it.

let base = '';
let close: () => Promise<void>;

async function start(ttlMs: number) {
  const mock = createMockBackend({ ttlMs });
  await new Promise<void>((resolve) => mock.server.listen(0, '127.0.0.1', () => resolve()));
  const address = mock.server.address();
  if (!address || typeof address === 'string') throw new Error('mock did not bind');
  base = `http://127.0.0.1:${address.port}/api/v1`;
  close = () => new Promise<void>((resolve) => mock.server.close(() => resolve()));
}

async function createSession(kioskId: string) {
  const res = await fetch(`${base}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kioskId }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

async function getSession(sessionId: string, token: string) {
  const res = await fetch(`${base}/sessions/${sessionId}`, { headers: { 'X-Session-Token': token } });
  return { status: res.status, body: (await res.json()) as any };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('creating a session returns the kiosk name, location and a future expiry', async () => {
  await start(60_000);
  try {
    const { status, body } = await createSession('M001');
    assert.equal(status, 201);
    assert.equal(body.data.kioskInfo.name, 'Front desk printer');
    assert.equal(body.data.kioskInfo.location, 'Ground floor, near the entrance');
    assert.ok(Date.parse(body.data.expiresAt) > Date.now());
    assert.ok(body.data.sessionToken);
  } finally {
    await close();
  }
});

test('two printers can share one location and each keeps its own name and ID', async () => {
  await start(60_000);
  try {
    const front = (await createSession('M001')).body.data.kioskInfo;
    const back = (await createSession('M002')).body.data.kioskInfo;
    assert.equal(front.location, back.location);
    assert.notEqual(front.name, back.name);
    assert.equal(front.kioskId, 'M001');
    assert.equal(back.kioskId, 'M002');
  } finally {
    await close();
  }
});

test('an unknown kiosk is refused', async () => {
  await start(60_000);
  try {
    const { status, body } = await createSession('NOPE');
    assert.equal(status, 404);
    assert.equal(body.code, 'KIOSK_NOT_FOUND');
  } finally {
    await close();
  }
});

test('a session is readable with its token and refused without it', async () => {
  await start(60_000);
  try {
    const created = (await createSession('M001')).body.data;
    const ok = await getSession(created.sessionId, created.sessionToken);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.session.status, 'active');

    const bad = await getSession(created.sessionId, 'wrong-token');
    assert.equal(bad.status, 401);
  } finally {
    await close();
  }
});

test('an expired, unpaid session is gone (410), as the real backend answers', async () => {
  await start(40);
  try {
    const created = (await createSession('M001')).body.data;
    await sleep(80);
    const res = await getSession(created.sessionId, created.sessionToken);
    assert.equal(res.status, 410);
    assert.equal(res.body.code, 'SESSION_EXPIRED');
  } finally {
    await close();
  }
});

test('a completed session stays readable after expiry, as the real backend answers', async () => {
  await start(40);
  try {
    const created = (await createSession('M001')).body.data;
    const done = await fetch(`${base}/__mock/complete/${created.sessionId}`, { method: 'POST' });
    assert.equal(done.status, 200);
    await sleep(80);
    const res = await getSession(created.sessionId, created.sessionToken);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.session.status, 'complete');
  } finally {
    await close();
  }
});

test('print options are offered for a known kiosk', async () => {
  await start(60_000);
  try {
    const res = await fetch(`${base}/public/options?kioskId=M001`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.ok(body.data.options.length > 0);
    assert.equal(typeof body.data.options[0].pricePerPage, 'number');
  } finally {
    await close();
  }
});

function pdfPart(name: string, pages: number): Blob {
  const body = Array.from({ length: pages }, () => '/Type /Page\n').join('');
  return new Blob([`%PDF-1.4\n${body}%%EOF`], { type: 'application/pdf' });
}

async function addFiles(sessionId: string, token: string, files: Array<[string, Blob]>) {
  const form = new FormData();
  for (const [name, blob] of files) form.append('documents', blob, name);
  const res = await fetch(`${base}/sessions/${sessionId}/sources`, {
    method: 'POST',
    headers: { 'X-Session-Token': token },
    body: form,
  });
  return { status: res.status, body: (await res.json()) as any };
}

test('uploaded files are listed in order, and page counts are read from the PDF', async () => {
  await start(60_000);
  try {
    const s = (await createSession('M001')).body.data;
    const up = await addFiles(s.sessionId, s.sessionToken, [
      ['a.pdf', pdfPart('a', 3)],
      ['b.pdf', pdfPart('b', 2)],
    ]);
    assert.equal(up.status, 201);
    assert.equal(up.body.data.files.length, 2);
    assert.equal(up.body.data.files[0].pageCount, 3);
    assert.equal(up.body.data.files[1].pageCount, 2);

    const preview = await fetch(`${base}/sessions/${s.sessionId}/sources/preview`, {
      headers: { 'X-Session-Token': s.sessionToken },
    });
    const pages = ((await preview.json()) as any).data;
    assert.equal(pages.pageCount, 5);
    assert.match(pages.pages[0].thumbnail, /^data:image\/svg\+xml;base64,/);
  } finally {
    await close();
  }
});

test('a session takes at most 10 files', async () => {
  await start(60_000);
  try {
    const s = (await createSession('M001')).body.data;
    const eleven = Array.from({ length: 11 }, (_, i) => [`f${i}.jpg`, new Blob(['x'], { type: 'image/jpeg' })] as [string, Blob]);
    const res = await addFiles(s.sessionId, s.sessionToken, eleven);
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'TOO_MANY_FILES');
  } finally {
    await close();
  }
});

test('a print job is priced from the files, and the mock gateway marks it paid and queued', async () => {
  await start(60_000);
  try {
    const s = (await createSession('M001')).body.data;
    const headers = { 'Content-Type': 'application/json', 'X-Session-Token': s.sessionToken };
    await addFiles(s.sessionId, s.sessionToken, [['a.pdf', pdfPart('a', 2)]]);

    const job = (await (await fetch(`${base}/sessions/${s.sessionId}/print-jobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ colorMode: 'bw', copies: 1, pageRange: 'all', printSides: 'single', orientation: 'portrait', paperType: 'A4_PLAIN' }),
    })).json() as any).data;
    assert.equal(job.pricing.totalAmount, 4); // 2 pages x Rs 2

    const order = ((await (await fetch(`${base}/print-jobs/${job.jobId}/payment/order`, { method: 'POST', headers })).json()) as any).data;
    assert.equal(order.amount, 4);
    assert.equal(order.keyId.startsWith('rzp_'), false);

    const sim = ((await (await fetch(`${base}/payment/mock/simulate-success`, {
      method: 'POST', headers, body: JSON.stringify({ orderId: order.orderId }),
    })).json()) as any).data;
    const verified = await fetch(`${base}/payment/verify`, {
      method: 'POST', headers,
      body: JSON.stringify({ orderId: order.orderId, paymentId: sim.paymentId, signature: sim.signature }),
    });
    assert.equal(verified.status, 200);

    const queue = ((await (await fetch(`${base}/queue/jobs/${job.jobId}`)).json()) as any).data;
    assert.equal(queue.status, 'queued');
  } finally {
    await close();
  }
});
