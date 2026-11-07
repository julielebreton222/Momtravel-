'use strict';

/* ---------- Storage (progress, drafts, preferences) ---------- */

const STORE_KEY = 'cartas.v1';
const store = (() => {
  let data = { seen: {}, done: {}, cards: {}, drafts: {}, scale: 1, lang: 'fr' };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) data = Object.assign(data, JSON.parse(raw));
  } catch (_) { /* private mode or blocked storage: keep in memory only */ }
  return {
    data,
    save() {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch (_) { /* ignore */ }
    },
  };
})();

/* ---------- Helpers ---------- */

const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const popover = $('#popover');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const formatDate = (iso) => I18N.formatDate(iso);

// Turns a paragraph of plain text (with blank lines) into <p> elements.
const paragraphs = (text) => String(text ?? '').split(/\n\s*\n/).map((p) => `<p>${esc(p.trim())}</p>`).join('');

async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

/* ---------- Speech (Spanish text-to-speech, built into the device) ---------- */

const speech = {
  voice: null,
  slow: false,
  supported: 'speechSynthesis' in window,
  pickVoice() {
    if (!this.supported) return;
    const voices = speechSynthesis.getVoices();
    this.voice = voices.find((v) => /^es[-_]ES/i.test(v.lang))
      || voices.find((v) => /^es/i.test(v.lang))
      || null;
  },
  say(text, { onstart, onend } = {}) {
    if (!this.supported) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = this.voice ? this.voice.lang : 'es-ES';
    if (this.voice) u.voice = this.voice;
    u.rate = this.slow ? 0.7 : 0.95;
    if (onstart) u.onstart = onstart;
    if (onend) { u.onend = onend; u.onerror = onend; }
    speechSynthesis.speak(u);
  },
  stop() { if (this.supported) speechSynthesis.cancel(); },
};
if (speech.supported) {
  speech.pickVoice();
  speechSynthesis.addEventListener?.('voiceschanged', () => speech.pickVoice());
}

/* ---------- Popover (vocabulary definitions) ---------- */

function showPopover(target, html) {
  popover.innerHTML = html;
  popover.hidden = false;
  const r = target.getBoundingClientRect();
  const pw = popover.offsetWidth;
  const ph = popover.offsetHeight;
  let left = Math.min(Math.max(16, r.left + r.width / 2 - pw / 2), window.innerWidth - pw - 16);
  let top = r.bottom + 8;
  if (top + ph > window.innerHeight - 8) top = r.top - ph - 8;
  popover.style.left = `${left}px`;
  popover.style.top = `${top}px`;
}
function hidePopover() { popover.hidden = true; }
document.addEventListener('click', (e) => {
  if (!popover.hidden && !popover.contains(e.target) && !e.target.closest('.v')) hidePopover();
});
window.addEventListener('scroll', hidePopover, { passive: true });

/* ---------- Data ---------- */

let config = { learnerName: 'Maman', authorName: '' };
let index = [];
const lessonCache = new Map();

async function loadLesson(id) {
  if (!lessonCache.has(id)) lessonCache.set(id, await getJSON(`lessons/${encodeURIComponent(id)}.json`));
  return lessonCache.get(id);
}

/* ---------- Views ---------- */

function setActiveNav(name) {
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
}

const SPEAK = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

function stars(done) {
  if (!done) return 0;
  const r = done.score / done.total;
  return r >= 0.9 ? 3 : r >= 0.6 ? 2 : 1;
}

