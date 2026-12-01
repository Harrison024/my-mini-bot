// COINVERA Mini App — TapSwap-style tapping dashboard.
// The server owns both balances: taps are batched and sent to /api/tap, and the
// Active bonus is only ever displayed from the server payload.

const $ = (id) => document.getElementById(id);

const state = {
  session: null,
  coin: 0,
  taps: 0,
  bonus: null,
  pendingTaps: 0,
  flushing: false,
  view: 'home',
  maxPerRequest: 50,
};

const tg = () => (window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null);

function haptic(style = 'light') {
  try {
    tg()?.HapticFeedback?.impactOccurred(style);
  } catch {
    /* haptics are a nicety, never a requirement */
  }
}

function guestKey() {
  try {
    const existing = localStorage.getItem('coinvera_guest');
    if (existing && /^[A-Za-z0-9-]{8,64}$/.test(existing)) return existing;
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const key = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('coinvera_guest', key);
    return key;
  } catch {
    return '';
  }
}

function initData() {
  return (tg() && tg().initData) || '';
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'content-type': 'application/json' };
  const signed = initData();
  if (signed) headers['x-telegram-init-data'] = signed;
  const guest = guestKey();
  if (guest) headers['x-coinvera-guest'] = guest;
  const res = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/* ---------------- formatting ---------------- */

const fmtCoins = (value) => Math.round(Number(value || 0)).toLocaleString('en-US');
const fmtUsd = (value) => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function remaining(bonus) {
  if (!bonus || !bonus.expiresAt) return { expired: true, label: 'Expired' };
  const ms = Math.max(0, new Date(bonus.expiresAt).getTime() - Date.now());
  if (ms <= 0) return { expired: true, label: 'Expired' };
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return { expired: false, label: `${d}d ${h}h ${m}m ${s}s` };
}

