// A tiny local stand-in for the parts of the Stripe API that card payments use, so the end-to-end
// suite runs without real Stripe keys (locally and on GitHub). The emulator backend talks to it when
// backend/.env.local has STRIPE_API_BASE=http://127.0.0.1:12111 and a sk_test_ key.
import { createServer } from 'node:http';

/** a[b][0][c]=1 → { a: { b: [ { c: '1' } ] } } */
function parseForm(body) {
  const out = {};
  for (const pair of body.split('&').filter(Boolean)) {
    const [k, v = ''] = pair.split('=').map(x => decodeURIComponent(x.replace(/\+/g, ' ')));
    const keys = k.replace(/\]/g, '').split('[');
    let node = out;
    keys.forEach((key, i) => {
      if (i === keys.length - 1) node[key] = v;
      else node = node[key] ??= /^\d+$/.test(keys[i + 1]) ? [] : {};
    });
  }
  return out;
}

export async function startFakeStripe(port = 12111) {
  const sessions = new Map();
  const idem = new Map();
  const requests = [];
  const refunds = [];
  const refunded = new Map();
  let n = 0;
  const state = { failNext: null, failRefund: null };
  const send = (res, status, json) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
  const error = (res, status, message, code) => send(res, status, { error: { message, code, type: 'invalid_request_error' } });

  const server = createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      const params = req.method === 'POST' ? parseForm(body) : Object.fromEntries(url.searchParams);
      requests.push({ method: req.method, path: url.pathname, headers: req.headers, params, raw: body });
      if (!/^Bearer sk_test_/.test(req.headers.authorization ?? '')) return error(res, 401, 'Invalid API Key provided');
      if (!req.headers['stripe-version']) return error(res, 400, 'Missing Stripe-Version');
      const key = req.headers['idempotency-key'];
      if (key && idem.has(key)) return send(res, 200, idem.get(key));
      let m;
      if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
        if (state.failNext) { const f = state.failNext; state.failNext = null; return error(res, 400, f, 'test_failure'); }
        const item = params.line_items?.[0] ?? {};
        const id = `cs_test_fake${++n}`;
        const s = {
          id, object: 'checkout.session', livemode: false, url: `http://127.0.0.1:${port}/pay/${id}`,
          amount_total: Number(item.price_data?.unit_amount) * Number(item.quantity ?? 1), currency: item.price_data?.currency,
          metadata: params.metadata ?? {}, client_reference_id: params.client_reference_id ?? null, customer_email: params.customer_email ?? null,
          payment_method_types: params.payment_method_types ?? [], payment_status: 'unpaid', status: 'open', payment_intent: null,
          success_url: params.success_url, cancel_url: params.cancel_url, expires_at: Number(params.expires_at),
        };
        sessions.set(id, s);
        if (key) idem.set(key, s);
        return send(res, 200, s);
      }
      if (req.method === 'GET' && (m = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(url.pathname))) {
        const s = sessions.get(m[1]);
        return s ? send(res, 200, s) : error(res, 404, `No such checkout.session: '${m[1]}'`, 'resource_missing');
      }
      if (req.method === 'POST' && (m = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(url.pathname))) {
        const s = sessions.get(m[1]);
        if (!s) return error(res, 404, 'No such checkout.session', 'resource_missing');
        if (s.status !== 'open') return error(res, 400, `Only Checkout Sessions with a status in ["open"] can be expired.`);
        s.status = 'expired';
        return send(res, 200, s);
      }
      if (req.method === 'POST' && url.pathname === '/v1/refunds') {
        if (state.failRefund) { const f = state.failRefund; state.failRefund = null; return error(res, 402, f, 'charge_already_refunded'); }
        const s = [...sessions.values()].find(x => x.payment_intent && x.payment_intent === params.payment_intent);
        if (!s) return error(res, 404, `No such payment_intent: '${params.payment_intent}'`, 'resource_missing');
        const amount = Number(params.amount ?? s.amount_total);
        const done = refunded.get(s.payment_intent) ?? 0;
        if (amount + done > s.amount_total) return error(res, 400, `Refund amount ($${(amount / 100).toFixed(2)}) is greater than unrefunded amount on charge ($${((s.amount_total - done) / 100).toFixed(2)})`, 'amount_too_large');
        refunded.set(s.payment_intent, done + amount);
        const rf = { id: `re_test_fake${++n}`, object: 'refund', amount, currency: s.currency, payment_intent: s.payment_intent, status: 'succeeded', reason: params.reason ?? null, metadata: params.metadata ?? {} };
        refunds.push(rf);
        if (key) idem.set(key, rf);
        return send(res, 200, rf);
      }
      error(res, 404, `Unrecognized request URL (${req.method}: ${url.pathname})`);
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });

  return {
    sessions, requests, state, refunds,
    /** The learner pays on Stripe's page (amountTotal: pretend Stripe charged a different amount). */
    pay(id, { amountTotal } = {}) {
      const s = sessions.get(id);
      Object.assign(s, { payment_status: 'paid', status: 'complete', payment_intent: `pi_test_fake${++n}` });
      if (amountTotal !== undefined) s.amount_total = amountTotal;
      return s;
    },
    expire(id) { const s = sessions.get(id); s.status = 'expired'; return s; },
    close: () => new Promise(r => server.close(r)),
  };
}
