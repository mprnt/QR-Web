// Local stand-in for the MPRNT backend, for testing the customer app without
// the real API, its database or Redis.
//
// It serves the /api/v1 routes the customer app calls, end to end: session,
// kiosk options, multi-file upload and layout, print job and settings, the mock
// payment gateway, and queue status. Other paths are proxied to the Next dev
// server, so the app and the API share one origin, as in the real deployment.
//
// Run:  npm run mock:backend          (port 3100, proxies to Next on 3101)
// Test: tests/mockBackend.test.ts starts it on a free port with no proxy.
//
// Session lifetime comes from MOCK_TTL_SEC (default 900, the real 15 minutes).
// Set a short value to test expiry quickly.
//
// Limits and behaviour follow the real backend (mprnt-backend printLimits.ts):
// 10 files per session, 25 MB per file. Printing takes a few seconds in the mock.
//
// Test control (not part of the real API):
//   POST /api/v1/__mock/complete/:sessionId  marks a session as paid/completed.
//     Like the real backend, a completed session stays readable after expiry.

const http = require('node:http');
const crypto = require('node:crypto');

const KIOSKS = {
  M001: { name: 'Front desk printer', location: 'Ground floor, near the entrance', status: 'active' },
  M002: { name: 'Back office printer', location: 'Ground floor, near the entrance', status: 'active' },
};

const OPTIONS = [
  { paperType: 'A4_PLAIN', label: 'A4 plain', paperSize: 'A4', finish: 'plain', colorMode: 'bw', pricePerPage: 2, doubleSided: true, maxCopies: 20 },
  { paperType: 'A4_PLAIN', label: 'A4 plain colour', paperSize: 'A4', finish: 'plain', colorMode: 'color', pricePerPage: 5, doubleSided: false, maxCopies: 20 },
];

const MAX_FILES = 10;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const QUEUE_PRINTING_AFTER_MS = 2000;
const QUEUE_DONE_AFTER_MS = 5000;