function renderHome() {
  setActiveNav('home');
  document.title = 'Cartas de viaje';
  // Oldest first: the journey starts at the top and every new story extends it downward.
  const lessons = index.slice()
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.id.localeCompare(b.id));
  const doneCount = lessons.filter((l) => store.data.done[l.id]).length;
  const currentIdx = lessons.findIndex((l) => !store.data.done[l.id]);
  const scene = PaperScene.build(lessons);
  const pos = (p) => `left:${(p.x / scene.W) * 100}%;top:${(p.y / scene.H) * 100}%`;
  // In English the app is for friends, so the greeting is not addressed to Maman.
  const name = config.learnerName && I18N.lang === 'fr' ? `, ${esc(config.learnerName)}` : '';
  const from = config.authorName ? t('home.from', { name: esc(config.authorName) }) : '';

  const stamps = lessons.map((l) => `<span class="${store.data.done[l.id] ? 'on' : ''}"></span>`).join('');
  const stops = lessons.map((l, i) => {
    const done = store.data.done[l.id];
    const isCurrent = i === currentIdx;
    const n = stars(done);
    const cls = ['stop', 'lesson', done ? 'done' : '', isCurrent ? 'current' : ''].join(' ');
    const city = String(tx(l, 'place')).split(',')[0];
    return `<button type="button" class="${cls}" style="${pos(scene.stops[i])}" data-id="${esc(l.id)}" aria-label="${esc(t('home.storyN', { n: i + 1, title: l.title }))}">
      ${isCurrent ? `<span class="bubble">${store.data.seen[l.id] ? '¡Sigue!' : '¡Nuevo!'}</span>` : ''}
      ${n ? `<span class="stars" aria-label="${t('home.stars', { n })}">${'★'.repeat(n)}<i>${'★'.repeat(3 - n)}</i></span>` : ''}
      <span class="medal">${done ? '✓' : i + 1}</span>
      <span class="tag"><small>${esc(city)}</small><span>${esc(l.title)}</span></span>
    </button>`;
  }).join('');

  app.innerHTML = `<div class="map">
    <div class="scene" style="aspect-ratio:${scene.W} / ${scene.H}">
      <img class="scene-art" src="${PaperScene.imageUrl(scene)}" alt="" decoding="async">
      <svg class="scene-live" viewBox="0 0 ${scene.W} ${scene.H}" aria-hidden="true">${scene.live}</svg>
      <div class="hello">
        <h1>¡Hola${name}!</h1>
        <p>${capitalize(t('home.tagline', { from }))}</p>
        ${lessons.length ? `<div class="stamps" role="img" aria-label="${t('home.progress', { done: doneCount, total: lessons.length })}">${stamps}</div>` : ''}
      </div>
      <div class="stop start" style="${pos(scene.start)}"><span class="tag"><small>${t('home.start')}</small><span>${esc(tx(lessons[0], 'place').split(',').pop().trim() || t('home.trip'))}</span></span></div>
      ${stops}
      <div class="stop next" style="${pos(scene.next)}"><span class="medal">${lessons.length + 1}</span>
        <span class="tag"><small>${t('home.next')}</small><span>${t('home.soon')}</span></span></div>
    </div>
  </div>`;

  app.querySelector('.scene').addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (b) openLessonSheet(lessons.find((l) => l.id === b.dataset.id));
  });
  const cur = app.querySelector('.stop.current');
  if (cur && currentIdx > 0) cur.scrollIntoView({ block: 'center' });
}

/* ---------- Bottom sheets (lesson preview on the map, help menu) ---------- */

const sheet = $('#sheet');
function openSheet(html) {
  sheet.innerHTML = html;
  sheet.hidden = false;
  requestAnimationFrame(() => sheet.classList.add('open'));
  sheet.querySelector('[data-close]')?.addEventListener('click', closeSheet);
  sheet.querySelector('button')?.focus();
}
function closeSheet() {
  sheet.classList.remove('open');
  setTimeout(() => { if (!sheet.classList.contains('open')) sheet.hidden = true; }, 350);
}
document.addEventListener('click', (e) => {
  if (sheet.classList.contains('open') && !sheet.contains(e.target) && !e.target.closest('[data-id], #help-btn')) closeSheet();
});
// Torn top edge, like a page pulled from a notebook.
(() => {
  let edge = 'polygon(0 14px';
  for (let x = 0; x <= 100; x += 2.5) edge += `, ${x}% ${(6 + ((x * 37) % 9)).toFixed(1)}px`;
  sheet.style.clipPath = `${edge}, 100% 100%, 0 100%)`;
})();

function openLessonSheet(l) {
  if (!l) return;
  const done = store.data.done[l.id];
  openSheet(`<small>${esc(tx(l, 'place'))}${l.date ? ` · ${esc(formatDate(l.date))}` : ''}</small>
    <h2>${esc(l.title)}</h2>
    <p class="fr">${esc(tx(l, 'titleFr'))}</p>
    ${tx(l, 'summaryFr') ? `<p class="sum">${esc(tx(l, 'summaryFr'))}</p>` : ''}
    ${done ? `<p class="hint">${t('sheet.done', { score: done.score, total: done.total })}</p>` : ''}
    <div class="row">
      <a class="btn primary" href="#/lecon/${encodeURIComponent(l.id)}">${done ? t('sheet.reread') : t('sheet.start')}</a>
      <button type="button" class="btn ghost" data-close>${t('common.close')}</button>
    </div>`);
  sheet.querySelector('a').addEventListener('click', closeSheet);
}

function openHelp() {
  const from = config.authorName || '';
  openSheet(`<small>${t('help.eyebrow')}</small>
    <h2>${t('help.title')}</h2>
    <div class="menu">
      <button type="button" class="btn" id="help-voice">${t('help.voice', { from: from ? (I18N.lang === 'fr' ? ` de ${esc(from)}` : ` from ${esc(from)}`) : '' })}</button>
      <button type="button" class="btn" id="help-tour">${t('help.tour')}</button>
      <button type="button" class="btn ghost" data-close>${t('common.close')}</button>
    </div>`);
  $('#help-voice').addEventListener('click', () => { closeSheet(); Welcome.intro({ thenTour: false }); });
  $('#help-tour').addEventListener('click', () => { closeSheet(); Welcome.tour(); });
}
$('#help-btn').addEventListener('click', openHelp);

