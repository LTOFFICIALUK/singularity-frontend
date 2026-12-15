window.BANDS = Object.assign({ ca: '', x: '' }, window.BANDS || {});

(() => {
  // galaxy background: strands spiral around the hero card, dust falls inward, the mouse spins it up
  const c = document.getElementById('bg');
  if (c) {
    const x = c.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const anchor = document.querySelector('.hero .scene');
    let w, h, strands = [], dust = [], rot = 0, spin = 0, mouse = null, last = null, off = { x: 0, y: 0 };
    const rnd = (a, b) => a + Math.random() * (b - a);
    const size = () => {
      w = innerWidth; h = innerHeight;
      c.width = w * dpr; c.height = h * dpr;
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    strands = Array.from({ length: 110 }, () => ({ a0: rnd(0, 6.283), r0: rnd(.06, .2), r1: rnd(.5, 1), sw: rnd(1.2, 2.3), lw: rnd(.6, 1.9), al: rnd(.25, .75) }));
    dust = Array.from({ length: 260 }, () => ({ a: rnd(0, 6.283), r: rnd(.1, 1.3), v: rnd(.0015, .005), s: Math.random() < .15 ? 1.8 : 1.1, al: rnd(.2, .7) }));
    size(); addEventListener('resize', size);
    addEventListener('pointermove', e => {
      if (last) spin = Math.min(.05, spin + Math.hypot(e.clientX - last.x, e.clientY - last.y) * .00012);
      last = mouse = { x: e.clientX, y: e.clientY };
    }, { passive: true });
    document.addEventListener('pointerleave', () => { mouse = null; last = null; });
    const frame = () => {
      let cx = w / 2, cy = h / 2, R = Math.min(w, h) * .62, k = .35;
      if (anchor) {
        const r = anchor.getBoundingClientRect();
        cx = r.left + r.width / 2; cy = r.top + r.height / 2; R = Math.max(r.width * .78, 260); k = 1;
        if (r.bottom < -R || r.top > h + R) k = .25;
      }
      const tx = mouse ? (mouse.x - cx) * .04 : 0, ty = mouse ? (mouse.y - cy) * .04 : 0;
      off.x += (tx - off.x) * .06; off.y += (ty - off.y) * .06;
      cx += off.x; cy += off.y;
      if (!still) { rot += .0016 + spin; spin *= .95; }
      x.clearRect(0, 0, w, h);
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, R * .9);
      g.addColorStop(0, `rgba(124,245,180,${.34 * k})`); g.addColorStop(.35, `rgba(25,227,122,${.13 * k})`); g.addColorStop(1, 'rgba(25,227,122,0)');
      x.fillStyle = g; x.fillRect(cx - R, cy - R, R * 2, R * 2);
      x.lineCap = 'round';
      for (const s of strands) {
        x.beginPath();
        for (let i = 0; i <= 16; i++) {
          const t = i / 16, rr = (s.r0 + (s.r1 - s.r0) * t) * R, a = s.a0 + s.sw * t + rot;
          const px = cx + rr * Math.cos(a), py = cy + rr * Math.sin(a);
          i ? x.lineTo(px, py) : x.moveTo(px, py);
        }
        x.strokeStyle = `rgba(242,235,221,${s.al * .55 * k})`; x.lineWidth = s.lw; x.stroke();
      }
      for (const p of dust) {
        if (!still) { p.a += p.v * 1.6 / Math.max(p.r, .15) * .2 + spin * .4; p.r -= .0009 + spin * .01; if (p.r < .04) { p.r = rnd(1, 1.4); p.a = rnd(0, 6.283); } }
        const rr = p.r * R, px = cx + rr * Math.cos(p.a + rot), py = cy + rr * Math.sin(p.a + rot);
        x.fillStyle = `rgba(242,235,221,${p.al * Math.min(1, p.r * 2) * k})`; x.fillRect(px, py, p.s, p.s);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // nav goes solid on scroll
  const nav = document.querySelector('.nav');
  const onScroll = () => nav && nav.classList.toggle('solid', scrollY > 30);
  addEventListener('scroll', onScroll, { passive: true }); onScroll();

  // 3D card tilt
  const cards = [...document.querySelectorAll('.card.tilt')];
  addEventListener('pointermove', e => {
    const nx = e.clientX / innerWidth - .5, ny = e.clientY / innerHeight - .5;
    cards.forEach(cd => {
      const r = cd.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return;
      cd.classList.add('live');
      cd.style.setProperty('--rx', `${-ny * 26}deg`);
      cd.style.setProperty('--ry', `${nx * 34}deg`);
      const s = cd.querySelector('.sheen'); if (s) s.style.setProperty('--sx', `${50 + nx * 80}%`);
    });
  }, { passive: true });
  document.addEventListener('pointerleave', () => cards.forEach(cd => {
    cd.classList.remove('live'); cd.style.removeProperty('--rx'); cd.style.removeProperty('--ry');
  }));

  // reveal on scroll
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .12 });
  document.querySelectorAll('.reveal').forEach(el => io.observe(el));

  // faq
  document.querySelectorAll('.q button').forEach(b => b.addEventListener('click', () => {
    const q = b.parentElement, open = q.classList.contains('open');
    document.querySelectorAll('.q.open').forEach(o => o.classList.remove('open'));
    if (!open) q.classList.add('open');
    b.setAttribute('aria-expanded', String(!open));
  }));

  // footer: X + full CA
  const ca = document.getElementById('ca');
  if (ca) {
    const v = window.BANDS.ca;
    if (v) {
      ca.innerHTML = `<i class="ti ti-copy" aria-hidden="true"></i><span>${v}</span>`;
      ca.addEventListener('click', () => navigator.clipboard.writeText(v).then(() => {
        const s = ca.querySelector('span'); s.textContent = 'Copied'; setTimeout(() => s.textContent = v, 1200);
      }));
    } else {
      ca.classList.add('pending');
      ca.textContent = 'CA pending launch';
    }
  }
  document.querySelectorAll('.xcontact').forEach(a => { if (window.BANDS.x) { const h = window.BANDS.x.replace('@', ''); a.href = 'https://x.com/' + h; a.textContent = '@' + h; } });
  const xl = document.getElementById('xlink');
  if (xl) {
    if (window.BANDS.x) { xl.href = 'https://x.com/' + window.BANDS.x.replace('@', ''); xl.querySelector('span').textContent = '@' + window.BANDS.x.replace('@', ''); }
    else { xl.removeAttribute('href'); xl.querySelector('span').textContent = 'X account soon'; }
  }
})();