let toastTimer = null;
function toast(message) {
  const el = $('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

/* ---------------- painting ---------------- */

function paintBalances() {
  const coinText = fmtCoins(state.coin);
  const tapText = `${fmtCoins(state.taps)} ${state.taps === 1 ? 'tap' : 'taps'}`;

  const hero = $('coin-balance');
  if (hero) hero.textContent = coinText;
  const heroTaps = $('tap-count');
  if (heroTaps) heroTaps.textContent = tapText;

  const balCoin = $('coin-balance-balance');
  if (balCoin) balCoin.textContent = coinText;
  const balTaps = $('tap-count-balance');
  if (balTaps) balTaps.textContent = tapText;

  const profileCoins = $('profile-coins');
  if (profileCoins) profileCoins.textContent = coinText;
}

function paintBonus() {
  const bonus = state.bonus;
  const amount = bonus ? bonus.amount : 0;
  const expired = !bonus || !bonus.active;
  const statusText = expired ? 'Expired' : 'Active';
  const expiry = bonus && bonus.expiresAt ? new Date(bonus.expiresAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

  for (const suffix of ['home', 'balance']) {
    const amountEl = $(`bonus-amount-${suffix}`);
    if (amountEl) amountEl.textContent = `$${fmtUsd(amount)}`;
    const statusEl = $(`bonus-status-${suffix}`);
    if (statusEl) statusEl.textContent = statusText;
    const expiryEl = $(`bonus-expiry-${suffix}`);
    if (expiryEl) expiryEl.textContent = expired ? 'This bonus has expired' : `Expires ${expiry}`;
    const labelEl = $(`bonus-label-${suffix}`);
    if (labelEl) {
      labelEl.textContent = expired ? 'EXPIRED' : 'ACTIVE';
      labelEl.classList.toggle('chip-active', !expired);
      labelEl.classList.toggle('chip-expired', expired);
    }
  }

  const profileBonus = $('profile-bonus');
  if (profileBonus) profileBonus.textContent = `$${fmtUsd(amount)}`;
  const profileStatus = $('profile-bonus-status');
  if (profileStatus) profileStatus.textContent = statusText;
}

function paintCountdown() {
  const { expired, label } = remaining(state.bonus);
  for (const id of ['bonus-countdown-home', 'bonus-countdown-balance']) {
    const el = $(id);
    if (!el) continue;
    el.textContent = expired ? 'Expired' : label;
    el.classList.toggle('is-expired', expired);
  }
  if (expired && state.bonus && state.bonus.active) {
    state.bonus = { ...state.bonus, active: false, status: 'Expired' };
    paintBonus();
  }
}

function paintConditions() {
  const list = $('bonus-conditions');
  if (!list) return;
  const giveaway = (state.session && state.session.config && state.session.config.giveaway) || {};
  const limit = Number(giveaway.limit || 10000).toLocaleString('en-US');
  const max = Number(giveaway.maxBonus || 1000).toLocaleString('en-US');
  const days = Number(giveaway.days || 7);
  const min = Number((state.session && state.session.config && state.session.config.minWithdrawal) || 100).toLocaleString('en-US');
  const items = [
    `The Active Bonus is a random giveaway reward for one of the first ${limit} registered members, up to $${max}.`,
    `It stays ACTIVE for ${days} days from registration, then expires and can no longer be claimed.`,
    'Coinvera Balance (coins from tapping) and Active Bonus are separate and are never added together.',
    `Only the Active Bonus is withdrawable, from $${min}, and only after you connect a wallet in the bot.`,
    'Every withdrawal is reviewed before it is sent to your connected wallet.',
  ];
  list.innerHTML = items.map((text) => `<li>${text}</li>`).join('');
}

function paintTasks() {
  const wrap = $('task-list');
  if (!wrap) return;
  const tasks = (state.session && state.session.tasks) || [];
  if (!tasks.length) {
    wrap.innerHTML = '<article class="card"><p class="tiny">No tasks available right now. Check back soon.</p></article>';
    return;
  }
  wrap.innerHTML = tasks
    .map((task) => {
      const done = Boolean(task.completed);
      return `
        <article class="task-item">
          <div>
            <strong>${task.title}</strong>
            <small>${task.completed ? 'Completed' : `+${task.reward_points} points`}</small>
          </div>
          <button class="btn${done ? '' : ' btn-primary'}" data-task="${task.code}" ${done ? 'disabled' : ''}>
            ${done ? 'Done' : 'Claim'}
          </button>
        </article>`;
    })
    .join('');
}

function paintReferral() {
  const session = state.session;
  if (!session) return;
  const code = (session.referrals && session.referrals.code) || '—';
  const link = (session.referrals && session.referrals.link) || '—';
  const codeEl = $('referral-code');
  if (codeEl) codeEl.textContent = code;
  const linkEl = $('referral-link');
  if (linkEl) linkEl.textContent = link;
  const countEl = $('referral-count');
  if (countEl) countEl.textContent = fmtCoins((session.referrals && session.referrals.count) || 0);
  const tasksEl = $('referral-tasks');
  if (tasksEl) tasksEl.textContent = fmtCoins((session.summary && session.summary.tasksCompleted) || 0);
}

function paintProfile() {
  const user = state.session && state.session.user;
  if (!user) return;
  const name = user.displayName || 'COINVERA user';
  const nameEl = $('profile-name');
  if (nameEl) nameEl.textContent = name;
  const initialEl = $('profile-initial');
  if (initialEl) initialEl.textContent = (name.trim()[0] || 'C').toUpperCase();
  const idEl = $('profile-id');
  if (idEl) idEl.textContent = `Telegram ID ${user.telegramId}`;
  const walletEl = $('profile-wallet');
  if (walletEl) {
    walletEl.textContent = user.walletAddress
      ? `${user.walletAddress.slice(0, 6)}…${user.walletAddress.slice(-4)} (${user.walletNetwork || 'wallet'})`
      : 'Not connected';
  }
  const joinedEl = $('profile-joined');
  if (joinedEl) {
    joinedEl.textContent = user.joinedAt ? new Date(user.joinedAt).toLocaleDateString('en-US', { dateStyle: 'medium' }) : '—';
  }
}

function paintBotLinks() {
  const config = (state.session && state.session.config) || {};
  const url = config.botUrl || (config.botUsername ? `https://t.me/${config.botUsername}` : null);
  for (const id of ['withdraw-link', 'connect-link']) {
    const el = $(id);
    if (!el) continue;
    if (url) {
      el.href = url;
      el.classList.remove('hidden');
    } else {
      el.removeAttribute('href');
      el.classList.add('hidden');
    }
  }
}

function paintAdmin() {
  const card = $('admin-card');
  const content = $('admin-content');
  if (!card || !content) return;
  const admin = state.session && state.session.admin;
  if (!admin) {
    card.classList.add('hidden');
    return;
  }
  card.classList.remove('hidden');
  const rows = [
    ['Total users', admin.totalUsers],
    ['Registrations today', admin.registrationsToday],
    ['Tasks completed', admin.tasksCompleted],
    ['Referrals', admin.totalReferrals],
    ['Pending withdrawals', admin.pendingWithdrawals],
  ];
  content.innerHTML = rows
    .map(([label, value]) => `<div class="kv"><div><dt>${label}</dt><dd>${fmtCoins(value)}</dd></div></div>`)
    .join('');
}

function paintAll() {
  paintBalances();
  paintBonus();
  paintCountdown();
  paintConditions();
  paintTasks();
  paintReferral();
  paintProfile();
  paintBotLinks();
  paintAdmin();
}

/* ---------------- tapping ---------------- */

function spawnFloat(event) {
  const layer = $('tap-layer');
  const stage = document.querySelector('.tap-stage');
  if (!layer || !stage) return;
  const rect = stage.getBoundingClientRect();
  const x = (event && event.clientX ? event.clientX - rect.left : rect.width / 2);
  const y = (event && event.clientY ? event.clientY - rect.top : rect.height / 2);

  const plus = document.createElement('span');
  plus.className = 'float-plus';
  plus.textContent = '+1';
  plus.style.left = `${x}px`;
  plus.style.top = `${y}px`;
  layer.appendChild(plus);
  setTimeout(() => plus.remove(), 900);

  for (let i = 0; i < 4; i += 1) {
    const spark = document.createElement('span');
    spark.className = 'spark';
    const angle = Math.random() * Math.PI * 2;
    const distance = 40 + Math.random() * 40;
    spark.style.left = `${x}px`;
    spark.style.top = `${y}px`;
    spark.style.setProperty('--dx', `${Math.cos(angle) * distance}px`);
    spark.style.setProperty('--dy', `${Math.sin(angle) * distance}px`);
    layer.appendChild(spark);
    setTimeout(() => spark.remove(), 700);
  }
}

function bumpCoin() {
  const coin = $('tap-coin');
  if (!coin) return;
  coin.classList.remove('bump');
  // Force a reflow so the animation restarts on every rapid tap.
  void coin.offsetWidth;
  coin.classList.add('bump');
}

function scheduleFlush() {
  if (state.flushTimer) return;
  state.flushTimer = setTimeout(() => {
    state.flushTimer = null;
    flushTaps();
  }, 320);
}

async function flushTaps() {
  if (state.flushing || state.pendingTaps <= 0) return;
  state.flushing = true;
  const count = Math.min(state.pendingTaps, state.maxPerRequest);
  state.pendingTaps -= count;
  try {
    const { status, data } = await api('/api/tap', { method: 'POST', body: { count } });
    if (status === 200 && data.ok) {
      state.coin = data.coinBalance;
      state.taps = data.taps;
      if (data.bonus) state.bonus = data.bonus;
      paintBalances();
      paintBonus();
      paintCountdown();
    } else {
      state.pendingTaps += count;
      if (status === 401) toast('Open COINVERA from the bot to save your taps.');
      else if (status === 429) toast('Slow down a little — taps are catching up.');
    }
  } catch {
    state.pendingTaps += count;
  } finally {
    state.flushing = false;
    if (state.pendingTaps > 0) scheduleFlush();
  }
}

function onTap(event) {
  event.preventDefault();
  state.coin += 1;
  state.taps += 1;
  state.pendingTaps += 1;
  spawnFloat(event);
  bumpCoin();
  haptic('light');
  paintBalances();
  scheduleFlush();
}

/* ---------------- views ---------------- */

function showView(name) {
  state.view = name;
  for (const section of document.querySelectorAll('.view')) {
    section.classList.toggle('hidden', section.id !== `view-${name}`);
  }
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('is-active', tab.dataset.view === name);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ---------------- events ---------------- */

function wireEvents() {
  const coin = $('tap-coin');
  if (coin) {
    coin.addEventListener('pointerdown', onTap);
    coin.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') onTap(event);
    });
  }

  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => {
      haptic('soft');
      showView(tab.dataset.view);
    });
  }

  document.addEventListener('click', async (event) => {
    const claim = event.target.closest('[data-task]');
    if (claim) {
      const code = claim.dataset.task;
      claim.disabled = true;
      const { status, data } = await api('/api/tasks/claim', { method: 'POST', body: { code } });
      if (status === 200 && data.ok) {
        state.session = data;
        state.coin = data.user.coinBalance;
        state.taps = data.user.taps;
        state.bonus = data.user.bonus;
        paintAll();
        toast(`Task complete — +${data.awarded} points`);
        haptic('medium');
      } else {
        claim.disabled = false;
        toast('That task could not be claimed.');
      }
      return;
    }

    if (event.target.closest('#copy-code')) {
      const code = ($('referral-code') || {}).textContent || '';
      try {
        await navigator.clipboard.writeText(code);
        toast('Referral code copied');
      } catch {
        toast(code);
      }
      return;
    }

    if (event.target.closest('#share-link')) {
      const link = ($('referral-link') || {}).textContent || '';
      const text = `Join me on COINVERA — tap the coin and claim your giveaway bonus: ${link}`;
      if (tg()?.openTelegramLink) {
        tg().openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent('Join me on COINVERA')}`);
      } else if (navigator.share) {
        navigator.share({ title: 'COINVERA', text }).catch(() => {});
      } else {
        toast(link);
      }
    }
  });
}

/* ---------------- boot ---------------- */

async function boot() {
  const webapp = tg();
  try {
    webapp?.ready();
    webapp?.expand();
    webapp?.setHeaderColor?.('#080b16');
    webapp?.setBackgroundColor?.('#080b16');
    webapp?.disableVerticalSwipes?.();
  } catch {
    /* older Telegram clients lack some of these methods */
  }

  wireEvents();

  const { status, data } = await api('/api/session');
  if (status !== 200 || !data.ok) {
    $('boot')?.classList.add('hide');
    toast(data.message || 'Open COINVERA from the bot to load your account.');
    return;
  }

  state.session = data;
  state.coin = data.user.coinBalance || 0;
  state.taps = data.user.taps || 0;
  state.bonus = data.user.bonus || null;

  if (data.guest || !initData()) {
    const banner = $('guest-banner');
    if (banner) banner.classList.remove('hidden');
  }

  paintAll();
  setInterval(paintCountdown, 1000);
  $('boot')?.classList.add('hide');
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.pendingTaps > 0) flushTaps();
});

boot().catch(() => {
  $('boot')?.classList.add('hide');
  toast('Could not load COINVERA. Close and reopen the app.');
});