/* ---------- Write to Julie (free letter, any time) ---------- */

function renderWrite() {
  setActiveNav('write');
  const to = config.authorName || '';
  const title = to ? t('write.title', { name: to }) : t('write.titleNoName');
  document.title = `${title} · Cartas de viaje`;
  const letters = store.data.letters || [];
  app.innerHTML = `<div class="page">
    <h1>${esc(title)}</h1>
    <p class="lede">${t('write.lede')}</p>
    <div class="letter">
      <label for="letter" class="sr-only">${t('write.label')}</label>
      <textarea id="letter" placeholder="${to ? `Querida ${esc(to)},` : 'Escribe aquí…'}" spellcheck="true">${esc(store.data.letterDraft || '')}</textarea>
    </div>
    <div class="toolbar">
      <button type="button" class="btn primary" id="send">${to ? t('reply.sendTo', { name: esc(to) }) : t('reply.send')}</button>
      <button type="button" class="btn" id="copy">${t('write.copy')}</button>
    </div>
    <p class="hint" id="sent-msg" role="status"></p>
    ${letters.length ? `<h2>${t('write.sentList')}</h2><ul class="letters">${letters.slice().reverse().map((x) => `<li><small>${esc(new Date(x.at).toLocaleDateString(I18N.lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long' }))}</small><p>${esc(x.text)}</p></li>`).join('')}</ul>` : ''}
  </div>`;
  const ta = $('#letter');
  const msg = $('#sent-msg');
  ta.addEventListener('input', () => { store.data.letterDraft = ta.value; store.save(); });
  const sent = () => {
    store.data.letters = [...(store.data.letters || []), { at: Date.now(), text: ta.value.trim() }].slice(-30);
    store.data.letterDraft = '';
    store.save();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(ta.value.trim()); msg.textContent = t('write.copied'); return true; } catch (_) { ta.select(); msg.textContent = t('common.selectCopy'); return false; }
  };
  $('#copy').addEventListener('click', copy);
  $('#send').addEventListener('click', async () => {
    if (!ta.value.trim()) { msg.textContent = t('common.writeFirst'); ta.focus(); return; }
    if (navigator.share) {
      try { await navigator.share({ text: ta.value.trim() }); sent(); renderWrite(); $('#sent-msg').textContent = t('write.thanks'); } catch (_) { /* cancelled */ }
    } else if (await copy()) {
      sent();
    }
  });
}

const STEPS = ['story', 'vocab', 'grammar', 'exercises', 'reply'].map((id) => ({ id }));

let current = null; // { lesson, step, answers }

async function renderLesson(id, step) {
  setActiveNav('');
  speech.stop();
  let lesson;
  try {
    lesson = await loadLesson(id);
  } catch (err) {
    app.innerHTML = `<a class="back" href="#/">${t('common.back')}</a><p class="empty">${t('lesson.notFound')}</p>`;
    return;
  }
  if (!current || current.lesson.id !== lesson.id) current = { lesson, step: 'story', answers: {} };
  if (step && STEPS.some((s) => s.id === step)) current.step = step;
  if (!store.data.seen[lesson.id]) { store.data.seen[lesson.id] = Date.now(); store.save(); }
  document.title = `${lesson.title} · Cartas de viaje`;

  const author = config.authorName ? `<span class="from">— ${esc(config.authorName)}</span>` : '';
  app.innerHTML = `
    <a class="back" href="#/">${t('common.back')}</a>
    <div class="lesson-hero">
      ${lesson.cover ? `<img src="${esc(lesson.cover)}" alt="">` : ''}
      <h1>${esc(lesson.title)}</h1>
      <p class="subtitle">${esc(tx(lesson, 'titleFr'))}${lesson.place ? ` · ${esc(tx(lesson, 'place'))}` : ''}${lesson.date ? ` · ${esc(formatDate(lesson.date))}` : ''}</p>
      ${lesson.note ? `<div class="note">${esc(tx(lesson, 'note'))}${author}</div>` : ''}
    </div>
    <div class="steps" role="tablist">
      ${STEPS.map((s) => `<button type="button" role="tab" data-step="${s.id}" aria-selected="${s.id === current.step}">${t(`step.${s.id}`)}</button>`).join('')}
    </div>
    <section id="step"></section>`;

  app.querySelector('.steps').addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (b) location.hash = `#/lecon/${encodeURIComponent(lesson.id)}/${b.dataset.step}`;
  });
  renderStep();
}

function goToStep(step) {
  location.hash = `#/lecon/${encodeURIComponent(current.lesson.id)}/${step}`;
}

function nextStepButton(step, label) {
  return `<div class="next-step"><button type="button" class="btn primary" data-goto="${step}">${label} →</button></div>`;
}