function createMockBackend({ ttlMs = 900_000, nextPort = null, log = () => {} } = {}) {
  const sessions = new Map();
  const jobs = new Map();
  const orders = new Map();

  function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  function fail(res, status, code, message) {
    send(res, status, { status: 'error', code, message });
  }

  function readRaw(req) {
    return new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
    });
  }

  async function readJson(req) {
    const raw = (await readRaw(req)).toString('utf8');
    try {
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  // Returns the session if the request carries its token; otherwise answers and returns null.
  function authorised(req, res, sessionId) {
    const session = sessions.get(sessionId);
    if (!session) {
      fail(res, 404, 'SESSION_NOT_FOUND', 'Session not found');
      return null;
    }
    if (req.headers['x-session-token'] !== session.token) {
      fail(res, 401, 'SESSION_TOKEN_INVALID', 'Bad session token');
      return null;
    }
    // Like the real backend: an expired session is gone (410) unless its job completed.
    if (Date.now() > session.expiresAt && !session.complete) {
      fail(res, 410, 'SESSION_EXPIRED', 'Session has expired');
      return null;
    }
    return session;
  }

  const sourcesView = (session) => session.files.map((f) => ({
    id: f.id,
    position: f.position,
    filename: f.filename,
    fileType: f.fileType,
    sizeBytes: f.sizeBytes,
    pageCount: f.pageCount,
    idCardSide: f.idCardSide,
  }));

  // Standard: every page in file order. ID card: one sheet, front and back side by side.
  function logicalPages(session) {
    if (session.layout.layout === 'id_card') return 1;
    return session.files.reduce((sum, f) => sum + f.pageCount, 0);
  }

  function priceFor(settings, pages) {
    const offer = OPTIONS.find((o) => o.colorMode === settings.colorMode) || OPTIONS[0];
    const physicalPages = settings.printSides === 'double' ? Math.ceil(pages / 2) : pages;
    const totalPages = physicalPages * settings.copies;
    return {
      pricePerPage: offer.pricePerPage,
      logicalPages: pages,
      physicalPages,
      totalPages,
      totalAmount: totalPages * offer.pricePerPage,
      breakdown: {
        logicalPages: pages,
        physicalSheets: physicalPages,
        copiesMultiplier: settings.copies,
        pricePerPage: offer.pricePerPage,
      },
    };
  }

  function jobView(job) {
    return {
      jobId: job.id,
      sessionId: job.sessionId,
      documentId: `doc_${job.sessionId}`,
      kioskId: job.kioskId,
      settings: job.settings,
      pricing: job.pricing,
      status: job.status,
      createdAt: new Date(job.createdAt).toISOString(),
    };
  }

  function refreshJobPricing(session, job) {
    job.pricing = priceFor(job.settings, logicalPages(session));
  }

  function queueStatus(job) {
    if (!job.queuedAt) return { status: 'queued' };
    const age = Date.now() - job.queuedAt;
    if (age < QUEUE_PRINTING_AFTER_MS) return { status: 'queued' };
    if (age < QUEUE_DONE_AFTER_MS) return { status: 'printing', printedPages: Math.ceil(job.pricing.physicalPages / 2) };
    return { status: 'completed', printedPages: job.pricing.physicalPages, completedAt: new Date().toISOString() };
  }

  // Parses a multipart body into { filename, sizeBytes, pageCount } per file part.
  function parseFiles(raw, contentType) {
    const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType || '');
    if (!boundary) return [];
    const text = raw.toString('latin1');
    const parts = text.split(`--${boundary[1] || boundary[2]}`);
    const files = [];
    for (const part of parts) {
      const name = /filename="([^"]*)"/.exec(part);
      if (!name) continue;
      const bodyStart = part.indexOf('\r\n\r\n');
      const content = bodyStart >= 0 ? part.slice(bodyStart + 4).replace(/\r\n$/, '') : '';
      const sizeBytes = Buffer.byteLength(content, 'latin1');
      const isPdf = /\.pdf$/i.test(name[1]);
      const pageCount = isPdf ? Math.max(1, (content.match(/\/Type\s*\/Page[^s]/g) || []).length) : 1;
      files.push({ filename: name[1], sizeBytes, pageCount, fileType: isPdf ? 'pdf' : 'image' });
    }
    return files;
  }

  function pageThumb(label) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="210" height="297"><rect width="100%" height="100%" fill="white" stroke="#bbb"/><text x="20" y="40" font-family="sans-serif" font-size="16" fill="#333">${label}</text></svg>`;
    return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  }

  async function api(req, res, path) {
    const url = new URL(req.url, 'http://mock.local');
    const method = req.method;

    const complete = path.match(/^\/__mock\/complete\/([^/]+)$/);
    if (method === 'POST' && complete) {
      const session = sessions.get(complete[1]);
      if (!session) return fail(res, 404, 'SESSION_NOT_FOUND', 'Session not found');
      session.complete = true;
      return send(res, 200, { status: 'success', data: { sessionId: session.id, complete: true } });
    }

    if (method === 'GET' && path === '/public/options') {
      const kiosk = KIOSKS[url.searchParams.get('kioskId')];
      if (!kiosk) return fail(res, 404, 'KIOSK_NOT_FOUND', 'Unknown kiosk');
      return send(res, 200, { status: 'success', data: { minCharge: 0, options: OPTIONS } });
    }

    if (method === 'POST' && path === '/sessions') {
      const { kioskId } = await readJson(req);
      const kiosk = KIOSKS[kioskId];
      if (!kiosk) return fail(res, 404, 'KIOSK_NOT_FOUND', 'Unknown kiosk');
      const id = `sess_${crypto.randomUUID()}`;
      const token = crypto.randomBytes(16).toString('hex');
      const now = Date.now();
      const session = {
        id, token, kioskId, expiresAt: now + ttlMs, complete: false,
        files: [], layout: { layout: 'standard' }, nextFile: 1,
      };
      sessions.set(id, session);
      log(`POST /sessions ${kioskId} -> ${id}, expires ${new Date(session.expiresAt).toISOString()}`);
      return send(res, 201, {
        status: 'success',
        data: {
          sessionId: id,
          sessionToken: token,
          expiresAt: new Date(session.expiresAt).toISOString(),
          createdAt: new Date(now).toISOString(),
          status: 'active',
          kioskInfo: { kioskId, name: kiosk.name, location: kiosk.location, capabilities: {}, status: kiosk.status },
        },
      });
    }

    const one = path.match(/^\/sessions\/([^/]+)$/);
    if (method === 'GET' && one) {
      const session = sessions.get(one[1]);
      if (!session) return fail(res, 404, 'SESSION_NOT_FOUND', 'Session not found');
      if (req.headers['x-session-token'] !== session.token) {
        return fail(res, 401, 'SESSION_TOKEN_INVALID', 'Bad session token');
      }
      // Like the real backend: an expired session is gone (410) unless its job completed.
      if (Date.now() > session.expiresAt && !session.complete) {
        return fail(res, 410, 'SESSION_EXPIRED', 'Session has expired');
      }
      const job = [...jobs.values()].find((j) => j.sessionId === session.id);
      const order = job && [...orders.values()].find((o) => o.jobId === job.id);
      return send(res, 200, {
        status: 'success',
        data: {
          session: {
            sessionId: session.id,
            status: session.complete ? 'complete' : 'active',
            expiresAt: new Date(session.expiresAt).toISOString(),
          },
          kiosk: { kioskId: session.kioskId },
          document: session.files.length
            ? { id: `doc_${session.id}`, filename: session.files[0].filename, fileType: session.files[0].fileType,
                pageCount: logicalPages(session), fileSizeBytes: session.files[0].sizeBytes, processed: true }
            : null,
          printJob: job ? { jobId: job.id, status: job.status, pricing: job.pricing } : null,
          payment: order ? { transactionId: order.paymentId || '', status: order.paid ? 'captured' : 'pending', amount: order.amount } : null,
        },
      });
    }

    // ---- Multi-file sources ----

    const sources = path.match(/^\/sessions\/([^/]+)\/sources(\/.*)?$/);
    if (sources) {
      const session = authorised(req, res, sources[1]);
      if (!session) return;
      const sub = sources[2] || '';

      if (method === 'POST' && sub === '') {
        const raw = await readRaw(req);
        const parsed = parseFiles(raw, req.headers['content-type']);
        if (session.files.length + parsed.length > MAX_FILES) {
          return fail(res, 400, 'TOO_MANY_FILES', `You can add up to ${MAX_FILES} files.`);
        }
        const results = parsed.map((p) => {
          if (p.sizeBytes > MAX_FILE_BYTES) {
            return { filename: p.filename, ok: false, error: { code: 'FILE_TOO_LARGE', message: 'This file is over 25 MB.' } };
          }
          const file = {
            id: `src_${session.nextFile++}`, position: session.files.length + 1, filename: p.filename,
            fileType: p.fileType, sizeBytes: p.sizeBytes, pageCount: p.pageCount, idCardSide: null,
          };
          session.files.push(file);
          return { filename: p.filename, ok: true, file: sourcesView(session).find((f) => f.id === file.id) };
        });
        return send(res, 201, { status: 'success', data: { results, files: sourcesView(session) } });
      }

      if (method === 'GET' && sub === '') {
        return send(res, 200, { status: 'success', data: { files: sourcesView(session) } });
      }

      if (method === 'PUT' && sub === '/layout') {
        const body = await readJson(req);
        if (body.layout === 'id_card') {
          const front = session.files.find((f) => f.id === body.frontId);
          const back = session.files.find((f) => f.id === body.backId);
          if (!front || !back) return fail(res, 400, 'INVALID_LAYOUT', 'Pick a front and a back photo.');
          session.files.forEach((f) => { f.idCardSide = null; });
          front.idCardSide = 'front';
          back.idCardSide = 'back';
          session.layout = { layout: 'id_card', frontId: front.id, backId: back.id };
        } else {
          session.files.forEach((f) => { f.idCardSide = null; });
          session.layout = { layout: 'standard' };
        }
        return send(res, 200, { status: 'success', data: { files: sourcesView(session) } });
      }

      if (method === 'PUT' && sub === '/order') {
        const { sourceIds = [] } = await readJson(req);
        const byId = new Map(session.files.map((f) => [f.id, f]));
        if (sourceIds.length !== session.files.length || sourceIds.some((id) => !byId.has(id))) {
          return fail(res, 400, 'INVALID_ORDER', 'Give every file id, once.');
        }
        session.files = sourceIds.map((id, i) => ({ ...byId.get(id), position: i + 1 }));
        return send(res, 200, { status: 'success', data: { files: sourcesView(session) } });
      }

      if (method === 'DELETE' && /^\/[^/]+$/.test(sub)) {
        const id = sub.slice(1);
        session.files = session.files.filter((f) => f.id !== id).map((f, i) => ({ ...f, position: i + 1 }));
        if (session.layout.layout === 'id_card' && (session.layout.frontId === id || session.layout.backId === id)) {
          session.layout = { layout: 'standard' };
        }
        return send(res, 200, { status: 'success', data: { files: sourcesView(session) } });
      }

      if (method === 'GET' && sub === '/preview') {
        const withThumbs = url.searchParams.get('thumbnails') !== '0';
        const pages = [];
        let pageNumber = 1;
        for (const f of session.files) {
          for (let p = 1; p <= f.pageCount; p++) {
            pages.push({
              pageNumber: pageNumber++,
              filename: f.filename,
              pageInFile: p,
              thumbnail: withThumbs ? pageThumb(`${f.filename} p${p}`) : '',
            });
          }
        }
        return send(res, 200, { status: 'success', data: { pageCount: pages.length, pages } });
      }

      if (method === 'GET' && sub === '/thumbnails') {
        const files = session.files.map((f) => ({ sourceId: f.id, filename: f.filename, thumbnail: pageThumb(f.filename) }));
        return send(res, 200, { status: 'success', data: { files } });
      }

      return fail(res, 404, 'MOCK_NO_ROUTE', `Mock: no route ${method} ${path}`);
    }

    // ---- Print job and settings ----

    const jobsRoute = path.match(/^\/sessions\/([^/]+)\/print-jobs$/);
    if (method === 'POST' && jobsRoute) {
      const session = authorised(req, res, jobsRoute[1]);
      if (!session) return;
      if (session.files.length === 0) return fail(res, 400, 'NO_DOCUMENT', 'Upload a document first.');
      const settings = await readJson(req);
      const job = {
        id: `job_${crypto.randomUUID()}`, sessionId: session.id, kioskId: session.kioskId,
        settings: { ...settings, paperSize: 'a4' }, pricing: null, status: 'pending',
        createdAt: Date.now(), queuedAt: null, paid: false,
      };
      refreshJobPricing(session, job);
      jobs.set(job.id, job);
      return send(res, 201, { status: 'success', message: 'Print job created', data: jobView(job) });
    }

    const settingsRoute = path.match(/^\/print-jobs\/([^/]+)\/settings$/);
    if (method === 'PATCH' && settingsRoute) {
      const job = jobs.get(settingsRoute[1]);
      if (!job) return fail(res, 404, 'JOB_NOT_FOUND', 'Print job not found');
      const locked = [...orders.values()].some((o) => o.jobId === job.id && o.paid);
      if (locked) return fail(res, 409, 'JOB_SETTINGS_LOCKED', 'Payment was already made for this job.');
      const session = sessions.get(job.sessionId);
      job.settings = { ...(await readJson(req)), paperSize: 'a4' };
      refreshJobPricing(session, job);
      return send(res, 200, { status: 'success', message: 'Settings updated', data: jobView(job) });
    }

    // ---- Payment (mock gateway: keys not starting with rzp_ take this path) ----

    const orderRoute = path.match(/^\/print-jobs\/([^/]+)\/payment\/order$/);
    if (method === 'POST' && orderRoute) {
      const job = jobs.get(orderRoute[1]);
      if (!job) return fail(res, 404, 'JOB_NOT_FOUND', 'Print job not found');
      const existing = [...orders.values()].find((o) => o.jobId === job.id && !o.paid);
      const order = existing || {
        orderId: `order_${crypto.randomUUID()}`, jobId: job.id, amount: job.pricing.totalAmount,
        currency: 'INR', paid: false, paymentId: null, createdAt: Date.now(),
      };
      orders.set(order.orderId, order);
      return send(res, 201, {
        status: 'success', message: 'Order created',
        data: {
          keyId: 'mock_key_local', orderId: order.orderId, amount: order.amount, currency: order.currency,
          jobId: job.id, status: 'created', createdAt: new Date(order.createdAt).toISOString(),
        },
      });
    }

    if (method === 'POST' && path === '/payment/mock/simulate-success') {
      const { orderId } = await readJson(req);
      const order = orders.get(orderId);
      if (!order) return fail(res, 404, 'ORDER_NOT_FOUND', 'Order not found');
      order.paymentId = `pay_${crypto.randomUUID()}`;
      return send(res, 200, {
        status: 'success', message: 'Simulated',
        data: { orderId, paymentId: order.paymentId, signature: 'mock_signature', note: 'Mock gateway: no real charge.' },
      });
    }

    if (method === 'POST' && path === '/payment/verify') {
      const body = await readJson(req);
      const order = orders.get(body.orderId);
      if (!order || order.paymentId !== body.paymentId) {
        return fail(res, 400, 'PAYMENT_NOT_VERIFIED', 'Payment could not be verified.');
      }
      const job = jobs.get(order.jobId);
      if (job.pricing.totalAmount !== order.amount) {
        return fail(res, 409, 'AMOUNT_MISMATCH', 'The amount paid does not match this job.');
      }
      order.paid = true;
      job.paid = true;
      job.status = 'queued';
      job.queuedAt = Date.now();
      return send(res, 200, {
        status: 'success', message: 'Verified',
        data: {
          verified: true, paymentId: order.paymentId, orderId: order.orderId, amount: order.amount,
          currency: order.currency, method: 'mock', status: 'captured', capturedAt: new Date().toISOString(),
        },
      });
    }

    const statusRoute = path.match(/^\/payment\/order\/([^/]+)\/status$/);
    if (method === 'GET' && statusRoute) {
      const order = orders.get(statusRoute[1]);
      if (!order) return fail(res, 404, 'ORDER_NOT_FOUND', 'Order not found');
      return send(res, 200, {
        status: 'success',
        data: {
          orderId: order.orderId, amount: order.amount, currency: order.currency,
          status: order.paid ? 'paid' : 'created', createdAt: new Date(order.createdAt).toISOString(),
          isPaid: order.paid, amountMismatch: false,
        },
      });
    }

    // ---- Queue ----

    const queueRoute = path.match(/^\/queue\/jobs\/([^/]+)$/);
    if (method === 'GET' && queueRoute) {
      const job = jobs.get(queueRoute[1]);
      if (!job) return fail(res, 404, 'JOB_NOT_FOUND', 'Print job not found');
      return send(res, 200, { status: 'success', data: { jobId: job.id, ...queueStatus(job) } });
    }

    // Cash at the counter is not modelled.
    if (path.includes('/payment/cash') || path.includes('/payment/order/') && path.endsWith('/cancel')) {
      return fail(res, 501, 'MOCK_NOT_IMPLEMENTED', 'Mock: cash payment is not modelled.');
    }

    return fail(res, 404, 'MOCK_NO_ROUTE', `Mock: no route ${method} ${path}`);
  }

  function proxy(req, res) {
    if (!nextPort) {
      return fail(res, 404, 'MOCK_NO_ROUTE', `Mock: no route ${req.method} ${req.url}`);
    }
    const upstream = http.request(
      { host: 'localhost', port: nextPort, path: req.url, method: req.method, headers: req.headers },
      (up) => {
        res.writeHead(up.statusCode, up.headers);
        up.pipe(res);
      },
    );
    upstream.on('error', (e) => {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end(`Next dev server not reachable on ${nextPort}: ${e.message}`);
    });
    req.pipe(upstream);
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://mock.local');
    if (url.pathname.startsWith('/api/v1/')) {
      return api(req, res, url.pathname.slice('/api/v1'.length)).catch((err) => {
        fail(res, 500, 'MOCK_ERROR', String(err && err.message));
      });
    }
    proxy(req, res);
  });

  return { server, sessions };
}

module.exports = { createMockBackend, KIOSKS, MAX_FILES, MAX_FILE_BYTES };

if (require.main === module) {
  const port = Number(process.env.MOCK_PORT || 3100);
  const nextPort = Number(process.env.MOCK_NEXT_PORT || 3101);
  const ttlMs = Number(process.env.MOCK_TTL_SEC || 900) * 1000;
  const { server } = createMockBackend({ ttlMs, nextPort, log: (m) => console.log(`[mock] ${m}`) });
  server.listen(port, () => {
    console.log(`[mock] backend on ${port}, proxying to Next on ${nextPort}, session TTL ${ttlMs / 1000}s`);
  });
}
