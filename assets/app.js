(() => {
  const API = (window.BANDS && window.BANDS.api) || '';
  const RPC = (window.BANDS && window.BANDS.rpc) || ((window.BANDS && window.BANDS.api) || '') + '/api/rpc';
  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const SOL = 'So11111111111111111111111111111111111111112';
  const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
  const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
  const IS_PHONE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = n => (n === null || n === undefined || n === '') ? '' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9-]/g, '');
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let token = null; try { token = localStorage.getItem('bands_token'); } catch (e) {}
  let wallet = null; try { wallet = localStorage.getItem('bands_wallet'); } catch (e) {}
  let state = { cards: [], card: null, payment: null, timers: {} };

  const provider = () => (window.phantom && window.phantom.solana && window.phantom.solana.isPhantom) ? window.phantom.solana : null;

  function toast(msg, kind) {
    const t = $('toast'); t.textContent = msg; t.className = 'toast show ' + (kind || '');
    clearTimeout(state.timers.toast); state.timers.toast = setTimeout(() => t.className = 'toast', 5200);
  }

  async function api(path, opts = {}) {
    if (!API) throw Object.assign(new Error('Card service is starting up. Try again shortly.'), { code: 'NO_API' });
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (opts.method === 'POST') headers['Idempotency-Key'] = opts.idem || rid();
    let res;
    try { res = await fetch(API + path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined }); }
    catch (e) { throw Object.assign(new Error('Can\'t reach Singularity right now. Check your connection.'), { code: 'NETWORK' }); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data?.error?.code === 'SIGN_IN') { signOut(true); }
    if (!res.ok) throw Object.assign(new Error(data?.error?.message || 'Something went wrong. Try again.'), { code: data?.error?.code, status: res.status });
    return data;
  }

  // ---------- views ----------
  function show(view) {
    ['v-signin', 'v-new', 'v-pay', 'v-card'].forEach(v => $(v).hidden = v !== view);
    stopTimers();
    scrollTo({ top: 0, behavior: 'smooth' });
  }
  function stopTimers() { ['pay', 'switch', 'codes', 'eta'].forEach(k => { clearInterval(state.timers[k]); clearTimeout(state.timers[k]); }); }

  function setHeader() {
    const b = $('connect');
    b.querySelector('span').textContent = token ? short(wallet) : 'Connect Phantom';
    $('signout').hidden = !token;
  }
  const short = w => w ? w.slice(0, 4) + '…' + w.slice(-4) : '';

  // ---------- sign in ----------
  async function signIn() {
    const p = provider();
    if (!p) { window.open('https://phantom.com/download', '_blank', 'noopener'); return; }
    const btn = $('signin-btn'); btn.disabled = true;
    try {
      const r = await p.connect();
      const w = r.publicKey.toString();
      const n = await api('/api/auth/nonce', { method: 'POST', body: { wallet: w } });
      const signed = await p.signMessage(new TextEncoder().encode(n.message), 'utf8');
      const sig = btoa(String.fromCharCode(...signed.signature));
      const v = await api('/api/auth/verify', { method: 'POST', body: { wallet: w, message: n.message, signature: sig } });
      token = v.token; wallet = v.wallet;
      try { localStorage.setItem('bands_token', token); localStorage.setItem('bands_wallet', wallet); } catch (e) {}
      setHeader(); await loadCards();
    } catch (e) {
      toast(e.code === 4001 || /reject|cancel/i.test(e.message) ? 'Sign-in cancelled.' : e.message, 'err');
    } finally { btn.disabled = false; }
  }
  function signOut(expired) {
    token = null; wallet = null;
    try { localStorage.removeItem('bands_token'); localStorage.removeItem('bands_wallet'); } catch (e) {}
    setHeader(); show('v-signin');
    if (expired) toast('Your session ended. Sign in again.');
  }

  // ---------- cards ----------
  // Money held for this customer after a failed card: show it plainly so nobody thinks it's gone.
  async function loadCredits() {
    try {
      const me = await api('/api/me'); const cr = (me.credits || []).filter(c => c.amount_usd);
      const el = $('credit'); if (!cr.length) { el.hidden = true; return; }
      const total = cr.reduce((s, c) => s + c.amount_usd, 0);
      const refund = cr.some(c => c.status === 'refund_due');
      el.innerHTML = `<i class="ti ti-shield-check" aria-hidden="true"></i><div><b>${usd(total)} is held safely for you.</b><span>${refund
        ? 'We\'re sending it back to your wallet. Message us on X if you have any questions.'
        : 'Your last card didn\'t go through, so we\'re making you a new one with this money. No need to pay again. It appears here by itself.'}</span></div>`;
      el.hidden = false;
      clearTimeout(state.timers.credit); state.timers.credit = setTimeout(() => { loadCredits(); if (!$('v-new').hidden || !$('v-card').hidden) loadCards(); }, 30000);
    } catch (e) {}
  }

  async function loadCards() {
    loadCredits();
    try {
      const r = await api('/api/cards');
      state.cards = r.cards || [];
      if (r.pending_payment_id && !state.cards.length) { await openPayment(r.pending_payment_id); return; }
      if (!state.cards.length) { show('v-new'); return; }
      await openCard(state.cards[0].id);
    } catch (e) { if (e.status !== 401) { toast(e.message, 'err'); show('v-new'); } }
  }

  function cardFace(c) {
    const pending = c.activation_pending;
    return `
      <span class="wm">singularity<b>.</b></span>
      <div class="chip"></div>
      <svg class="nfc" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M8 7.5a6 6 0 0 1 0 9"/><path d="M12 5a9.5 9.5 0 0 1 0 14"/><path d="M16 2.8a13 13 0 0 1 0 18.4"/></svg>
      <span class="num">${pending ? 'Switching on' : '&bull;&bull;&bull;&bull; ' + esc(c.last4 || '')}</span>
      <span class="tag">${c.frozen ? 'frozen' : 'debit'}</span>
      <div class="sheen"></div>`;
  }

  async function openCard(id) {
    show('v-card');
    $('card-face').innerHTML = cardFace({ activation_pending: true });
    try {
      const r = await api('/api/cards/' + encodeURIComponent(id));
      state.card = r.card; renderCard();
      loadTx(); loadCodes();
      state.timers.codes = setInterval(loadCodes, 20000);
    } catch (e) { toast(e.message, 'err'); }
  }

  function renderCard() {
    const c = state.card; if (!c) return;
    $('card-face').innerHTML = cardFace(c);
    $('card-face').classList.toggle('frozen', !!c.frozen);
    const sw = c.activation_pending;
    $('switching').hidden = !sw;
    $('bal').textContent = sw ? 'Switching on…' : (c.balance_usd !== null ? usd(c.balance_usd) : 'Loading…');
    $('bal-asof').textContent = c.balance_as_of ? 'as of ' + new Date(c.balance_as_of).toLocaleTimeString() : '';
    $('c-last4').textContent = sw ? 'Shown once switched on' : '•••• ' + (c.last4 || '');
    $('c-exp').textContent = sw ? 'Shown once switched on' : (c.expiry || '');
    $('c-status').textContent = c.status === 'failed' ? 'Cancelled and refunded' : sw ? 'Switching on' : c.frozen ? 'Frozen' : 'Active';
    const fz = $('freeze'); fz.classList.toggle('on', !!c.frozen); fz.setAttribute('aria-pressed', String(!!c.frozen));
    ['reveal', 'wallet-btn', 'freeze'].forEach(id => $(id).toggleAttribute('data-locked', !!sw));
    const min = c.first_topup_done ? 9 : (c.first_topup_min_usd || 10);
    $('t-min').textContent = c.first_topup_done ? 'Minimum $9.' : `First top-up: minimum $${min}. Your card switches on a few minutes after it lands.`;
    $('t-amt').min = min; if (!$('t-amt').value) $('t-amt').placeholder = String(min);
    clearInterval(state.timers.switch);
    if (sw && c.status !== 'failed') state.timers.switch = setInterval(refreshCard, 45000);
  }

  async function refreshCard() {
    if (!state.card) return;
    try { const r = await api('/api/cards/' + encodeURIComponent(state.card.id)); const was = state.card.activation_pending; state.card = r.card; renderCard(); if (was && !r.card.activation_pending) toast('Your card is on. You can pay with it now.', 'ok'); }
    catch (e) { if (e.code !== 'PROVIDER_BUSY') toast(e.message, 'err'); }
  }

  async function loadTx() {
    const box = $('tx');
    try {
      const r = await api('/api/cards/' + encodeURIComponent(state.card.id) + '/transactions');
      const rows = r.data || [];
      box.innerHTML = rows.length ? rows.map(t => `
        <div class="txr">
          <span class="txi"><i class="ti ${t.amount_usd > 0 ? 'ti-arrow-down-left' : t.status === 'declined' || t.decline_reason ? 'ti-ban' : 'ti-shopping-bag'}" aria-hidden="true"></i></span>
          <span class="txd"><b>${esc(t.description || 'Card')}</b><small>${t.date ? esc(new Date(t.date).toLocaleString()) : ''}${t.decline_reason ? ' · ' + esc(t.decline_reason) : ''}</small></span>
          <span class="txa ${t.amount_usd > 0 ? 'in' : ''}">${t.amount_usd > 0 ? '+' : ''}${usd(t.amount_usd)}</span>
        </div>`).join('') + (r.stale ? '<div class="note">Refreshing in a moment.</div>' : '')
        : `<div class="empty" style="padding:34px 16px"><i class="ti ti-sparkles" aria-hidden="true"></i><h4>Your first payment shows here</h4><p>Top-ups and purchases appear in real time.</p></div>`;
    } catch (e) { box.innerHTML = `<div class="note">${esc(e.message)}</div>`; }
  }

  async function loadCodes() {
    if (!state.card) return;
    try {
      const r = await api('/api/cards/' + encodeURIComponent(state.card.id) + '/codes');
      const codes = r.codes || [];
      $('codes').innerHTML = codes.length ? codes.map(c => `
        <div class="code"><span class="cv">${esc(c.code)}</span><span class="ck">${esc(String(c.kind || '').replace(/_/g, ' ').replace('payment 3ds', 'Online payment check'))}<small>${c.received_at ? esc(new Date(c.received_at).toLocaleTimeString()) : ''}</small></span><button class="pill sm" data-copy="${esc(c.code)}"><i class="ti ti-copy" aria-hidden="true"></i></button></div>`).join('')
        : `<div class="note">When a shop asks for a code, it appears here within seconds.</div>`;
    } catch (e) { if (e.code !== 'PROVIDER_BUSY') $('codes').innerHTML = `<div class="note">${esc(e.message)}</div>`; }
  }

  // ---------- checkout ----------
  async function startNewCard(e) {
    e.preventDefault();
    const phone = $('n-phone').value.replace(/[\s()-]/g, '');
    const amount = Number($('n-amt').value);
    const email = $('n-email').value.trim();
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) return fieldErr('n-err', 'Enter your mobile number with country code, e.g. +44 7911 123456.');
    if (!(amount >= 10)) return fieldErr('n-err', 'Start with at least $10.');
    fieldErr('n-err', '');
    const btn = $('n-go'); btn.disabled = true;
    try {
      const r = await api('/api/checkout/card', { method: 'POST', body: { phone, amount_usd: amount, email: email || undefined } });
      state.payment = r.payment; renderPay();
    } catch (err) { fieldErr('n-err', err.message); } finally { btn.disabled = false; }
  }

  async function startTopup(e) {
    e.preventDefault();
    const c = state.card; const amount = Number($('t-amt').value);
    const min = c.first_topup_done ? 9 : (c.first_topup_min_usd || 10);
    if (!(amount >= min)) return fieldErr('t-err', `The minimum is $${min}.`);
    fieldErr('t-err', '');
    const btn = $('t-go'); btn.disabled = true;
    try {
      const r = await api('/api/checkout/topup', { method: 'POST', body: { card_id: c.id, amount_usd: amount } });
      state.payment = r.payment; renderPay();
    } catch (err) { fieldErr('t-err', err.message); } finally { btn.disabled = false; }
  }

  function fieldErr(id, msg) { $(id).textContent = msg; }

  async function openPayment(id) {
    try { const r = await api('/api/payments/' + encodeURIComponent(id)); state.payment = r.payment; renderPay(); }
    catch (e) { toast(e.message, 'err'); show('v-new'); }
  }

  const DONE = ['completed', 'failed', 'expired', 'underpaid'];
  const sentKey = id => 'bands_sent_' + id;
  const getSent = id => { try { return JSON.parse(localStorage.getItem(sentKey(id)) || 'null'); } catch (e) { return null; } };
  const setSent = (id, v) => { try { localStorage.setItem(sentKey(id), JSON.stringify(v)); } catch (e) {} };

  function renderPay() {
    const p = state.payment; show('v-pay');
    $('p-title').innerHTML = p.purpose === 'card' ? 'Pay for your card<span class="dot">.</span>' : 'Top up your card<span class="dot">.</span>';
    $('p-on').textContent = usd(p.amount_usd);
    $('p-price').textContent = p.purpose === 'card' ? 'Card + first load + fees' : 'Load + fees';
    $('p-total').textContent = `${Number(p.pay_amount).toFixed(2)} ${p.pay_currency || 'USDC'}`;
    $('p-addr').textContent = p.pay_address || '';
    $('p-exp').textContent = p.expires_at ? 'Link valid until ' + new Date(p.expires_at).toLocaleString() : '';
    const q = $('p-qr'); q.innerHTML = '';
    if (p.solana_pay_url && window.QRCode) new QRCode(q, { text: p.solana_pay_url, width: 168, height: 168, colorDark: '#070707', colorLight: '#efeadf', correctLevel: QRCode.CorrectLevel.M });
    setPayStatus(p.status);
    schedulePoll();
  }

  // Poll fast once money is moving, slower while we wait for it.
  function schedulePoll() {
    clearTimeout(state.timers.pay);
    const p = state.payment; if (!p || DONE.includes(p.status)) return;
    const moving = p.status !== 'waiting' || getSent(p.id);
    state.timers.pay = setTimeout(async () => { await pollPay(); schedulePoll(); }, moving ? 2500 : 5000);
  }

  const PAY_TEXT = {
    waiting: ['Waiting for your payment', 'ti-clock'],
    sent: ['Payment sent. Confirming on Solana…', 'ti-loader-2'],
    paid: ['Payment received. Making your card…', 'ti-loader-2'],
    processing: ['Payment received. Loading your card…', 'ti-loader-2'],
    completed: ['Done. Your card is ready.', 'ti-circle-check'],
    failed: ['That card didn\'t go through. Your payment is held safely and we\'re making you a new card with it automatically.', 'ti-shield-check'],
    expired: ['This payment link expired. Start again.', 'ti-clock-x'],
    underpaid: ['Less than the full amount arrived. Message us on X and we\'ll sort it.', 'ti-alert-circle']
  };

  function setPayStatus(s) {
    const p = state.payment || {};
    const sent = getSent(p.id);
    const shown = (s === 'waiting' && sent) ? 'sent' : s;
    const [t, i] = PAY_TEXT[shown] || [shown, 'ti-clock'];
    $('p-status').innerHTML = `<i class="ti ${i} ${i === 'ti-loader-2' ? 'spin' : ''}" aria-hidden="true"></i>${esc(t)}`;
    $('p-status').className = 'paystat ' + shown;
    $('p-paybox').hidden = shown !== 'waiting';
    $('p-back').hidden = ['sent', 'paid', 'processing'].includes(shown);
    const inFlight = shown !== 'waiting' && shown !== 'expired';
    $('p-progress').hidden = !inFlight;
    $('p-qrpanel').hidden = inFlight;
    const card = p.purpose === 'card';
    $('p-title').innerHTML = (shown === 'completed' ? (card ? 'Your card is ready' : 'Topped up') : inFlight && !['failed','underpaid'].includes(shown) ? (card ? 'Your card is coming' : 'Topping up') : (card ? 'Pay for your card' : 'Top up your card')) + '<span class="dot">.</span>';
    if (inFlight) renderSteps(shown, sent);
  }

  function renderSteps(s, sent) {
    const p = state.payment;
    const rank = { sent: 1, paid: 2, processing: 3, completed: 4, failed: 3, underpaid: 1 }[s] ?? 0;
    const card = p.purpose === 'card';
    const steps = [
      ['ti-send', 'Sent from your wallet', sent && sent.sig ? `<a href="https://solscan.io/tx/${esc(sent.sig)}" target="_blank" rel="noopener">View transaction <i class="ti ti-external-link" aria-hidden="true"></i></a>` : ''],
      ['ti-shield-check', 'Received in full', p.received_usdc ? `${Number(p.received_usdc).toFixed(2)} USDC arrived` : 'Confirming on Solana, usually under 30 seconds'],
      ['ti-credit-card', card ? 'Making your card' : 'Loading your card', card ? 'Your card is issued and loaded' : 'Your balance is being added'],
      ['ti-circle-check', card ? 'Card ready' : 'Balance ready', 'Opens here by itself']
    ];
    const failed = s === 'failed';
    $('p-steps').innerHTML = steps.map(([ic, title, sub], k) => {
      const st = k < rank ? 'done' : (k === rank ? (failed ? 'bad' : 'now') : 'todo');
      const icon = st === 'done' ? 'ti-check' : st === 'now' ? 'ti-loader-2 spin' : st === 'bad' ? 'ti-x' : ic;
      return `<li class="${st}"><span class="ic"><i class="ti ${icon}" aria-hidden="true"></i></span><div><b>${esc(title)}</b><small>${sub}</small></div></li>`;
    }).join('');
    const received = rank >= 2 && !failed;
    $('p-safe').innerHTML = failed
      ? '<i class="ti ti-shield-check" aria-hidden="true"></i>Your payment is held safely. We\'re making you a new card with it, no need to pay again.'
      : received
        ? '<i class="ti ti-shield-check" aria-hidden="true"></i>Your payment arrived safely. Nothing else is needed from you.'
        : '<i class="ti ti-shield-check" aria-hidden="true"></i>Your payment is on its way. Keep this page open or come back later.';
    const t0 = (sent && sent.at) || state.payStarted || (state.payStarted = Date.now());
    const tick = () => {
      const secs = Math.max(0, Math.floor((Date.now() - t0) / 1000));
      const el = $('p-eta'); if (!el) return;
      const so = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} so far`;
      el.textContent = s === 'completed' ? 'All done.' : failed ? '' :
        (card ? `Most cards are ready in a few minutes. Some take up to an hour while the card network approves them. ${so}. You can close this page: sign back in any time and your card will be here.` : `Most top-ups land in about a minute, some take longer while the card network confirms. ${so}.`);
    };
    tick(); clearInterval(state.timers.eta);
    if (!['completed', 'failed'].includes(s)) state.timers.eta = setInterval(tick, 1000);
  }

  async function pollPay() {
    const p = state.payment; if (!p) return;
    try {
      const r = await api('/api/payments/' + encodeURIComponent(p.id));
      state.payment = r.payment; setPayStatus(r.payment.status);
      if (r.payment.card_id && r.payment.purpose === 'card' && ['processing', 'completed'].includes(r.payment.status)) { clearTimeout(state.timers.pay); clearInterval(state.timers.eta); toast('Your card is here. It switches on in a few minutes.', 'ok'); setTimeout(() => openCard(r.payment.card_id), 1200); return; }
      if (DONE.includes(r.payment.status)) {
        clearTimeout(state.timers.pay); clearInterval(state.timers.eta);
        if (r.payment.status === 'completed' && r.payment.card_id) { toast('Your card is ready.', 'ok'); setTimeout(() => openCard(r.payment.card_id), 1500); }
      }
    } catch (e) { /* keep polling quietly */ }
  }

  // Pay from Phantom: optional Jupiter swap to exact USDC, then one small USDC transfer to the one-time payment address.
  async function payWithPhantom() {
    const p = state.payment, ph = provider();
    if (!ph) { window.open('https://phantom.com/download', '_blank', 'noopener'); return; }
    if (!window.solanaWeb3) return toast('Still loading. Try again in a second.', 'err');
    const W = window.solanaWeb3, conn = new W.Connection(RPC, 'confirmed');
    const btn = $('p-phantom'); btn.disabled = true;
    try {
      const { publicKey } = await ph.connect();
      const owner = publicKey;
      const amountUnits = Math.round(Number(p.pay_amount) * 1e6);
      const mint = new W.PublicKey(USDC), tokenProg = new W.PublicKey(TOKEN_PROGRAM), ataProg = new W.PublicKey(ATA_PROGRAM);
      const ata = o => W.PublicKey.findProgramAddressSync([o.toBuffer(), tokenProg.toBuffer(), mint.toBuffer()], ataProg)[0];
      const fromAta = ata(owner);

      const payWith = $('p-token').dataset.mint || USDC;
      if (payWith !== USDC) {
        let have = 0;
        try { const b = await conn.getTokenAccountBalance(fromAta); have = Number(b.value.amount); } catch (e) { have = 0; }
        const need = amountUnits - have;
        if (need > 0) {
          btn.querySelector('span').textContent = 'Swapping to USDC…';
          const q = await fetch(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${payWith}&outputMint=${USDC}&amount=${need}&swapMode=ExactOut&slippageBps=100&maxAccounts=40`).then(r => r.json());
          if (!q || q.error || !q.inAmount) throw new Error('No swap route for that token right now. Try USDC or SOL.');
          const s = await fetch('https://lite-api.jup.ag/swap/v1/swap', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quoteResponse: q, userPublicKey: owner.toBase58(), wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, prioritizationFeeLamports: 'auto' }) }).then(r => r.json());
          if (!s.swapTransaction) throw new Error('The swap could not be built. Try again.');
          const vtx = W.VersionedTransaction.deserialize(Uint8Array.from(atob(s.swapTransaction), c => c.charCodeAt(0)));
          const { signature } = await ph.signAndSendTransaction(vtx);
          await conn.confirmTransaction(signature, 'confirmed');
        }
      }

      btn.querySelector('span').textContent = 'Confirm in Phantom…';
      const dest = new W.PublicKey(p.pay_address), toAta = ata(dest);
      const createAta = new W.TransactionInstruction({
        programId: ataProg,
        keys: [
          { pubkey: owner, isSigner: true, isWritable: true }, { pubkey: toAta, isSigner: false, isWritable: true },
          { pubkey: dest, isSigner: false, isWritable: false }, { pubkey: mint, isSigner: false, isWritable: false },
          { pubkey: W.SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: tokenProg, isSigner: false, isWritable: false }
        ],
        data: Uint8Array.of(1)
      });
      const data = new Uint8Array(10); data[0] = 12;
      let v = BigInt(amountUnits); for (let i = 1; i <= 8; i++) { data[i] = Number(v & 255n); v >>= 8n; } data[9] = 6;
      const transfer = new W.TransactionInstruction({
        programId: tokenProg,
        keys: [
          { pubkey: fromAta, isSigner: false, isWritable: true }, { pubkey: mint, isSigner: false, isWritable: false },
          { pubkey: toAta, isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false }
        ],
        data
      });
      const { blockhash } = await conn.getLatestBlockhash('confirmed');
      const tx = new W.Transaction({ feePayer: owner, recentBlockhash: blockhash }).add(createAta, transfer);
      const { signature } = await ph.signAndSendTransaction(tx);
      setSent(p.id, { sig: signature, at: Date.now() });
      setPayStatus(p.status); schedulePoll(); pollPay();
    } catch (e) {
      toast(e.code === 4001 || /reject|cancel|declined/i.test(e.message || '') ? 'Payment cancelled.' : (e.message || 'Payment failed.'), 'err');
    } finally { btn.disabled = false; btn.querySelector('span').textContent = 'Pay with Phantom'; }
  }

  // ---------- card actions ----------
  async function reveal() {
    if (state.card.activation_pending) return toast('Card details show once your card is switched on.');
    const btn = $('reveal'); btn.disabled = true;
    try {
      const d = await api('/api/cards/' + encodeURIComponent(state.card.id) + '/reveal', { method: 'POST' });
      const num = String(d.number || '').replace(/(\d{4})(?=\d)/g, '$1 ');
      $('det').innerHTML = `
        <div class="detrow"><span>Number</span><b>${esc(num)}</b><button class="pill sm" data-copy="${esc(d.number)}"><i class="ti ti-copy" aria-hidden="true"></i></button></div>
        <div class="detrow"><span>Expiry</span><b>${esc(d.expiry)}</b><button class="pill sm" data-copy="${esc(d.expiry)}"><i class="ti ti-copy" aria-hidden="true"></i></button></div>
        <div class="detrow"><span>CVV</span><b>${esc(d.cvv)}</b><button class="pill sm" data-copy="${esc(d.cvv)}"><i class="ti ti-copy" aria-hidden="true"></i></button></div>
        <div class="note">Hidden again in <span id="det-t">60</span>s.</div>`;
      $('det').hidden = false;
      let s = 60; clearInterval(state.timers.det);
      state.timers.det = setInterval(() => { s--; const el = $('det-t'); if (el) el.textContent = s; if (s <= 0) hideDetails(); }, 1000);
    } catch (e) { toast(e.message, 'err'); } finally { btn.disabled = false; }
  }
  function hideDetails() { clearInterval(state.timers.det); $('det').innerHTML = ''; $('det').hidden = true; }

  async function toggleFreeze() {
    const c = state.card; if (c.activation_pending) return toast('Freeze works once your card is switched on.');
    const fz = $('freeze'); fz.disabled = true;
    try { const r = await api('/api/cards/' + encodeURIComponent(c.id) + (c.frozen ? '/unfreeze' : '/freeze'), { method: 'POST' }); c.frozen = r.frozen; renderCard(); toast(r.frozen ? 'Card frozen. New payments are blocked.' : 'Card unfrozen.', 'ok'); }
    catch (e) { toast(e.message, 'err'); } finally { fz.disabled = false; }
  }

  async function addToWallet() {
    if (state.card.activation_pending) return toast('Apple Pay and Google Pay work once your card is switched on.');
    const btn = $('wallet-btn'); btn.disabled = true;
    try {
      const r = await api('/api/cards/' + encodeURIComponent(state.card.id) + '/wallet-code', { method: 'POST' });
      if (!r.wallet_link) throw new Error('Wallet link not ready. Try again in a moment.');
      const box = $('wallet-box'); box.hidden = false;
      if (IS_PHONE) {
        box.innerHTML = `<a class="btn full" href="${esc(r.wallet_link)}" rel="noopener"><i class="ti ti-device-mobile" aria-hidden="true"></i> Open in Wallet</a><div class="note">Opens Apple Wallet or Google Wallet and adds your card.</div>`;
      } else {
        box.innerHTML = `<div class="qrwrap" id="w-qr"></div><div class="note">Scan with your phone's camera to add the card to Apple Pay or Google Pay. This code is personal and works once.</div>`;
        new QRCode($('w-qr'), { text: r.wallet_link, width: 180, height: 180, colorDark: '#070707', colorLight: '#efeadf', correctLevel: QRCode.CorrectLevel.M });
      }
      clearTimeout(state.timers.wallet); state.timers.wallet = setTimeout(() => { box.innerHTML = ''; box.hidden = true; }, 5 * 60 * 1000);
    } catch (e) { toast(e.message, 'err'); } finally { btn.disabled = false; }
  }

  // ---------- pay-with token dropdown ----------
  function tokenPick(mint, sym, img) {
    const t = $('p-token'); t.dataset.mint = mint;
    t.querySelector('img').src = img; t.querySelector('span').textContent = sym;
    $('p-tokdd').classList.remove('open');
    $('p-swapnote').textContent = mint === USDC ? '' : 'Phantom will ask twice: a swap to the exact USDC amount, then the payment.';
  }

  // ---------- wire up ----------
  document.addEventListener('click', e => {
    const c = e.target.closest('[data-copy]');
    if (c) { navigator.clipboard.writeText(c.dataset.copy).then(() => toast('Copied.', 'ok')).catch(() => {}); }
    if (!e.target.closest('#p-tokdd')) $('p-tokdd').classList.remove('open');
  });
  $('connect').addEventListener('click', () => token ? null : signIn());
  $('signin-btn').addEventListener('click', signIn);
  $('signout').addEventListener('click', () => signOut(false));
  $('new-form').addEventListener('submit', startNewCard);
  $('topup-form').addEventListener('submit', startTopup);
  $('p-phantom').addEventListener('click', payWithPhantom);
  $('p-back').addEventListener('click', () => { stopTimers(); state.card ? openCard(state.card.id) : loadCards(); });
  $('reveal').addEventListener('click', reveal);
  $('freeze').addEventListener('click', toggleFreeze);
  $('wallet-btn').addEventListener('click', addToWallet);
  $('codes-refresh').addEventListener('click', loadCodes);
  $('tx-refresh').addEventListener('click', loadTx);
  $('p-token').addEventListener('click', e => { e.stopPropagation(); $('p-tokdd').classList.toggle('open'); });
  document.querySelectorAll('#p-tokdd .dd-list button[data-mint]').forEach(b => b.addEventListener('click', () => tokenPick(b.dataset.mint, b.dataset.sym, b.querySelector('img').src)));
  $('p-mint-go').addEventListener('click', () => {
    const m = $('p-mint').value.trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(m)) return toast('Paste a valid token address.', 'err');
    tokenPick(m, m.slice(0, 4) + '…' + m.slice(-4), $('p-token').querySelector('img').src);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.card && !$('v-card').hidden) { refreshCard(); loadCodes(); } });

  // pricing line from the live API
  fetch((API || '') + '/api/pricing').then(r => r.ok ? r.json() : null).then(p => {
    if (!p) return;
    $('n-price').textContent = `New card ${usd(p.card_issue_usd)} one-time. Loads cost the amount + ${p.topup_fee_percent}%. Your exact total shows before you pay.`;
  }).catch(() => {});

  setHeader();
  if (token) loadCards(); else show('v-signin');
})();