function renderStep() {
  speech.stop();
  hidePopover();
  // Fresh element each time so listeners from the previous step don't pile up.
  const old = $('#step');
  const host = old.cloneNode(false);
  old.replaceWith(host);
  app.querySelectorAll('.steps [data-step]').forEach((b) => b.setAttribute('aria-selected', b.dataset.step === current.step));
  const { lesson } = current;
  const views = { story: viewStory, vocab: viewVocab, grammar: viewGrammar, exercises: viewExercises, reply: viewReply };
  views[current.step](host, lesson);
  host.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => {
    goToStep(b.dataset.goto);
    window.scrollTo({ top: app.querySelector('.steps').offsetTop - 60, behavior: 'smooth' });
  }));
}

/* --- Story --- */

function vocabMatcher(lesson) {
  const entries = [];
  for (const v of lesson.vocabulary || []) {
    const forms = v.match ? [].concat(v.match) : [v.es.replace(/^(el|la|los|las|un|una)\s+/i, '')];
    for (const f of forms) entries.push({ form: f, v });
  }
  entries.sort((a, b) => b.form.length - a.form.length);
  if (!entries.length) return null;
  // No lookbehind here: older iPhones (before iOS 16.4) can't run it.
  const re = new RegExp(`(^|[^\\p{L}])(${entries.map((e) => escRe(e.form)).join('|')})(?![\\p{L}])`, 'giu');
  const lookup = (text) => entries.find((e) => e.form.toLowerCase() === text.toLowerCase())?.v;
  return { re, lookup };
}

function highlight(text, matcher, vocab) {
  if (!matcher) return esc(text);
  let out = '';
  let last = 0;
  for (const m of text.matchAll(matcher.re)) {
    const start = m.index + m[1].length;
    const v = matcher.lookup(m[2]);
    out += esc(text.slice(last, start));
    out += `<span class="v" data-v="${vocab.indexOf(v)}" role="button" tabindex="0">${esc(m[2])}</span>`;
    last = start + m[2].length;
  }
  return out + esc(text.slice(last));
}

// Small "Photo: author · licence" line under pictures that are not Julie's own.
function creditLine(o) {
  if (!o.credit) return '';
  const lic = o.license === 'PD' ? t('credit.pd') : o.license || '';
  const text = `${t('credit.photo')} ${o.credit}${lic ? ` · ${lic}` : ''}`;
  return `<small class="credit">${o.source
    ? `<a href="${esc(o.source)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text)}</small>`;
}

function viewStory(host, lesson) {
  const matcher = vocabMatcher(lesson);
  const vocab = lesson.vocabulary || [];
  const sentences = [];
  const body = lesson.story.map((block, bi) => {
    if (block.image) {
      const cap = tx(block, 'caption');
      return `<figure${block.small ? ' class="small"' : ''}><img src="${esc(block.image)}" alt="${esc(cap)}" loading="lazy">
        ${cap || block.credit ? `<figcaption>${esc(cap)}${creditLine(block)}</figcaption>` : ''}</figure>`;
    }
    const spans = block.sentences.map((s) => {
      const i = sentences.push(s) - 1;
      return `<span class="s" data-s="${i}">${highlight(s.es, matcher, vocab)}</span>`;
    }).join(' ');
    return `<div class="para-wrap"><p class="para">${spans}</p><div class="tr" data-tr="${bi}"></div></div>`;
  }).join('');

  host.innerHTML = `
    <div class="toolbar">
      ${speech.supported ? `<button type="button" class="btn primary" id="play">${SPEAK} ${t('story.play')}</button>
      <button type="button" class="btn" id="slow" aria-pressed="${speech.slow}">${speedLabel()}</button>` : ''}
      <button type="button" class="btn" id="all-tr">${t('story.all')}</button>
    </div>
    <p class="hint">${t('story.hint')}</p>
    <div class="story">${body}</div>
    ${nextStepButton('vocab', t('next.vocab'))}`;

  const trLine = (i) => `<div class="tr-line">${speech.supported ? `<button type="button" class="speak" data-say="${i}" aria-label="${t('common.listen')}">${SPEAK}</button>` : ''}<span>${esc(tx(sentences[i], 'fr'))}</span></div>`;

  const story = host.querySelector('.story');
  story.addEventListener('click', (e) => {
    const v = e.target.closest('.v');
    if (v) {
      e.stopPropagation();
      const item = vocab[Number(v.dataset.v)];
      showPopover(v, `<strong>${esc(item.es)}</strong> — ${esc(tx(item, 'fr'))}${tx(item, 'note') ? `<div class="ex">${esc(tx(item, 'note'))}</div>` : ''}`);
      return;
    }
    const say = e.target.closest('[data-say]');
    if (say) { speech.stop(); speech.say(sentences[Number(say.dataset.say)].es); return; }
    const s = e.target.closest('.s');
    if (!s) return;
    const wrap = s.closest('.para-wrap');
    const tr = wrap.querySelector('.tr');
    const wasActive = s.classList.contains('active');
    story.querySelectorAll('.s.active').forEach((x) => x.classList.remove('active'));
    story.querySelectorAll('.tr').forEach((x) => { x.innerHTML = ''; });
    if (!wasActive) {
      s.classList.add('active');
      tr.innerHTML = trLine(Number(s.dataset.s));
    }
  });
  story.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.v')) { e.preventDefault(); e.target.click(); }
  });

  let showingAll = false;
  host.querySelector('#all-tr').addEventListener('click', (e) => {
    showingAll = !showingAll;
    e.currentTarget.textContent = showingAll ? t('story.hide') : t('story.all');
    story.querySelectorAll('.s.active').forEach((x) => x.classList.remove('active'));
    story.querySelectorAll('.para-wrap').forEach((wrap) => {
      const tr = wrap.querySelector('.tr');
      tr.innerHTML = showingAll
        ? [...wrap.querySelectorAll('.s')].map((s) => trLine(Number(s.dataset.s))).join('')
        : '';
    });
  });

  if (!speech.supported) return;
  const play = host.querySelector('#play');
  let playing = false;
  const stopPlaying = () => {
    playing = false;
    speech.stop();
    play.innerHTML = `${SPEAK} ${t('story.play')}`;
    story.querySelectorAll('.speaking').forEach((x) => x.classList.remove('speaking'));
  };
  const playFrom = (i) => {
    if (!playing || i >= sentences.length) { stopPlaying(); return; }
    const el = story.querySelector(`[data-s="${i}"]`);
    speech.say(sentences[i].es, {
      onstart: () => {
        story.querySelectorAll('.speaking').forEach((x) => x.classList.remove('speaking'));
        el.classList.add('speaking');
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      },
      onend: () => playFrom(i + 1),
    });
  };
  play.addEventListener('click', () => {
    if (playing) { stopPlaying(); return; }
    speech.stop();
    playing = true;
    play.textContent = t('story.stop');
    playFrom(0);
  });
  host.querySelector('#slow').addEventListener('click', (e) => {
    speech.slow = !speech.slow;
    e.currentTarget.setAttribute('aria-pressed', speech.slow);
    e.currentTarget.textContent = speedLabel();
  });
}

/* --- Vocabulary --- */

function viewVocab(host, lesson) {
  const items = (lesson.vocabulary || []).map((v, i) => `<li>
      <div class="row">
        <span>${speech.supported ? `<button type="button" class="speak" data-i="${i}" aria-label="${t('common.listen')}">${SPEAK}</button>` : ''}<span class="es">${esc(v.es)}</span></span>
        <span class="fr">${esc(tx(v, 'fr'))}</span>
      </div>
      ${tx(v, 'note') ? `<div class="ex">${esc(tx(v, 'note'))}</div>` : ''}
    </li>`).join('');
  host.innerHTML = `<h2>${t('vocab.title')}</h2>
    <p class="hint">${t('vocab.hint')}</p>
    <ul class="vocab-list">${items}</ul>
    ${nextStepButton('grammar', t('next.grammar'))}`;
  host.querySelector('.vocab-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (b) { speech.stop(); speech.say(lesson.vocabulary[Number(b.dataset.i)].es); }
  });
}

/* --- Grammar --- */

function viewGrammar(host, lesson) {
  const g = lesson.grammar;
  if (!g) { host.innerHTML = `<p class="empty">${t('grammar.none')}</p>${nextStepButton('exercises', t('next.exercises'))}`; return; }
  const examples = (g.examples || []).map((ex) => `<li><div class="es">${esc(ex.es)}</div><div class="fr">${esc(tx(ex, 'fr'))}</div></li>`).join('');
  host.innerHTML = `<div class="grammar">
      <h2>${esc(tx(g, 'title'))}</h2>
      <div class="expl">${paragraphs(tx(g, 'explanation'))}</div>
      ${examples ? `<h3>${t('grammar.inStory')}</h3><ul class="examples">${examples}</ul>` : ''}
    </div>
    ${nextStepButton('exercises', t('next.exercises'))}`;
}

/* --- Exercises --- */


function viewExercises(host, lesson) {
  const exercises = lesson.exercises || [];
  const answers = current.answers;

  const render = () => {
    host.innerHTML = `<h2>${t('ex.title')}</h2>
      ${exercises.map((ex, i) => renderExercise(ex, i, answers[i])).join('')}
      <div id="score"></div>`;
    updateScore();
  };

  const updateScore = () => {
    const final = Object.values(answers).filter((a) => !a.pending);
    const box = host.querySelector('#score');
    if (final.length < exercises.length) { box.innerHTML = ''; return; }
    const score = final.filter((a) => a.correct).length;
    const prev = store.data.done[lesson.id];
    if (!prev || prev.score <= score) {
      store.data.done[lesson.id] = { score, total: exercises.length, at: Date.now() };
      store.save();
    }
    const msg = score === exercises.length ? '¡Perfecto!' : score >= exercises.length * 0.7 ? '¡Muy bien!' : '¡Bien! Sigue así';
    box.innerHTML = `<div class="score"><strong>${score} / ${exercises.length}</strong>${msg}
      <div style="margin-top:12px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
        <button type="button" class="btn" id="retry">${t('ex.retry')}</button>
        <button type="button" class="btn primary" data-goto="reply">${t('ex.toReply')}</button>
      </div></div>`;
    box.querySelector('#retry').addEventListener('click', () => {
      for (const k of Object.keys(answers)) delete answers[k];
      render();
    });
    box.querySelector('[data-goto]').addEventListener('click', () => goToStep('reply'));
  };

  host.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ex]');
    if (!b || b.disabled) return;
    const i = Number(b.dataset.ex);
    const ex = exercises[i];
    if (answers[i] && !answers[i].pending) return;
    if (ex.type === 'translate') {
      // First tap reveals the answer (pending); then she grades herself.
      answers[i] = b.dataset.act === 'reveal' ? { pending: true } : { correct: b.dataset.act === 'yes' };
    } else {
      const choice = b.dataset.val;
      const correct = ex.type === 'truefalse' ? String(ex.answer) === choice
        : ex.type === 'choice' || ex.type === 'picture' ? Number(choice) === ex.answer
          : choice === ex.answer;
      answers[i] = { choice, correct };
    }
    b.closest('.exercise').outerHTML = renderExercise(ex, i, answers[i]);
    updateScore();
  });

  render();
}

function feedback(ex, a) {
  if (!a || a.pending) return '';
  return `<div class="feedback ${a.correct ? 'ok' : 'ko'}">${a.correct ? t('ex.correct') : t('ex.wrong')}
    ${tx(ex, 'explanation') ? `<span class="why">${esc(tx(ex, 'explanation'))}</span>` : ''}</div>`;
}

function renderExercise(ex, i, a) {
  const head = `<div class="kind">${t(`ex.${ex.type}`)}</div>`;
  const locked = a && !a.pending ? 'disabled' : '';
  let body = '';
  if (ex.type === 'choice' || ex.type === 'picture') {
    const pic = ex.type === 'picture'
      ? `<figure class="pic"><img src="${esc(ex.image)}" alt="" loading="lazy">${creditLine(ex) ? `<figcaption>${creditLine(ex)}</figcaption>` : ''}</figure>` : '';
    body = `${pic}<p class="q"><span class="num">${i + 1}.</span>${esc(ex.question || '¿Qué nube es?')}</p>
      <div class="options">${ex.options.map((o, oi) => {
        const cls = a ? (oi === ex.answer ? 'correct' : String(oi) === a.choice ? 'wrong' : '') : '';
        return `<button type="button" class="option ${cls}" data-ex="${i}" data-val="${oi}" ${locked}>${esc(o)}</button>`;
      }).join('')}</div>`;
  } else if (ex.type === 'truefalse') {
    body = `<p class="q"><span class="num">${i + 1}.</span>${esc(ex.statement)}</p>
      <div class="options inline">${[['true', 'Verdadero'], ['false', 'Falso']].map(([val, label]) => {
        const cls = a ? (val === String(ex.answer) ? 'correct' : val === a.choice ? 'wrong' : '') : '';
        return `<button type="button" class="option ${cls}" data-ex="${i}" data-val="${val}" ${locked}>${label}</button>`;
      }).join('')}</div>`;
  } else if (ex.type === 'fill') {
    const [before, after] = ex.sentence.split('___');
    const filled = a ? `<span class="blank">${esc(ex.answer)}</span>` : '<span class="blank">&nbsp;</span>';
    body = `<p class="q"><span class="num">${i + 1}.</span>${esc(before)}${filled}${esc(after ?? '')}</p>
      ${tx(ex, 'hint') ? `<p class="hint">${esc(tx(ex, 'hint'))}</p>` : ''}
      <div class="options inline">${ex.options.map((o) => {
        const cls = a ? (o === ex.answer ? 'correct' : o === a.choice ? 'wrong' : '') : '';
        return `<button type="button" class="option ${cls}" data-ex="${i}" data-val="${esc(o)}" ${locked}>${esc(o)}</button>`;
      }).join('')}</div>`;
  } else if (ex.type === 'translate') {
    body = `<p class="q"><span class="num">${i + 1}.</span>« ${esc(tx(ex, 'fr'))} »</p>
      <p class="hint">${t('ex.sayIt')}</p>
      ${a ? `<div class="reveal">${esc(ex.es)}</div>` : ''}
      <div class="options inline" style="margin-top:10px">
        ${!a ? `<button type="button" class="option" data-ex="${i}" data-act="reveal">${t('ex.reveal')}</button>`
          : a.pending ? `<button type="button" class="option" data-ex="${i}" data-act="yes">${t('ex.gotIt')}</button>
                 <button type="button" class="option" data-ex="${i}" data-act="no">${t('ex.notQuite')}</button>` : ''}
      </div>`;
  }
  return `<div class="exercise">${head}${body}${feedback(ex, a)}</div>`;
}

/* --- Reply --- */

function viewReply(host, lesson) {
  const r = lesson.reply || {};
  const draft = store.data.drafts[lesson.id] || '';
  const to = config.authorName || '';
  host.innerHTML = `<h2>${t('reply.title')}</h2>
    <div class="grammar">
      <p style="font-family:var(--serif);font-size:1.15rem;margin:0 0 6px">${esc(r.prompt || '¿Qué te ha parecido esta historia?')}</p>
      ${tx(r, 'promptFr') ? `<p class="hint" style="margin:0">${esc(tx(r, 'promptFr'))}</p>` : ''}
    </div>
    <p class="hint" style="margin-top:14px">${t('reply.hint', { to: to ? t('reply.to', { name: esc(to) }) : '' })}</p>
    <textarea id="draft" placeholder="Escribe aquí…" lang="es" spellcheck="true">${esc(draft)}</textarea>
    <div class="toolbar" style="margin-top:10px">
      <button type="button" class="btn primary" id="send">${to ? t('reply.sendTo', { name: esc(to) }) : t('reply.send')}</button>
      <button type="button" class="btn" id="copy">${t('common.copy')}</button>
    </div>
    <p class="hint" id="sent-msg" role="status"></p>`;
  const ta = host.querySelector('#draft');
  const msg = host.querySelector('#sent-msg');
  ta.addEventListener('input', () => { store.data.drafts[lesson.id] = ta.value; store.save(); });
  const text = () => `${lesson.title}\n\n${ta.value.trim()}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); msg.textContent = t('common.copied'); } catch (_) { ta.select(); msg.textContent = t('common.selectCopy'); }
  };
  host.querySelector('#copy').addEventListener('click', copy);
  host.querySelector('#send').addEventListener('click', async () => {
    if (!ta.value.trim()) { msg.textContent = t('common.writeFirst'); ta.focus(); return; }
    if (navigator.share) {
      try { await navigator.share({ text: text() }); msg.textContent = t('reply.sent'); } catch (_) { /* cancelled */ }
    } else {
      await copy();
    }
  });
}

/* --- Word review (flashcards across all lessons) --- */

async function renderWords() {
  setActiveNav('words');
  speech.stop();
  document.title = `${t('words.title')} · Cartas de viaje`;
  app.innerHTML = `<p class="loading">${t('common.loading')}</p>`;
  const opened = index.filter((l) => store.data.seen[l.id]);
  const lessons = await Promise.all(opened.map((l) => loadLesson(l.id).catch(() => null)));
  const cards = [];
  for (const lesson of lessons.filter(Boolean)) {
    for (const v of lesson.vocabulary || []) cards.push({ key: `${lesson.id}::${v.es}`, v, lesson });
  }
  if (!cards.length) {
    app.innerHTML = `<h1>${t('words.title')}</h1><p class="empty">${t('words.empty')}</p>`;
    return;
  }
  // Simple Leitner boxes: 0 = new/à revoir, higher = known better. Lowest boxes come first.
  const box = (c) => store.data.cards[c.key] ?? 0;
  let deck = [];
  const shuffleDeck = () => {
    deck = cards.slice().sort((a, b) => box(a) - box(b) || Math.random() - 0.5);
  };
  shuffleDeck();
  let pos = 0;
  let flipped = false;

  const draw = () => {
    const known = cards.filter((c) => box(c) >= 2).length;
    if (pos >= deck.length) {
      app.innerHTML = `<h1>${t('words.title')}</h1>
        <div class="score"><strong>${known} / ${cards.length}</strong>${t('words.known')}</div>
        <div class="flash-actions" style="margin-top:16px"><button type="button" class="btn primary" id="again">${t('words.again')}</button></div>`;
      $('#again').addEventListener('click', () => { shuffleDeck(); pos = 0; flipped = false; draw(); });
      return;
    }
    const c = deck[pos];
    app.innerHTML = `<h1>${t('words.title')}</h1>
      <div class="stats"><span>${t('words.card', { n: pos + 1, total: deck.length })}</span><span>·</span><span>${t('words.knownN', { n: known })}</span></div>
      <div class="flash"><button type="button" class="flash-card" id="card">
        <div class="front">${esc(c.v.es)}</div>
        ${flipped ? `<div class="back-side"><div class="fr">${esc(tx(c.v, 'fr'))}</div>${tx(c.v, 'note') ? `<div class="ex">${esc(tx(c.v, 'note'))}</div>` : ''}</div>
          <div class="from-lesson">${esc(c.lesson.title)}</div>`
          : `<div class="hint" style="margin-top:14px">${t('words.tap')}</div>`}
      </button></div>
      <div class="flash-actions">
        ${speech.supported ? `<button type="button" class="btn" id="say">${SPEAK} ${t('common.listen')}</button>` : ''}
        ${flipped ? `<button type="button" class="btn" id="again-card">${t('words.review')}</button>
          <button type="button" class="btn primary" id="knew">${t('words.knew')}</button>` : ''}
      </div>`;
    $('#card').addEventListener('click', () => { flipped = !flipped; draw(); });
    $('#say')?.addEventListener('click', () => { speech.stop(); speech.say(c.v.es); });
    const grade = (ok) => {
      store.data.cards[c.key] = ok ? Math.min(box(c) + 1, 5) : 0;
      store.save();
      pos += 1; flipped = false; draw();
    };
    $('#knew')?.addEventListener('click', () => grade(true));
    $('#again-card')?.addEventListener('click', () => grade(false));
  };
  draw();
}

/* ---------- Text size ---------- */

const SCALES = [1, 1.15, 1.3];
function applyScale() { document.documentElement.style.setProperty('--scale', store.data.scale || 1); }
$('#font-btn').addEventListener('click', () => {
  const i = SCALES.indexOf(store.data.scale);
  store.data.scale = SCALES[(i + 1) % SCALES.length];
  store.save();
  applyScale();
});
applyScale();

/* ---------- Language (French for Maman, English for friends) ---------- */

const capitalize = (str) => str.charAt(0).toUpperCase() + str.slice(1);
const speedLabel = () => t('story.speed', { s: speech.slow ? t('story.slow') : t('story.normal') });

// Texts that live outside the page content: tab bar, top buttons.
function applyChrome() {
  $('[data-nav="home"] span').textContent = t('nav.home');
  $('[data-nav="words"] span').textContent = t('nav.words');
  $('[data-nav="quiz"] span').textContent = t('nav.quiz');
  $('[data-nav="write"] span').textContent = config.authorName ? t('nav.write', { name: config.authorName }) : t('nav.writeNoName');
  for (const [id, key] of [['#font-btn', 'top.size'], ['#help-btn', 'top.help']]) {
    $(id).setAttribute('aria-label', t(key));
    $(id).title = t(key);
  }
  document.querySelectorAll('#lang-switch [data-lang]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lang === I18N.lang));
}

I18N.setLang(store.data.lang);
$('#lang-switch').addEventListener('click', (e) => {
  const b = e.target.closest('[data-lang]');
  if (!b || b.dataset.lang === I18N.lang) return;
  store.data.lang = b.dataset.lang;
  store.save();
  I18N.setLang(store.data.lang);
  applyChrome();
  // Redraw the current page in the new language, keeping the lesson's progress.
  if (current) renderLesson(current.lesson.id, current.step);
  else route();
});

/* ---------- Router ---------- */

async function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  closeSheet();
  app.classList.toggle('is-home', !['lecon', 'mots', 'quiz', 'ecrire'].includes(parts[0]));
  if (parts[0] === 'lecon' && parts[1]) {
    const sameLesson = current && current.lesson.id === parts[1] && $('#step');
    if (sameLesson) {
      current.step = STEPS.some((s) => s.id === parts[2]) ? parts[2] : 'story';
      renderStep();
    } else {
      await renderLesson(parts[1], parts[2]);
      window.scrollTo(0, 0);
    }
    return;
  }
  current = null;
  window.scrollTo(0, 0);
  if (parts[0] === 'mots') await renderWords();
  else if (parts[0] === 'quiz') await Quiz.render();
  else if (parts[0] === 'ecrire') renderWrite();
  else renderHome();
}

(async function start() {
  const [cfg, idx] = await Promise.allSettled([getJSON('config.json'), getJSON('lessons/index.json')]);
  if (cfg.status === 'fulfilled') config = Object.assign(config, cfg.value);
  applyChrome();
  try {
    if (idx.status === 'rejected') throw idx.reason;
    index = idx.value;
  } catch (err) {
    app.innerHTML = `<p class="empty">${t('common.loadError')}</p>`;
    return;
  }
  window.addEventListener('hashchange', route);
  await route();
  // First visit: Julie's voice message, then the guided tour.
  Welcome.init(config, () => { store.data.introSeen = true; store.save(); });
  if (!store.data.introSeen) Welcome.intro();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    // Always look for a new version on open, and switch to it as soon as it takes over.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !sessionStorage.getItem('cartas-reloaded')) {
        sessionStorage.setItem('cartas-reloaded', '1');
        location.reload();
      }
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update())
      .catch(() => {});
  }
}());
