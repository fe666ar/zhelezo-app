/* Железный Эксперт — Telegram Mini App */
const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready(); tg.expand();
  try { tg.setHeaderColor("#0B0D18"); tg.setBackgroundColor("#0B0D18"); tg.setBottomBarColor?.("#0B0D18"); } catch (e) {}
}
const haptic = (t = "light") => { try { tg?.HapticFeedback?.impactOccurred(t); } catch (e) {} };
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const rub = n => Math.round(n).toLocaleString("ru-RU").replace(/,/g, " ") + " ₽";
// Перерисовка блока: анимируем появление только когда меняется «что показываем», а не каждое число
function paint(out, html, key) {
  out.innerHTML = html;
  if (out.dataset.k !== key) {
    out.dataset.k = key;
    out.classList.toggle("enter", false); void out.offsetWidth; out.classList.toggle("enter", true);
  }
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let DB = null;
const PRO_BUILD_STARS = 99; // должно совпадать с PRO_BUILD_STARS в .env бота (по умолчанию 99)
const state = { part: null, build: null, purpose: "games", mode: "new", lock: {}, mine: [], duel: [null, null] };

/* ---------- Оценка цены ---------- */
const TIPS = {
  gpu: [
    "Видео стресс-теста FurMark или OCCT 10–15 минут с температурами",
    "Проверить модель в GPU-Z — бывают перепрошитые подделки",
    "Посмотреть, ровно ли крутятся вентиляторы, нет ли следов вскрытия",
  ],
  cpu: [
    "Фото ножек: у AM4 они на процессоре, у Intel и AM5 — в сокете платы",
    "Скрин CPU-Z — модель должна совпадать с заявленной",
  ],
};
const ZONES = [ // доля от рыночной цены б/у
  { to: 0.6, color: "#F08091", key: "sus" },
  { to: 0.85, color: "#69D5AD", key: "great" },
  { to: 1.1, color: "#91A8F2", key: "ok" },
  { to: 1.3, color: "#F1BB78", key: "pricey" },
  { to: 1.6, color: "#F08091", key: "over" },
];

function verdict(price, used, nw) {
  if (nw && price >= nw * 0.95)
    return { key: "over", emoji: "❌", title: "Переплата", note: `Это уже цена новой с гарантией — бери в магазине (~${rub(nw)}).` };
  const r = price / used;
  if (r < 0.6) return { key: "sus", emoji: "🚩", title: "Подозрительно дёшево", note: "Так продают нерабочее, краденое или это развод с предоплатой. Только встреча и проверка на месте, никаких предоплат." };
  if (r < 0.85) return { key: "great", emoji: "🔥", title: "Отличная цена", note: "Ниже рынка. Если проверка ок — забирай, пока не ушла." };
  if (r <= 1.1) return { key: "ok", emoji: "✅", title: "Нормальная цена", note: "В рынке. Можно поторговаться на 5–10%." };
  if (r <= 1.3) return { key: "pricey", emoji: "⚠️", title: "Дороговато", note: `Предложи около ${rub(used)} — это рынок.` };
  return { key: "over", emoji: "❌", title: "Переплата", note: `Рынок около ${rub(used)}. Ищи другие объявления.` };
}
const zoneColor = k => ({ sus: "#F08091", great: "#69D5AD", ok: "#91A8F2", pricey: "#F1BB78", over: "#F08091" }[k]);

function allPriceParts() {
  return [...DB.gpu.map(p => ({ ...p, cat: "gpu" })), ...DB.cpu.map(p => ({ ...p, cat: "cpu" }))];
}
const short = name => name.replace(/^(NVIDIA|AMD Radeon|AMD|Intel Core) /, "");
const norm = s => " " + s.toLowerCase().replace(/ё/g, "е").replace(/[^a-z0-9а-я]+/g, " ").trim() + " ";

// Слова запроса идут подряд, последнее — начало слова: «ryzen 7» → Ryzen 7 5700X, но не Ryzen 5 7600
function phraseHit(words, text) {
  const t = norm(text).trim().split(" "), n = words.length;
  for (let i = 0; i + n <= t.length; i++) {
    let ok = true;
    for (let k = 0; k < n - 1 && ok; k++) ok = t[i + k] === words[k];
    if (ok && t[i + n - 1].startsWith(words[n - 1])) return true;
  }
  return false;
}

function searchParts(q) {
  const nq = norm(q).trim();
  if (!nq) return [];
  const words = nq.split(" ");
  const phrase = [], loose = [];
  allPriceParts().forEach(p => {
    const texts = [p.name, ...p.aliases];
    const item = { p, exact: p.aliases.some(a => norm(a).trim() === nq) };
    if (texts.some(t => phraseHit(words, t))) phrase.push(item);
    else {
      // «intel i5»: слова не подряд, но каждое — начало какого-то слова
      const hay = norm(texts.join(" ")).trim().split(" ");
      if (words.every(w => hay.some(h => h.startsWith(w)))) loose.push(item);
    }
  });
  return (phrase.length ? phrase : loose)
    .sort((a, b) => (b.exact - a.exact) || a.p.name.localeCompare(b.p.name, "en", { numeric: true }))
    .slice(0, 60).map(x => x.p);
}

function renderSuggest(list) {
  const box = $("#suggest");
  if (!list.length) { box.classList.remove("open"); return; }
  box.innerHTML = list.map((p, i) => `<button data-i="${i}">${esc(p.name)}<small>${p.cat === "gpu" ? "видеокарта" : "процессор"}</small></button>`).join("");
  box.classList.add("open");
  $$("button", box).forEach(b => b.onclick = () => pickPart(list[+b.dataset.i]));
}

function pickPart(p) {
  state.part = p; haptic();
  $("#q").value = p.name; $(".search").classList.add("has");
  $("#suggest").classList.remove("open");
  $$("#popular button").forEach(b => b.classList.toggle("on", b.dataset.id === p.id));
  if (!$("#price").value) $("#price").focus();
  renderVerdict();
}

function parsePrice(s) {
  s = String(s).toLowerCase().replace(/\s| /g, "").replace(",", ".");
  const m = s.match(/(\d+(?:\.\d+)?)(к|k|тыс)?/);
  if (!m) return null;
  let v = parseFloat(m[1]); if (m[2]) v *= 1000;
  return v >= 500 ? Math.round(v) : null;
}

function renderVerdict() {
  const out = $("#verdict"), p = state.part;
  if (!p) { paint(out, `<div class="empty">Начни вводить модель — например <b>3070</b> или <b>5600</b></div>`, "empty"); return; }
  const price = parsePrice($("#price").value);
  const used = p.price_used, nw = p.price_new;
  const src = DB.sources || {};
  const rows = `
    <div class="rows">
      <div class="row"><span>Рынок б/у</span><b>~${rub(used)}<em>${esc(src.used || "Авито")}</em></b></div>
      ${nw ? `<div class="row"><span>Новая в магазине</span><b>${rub(nw)}<em>${esc(src.new || "DNS")}</em></b></div>` : `<div class="row"><span>Новая</span><b style="color:var(--muted)">не продаётся</b></div>`}
    </div>`;
  const links = `
    <div class="links">
      <a class="btn" href="https://www.avito.ru/rossiya?q=${encodeURIComponent(p.name)}" target="_blank">Найти на Авито</a>
      <a class="btn" href="${esc(shopLink(p))}" target="_blank">Новая в DNS</a>
    </div>`;
  if (!price) {
    paint(out, `<div class="card"><div class="v-name">${esc(p.name)}</div>
      <div class="v-title">Вбей цену из объявления</div>
      <p class="v-note">Сравню с рынком и скажу, стоит ли брать.</p>${rows}${links}</div>`, p.id + ":wait");
    return;
  }
  const v = verdict(price, used, nw);
  const ratio = Math.min(Math.max(price / used, 0.35), 1.6);
  const pos = ((ratio - 0.35) / (1.6 - 0.35)) * 100;
  let prev = 0.35;
  const bars = ZONES.map(z => { const w = (z.to - prev) / 1.25 * 100; prev = z.to; return `<i style="width:${w}%;background:${z.color};opacity:${z.key === v.key ? 1 : .28}"></i>`; }).join("");
  const tips = [...TIPS[p.cat]];
  if (p.mining_risk) tips.unshift("Спросить про майнинг и проверить температуру памяти (Memory Junction)");
  const c = zoneColor(v.key);
  paint(out, `
    <div class="card">
      <div class="verdict-top">
        <div class="v-name">${esc(p.name)}</div>
        <div class="pill" style="background:${c}22;color:${c}">${v.emoji} ${Math.round(price / used * 100)}% рынка</div>
      </div>
      <div class="v-title" style="color:${c}">${v.title}</div>
      <p class="v-note">${v.note}</p>
      <div class="scale"><div class="scale-bar">${bars}</div><div class="scale-marker" style="left:calc(${pos}% - 2px)"></div>
        <div class="scale-labels"><span>подозрительно</span><span>рынок</span><span>переплата</span></div></div>
      ${rows}
      <div class="checks"><h3>Проверь перед покупкой</h3>
        ${tips.map(t => `<div class="check"><div class="box"></div><span>${esc(t)}</span></div>`).join("")}
      </div>
      ${links}
      <button class="btn primary" style="margin-top:8px" id="v-pro">⭐ Проверить объявление с мастером</button>
    </div>`, p.id + ":v");
  $$(".check", out).forEach(el => el.onclick = () => { el.classList.toggle("done"); haptic("soft"); });
  $("#v-pro").onclick = () => sendToBot({ type: "pro_check", part: p.name, price });
  haptic(v.key === "sus" || v.key === "over" ? "heavy" : "medium");
}

/* Ссылки на магазин. Когда появится партнёрская программа — подставь шаблон в parts.json → affiliate.dns */
function shopLink(p) {
  const url = `https://www.dns-shop.ru/search/?q=${encodeURIComponent(p.name)}`;
  const aff = DB.affiliate?.dns;
  return aff ? aff.replace("{url}", encodeURIComponent(url)) : url;
}

/* ---------- Подбор сборки (порт core/builder.py) ---------- */
function priceOf(part, used) {
  if (used && part.price_used) return part.price_used;
  return part.price_new;
}
function cheapest(items, used = false) {
  let best = null;
  for (const i of items) { const p = priceOf(i, used); if (p && (!best || p < best[1])) best = [i, p]; }
  return best || [null, null];
}
// lock = { cpu, gpu, ram, ssd } — детали, которые человек выбрал сам; с заменами бюджет мягкий
function build(budget, purpose, used, lock = {}) {
  let best = null, over = null;
  const locked = Object.keys(lock).length > 0;
  const u = x => used && !!x.price_used;
  for (const cpu of DB.cpu) {
    if (lock.cpu && cpu.id !== lock.cpu) continue;
    const cp = priceOf(cpu, used); if (!cp) continue;
    for (const gpu of DB.gpu) {
      if (lock.gpu && gpu.id !== lock.gpu) continue;
      const gp = priceOf(gpu, used); if (!gp) continue;
      if (purpose === "games" && !(lock.cpu && lock.gpu) && cpu.score < gpu.score * 0.8) continue;
      for (const ramType of cpu.ram) {
        const minTier = cpu.score >= 70 || cpu.tdp >= 120 ? 2 : 1;
        const [mobo, mp] = cheapest(DB.mobo.filter(m => m.socket === cpu.socket && m.ram === ramType && m.tier >= minTier), used);
        if (!mobo) continue;
        const need = gpu.psu_min + (cpu.tdp >= 120 ? 100 : 0);
        const [psu, pp] = cheapest(DB.psu.filter(p => p.watt >= need));
        if (!psu) continue;
        const cases = DB.case.filter(c => c.airflow === (gpu.score >= 50));
        const [cs, csp] = cheapest(cases.length ? cases : DB.case);
        const cooler = cpu.box_cooler ? null : DB.cooler[0];
        const clp = cooler ? cooler.price_new : 0;
        for (const ram of DB.ram.filter(r => r.type === ramType)) {
          if (lock.ram && ram.id !== lock.ram) continue;
          const rp = priceOf(ram, used);
          for (const ssd of DB.ssd) {
            if (lock.ssd && ssd.id !== lock.ssd) continue;
            const total = cp + gp + mp + rp + pp + ssd.price_new + csp + clp;
            let score = purpose === "games"
              ? gpu.score * 0.75 + cpu.score * 0.25 + (ram.size >= 32 ? 3 : 0)
              : cpu.mt * 0.6 + gpu.score * 0.25 + (ram.size >= 32 ? 12 : 0);
            score += ssd.size >= 1000 ? 2 : 0;
            const make = () => ({
              score, total, budget, purpose, used, gpu, cpu, lock: { ...lock },
              ids: { cpu: cpu.id, gpu: gpu.id, ram: ram.id, ssd: ssd.id },
              items: [
                ["cpu", "Процессор", cpu.name, cp, u(cpu)],
                ["gpu", "Видеокарта", gpu.name, gp, u(gpu)],
                ["mobo", "Материнская плата", mobo.name, mp, u(mobo)],
                ["ram", "Память", ram.name, rp, u(ram)],
                ["ssd", "Накопитель", ssd.name, ssd.price_new, false],
                ["psu", "Блок питания", psu.name, pp, false],
                ["case", "Корпус", cs.name, csp, false],
                ...(cooler ? [["cooler", "Кулер", cooler.name, clp, false]] : []),
              ],
            });
            if (total > budget) {
              if (locked && (!over || total < over.total)) over = make();
              continue;
            }
            if (!best || score > best.score || (score === best.score && total < best.total)) best = make();
          }
        }
      }
    }
  }
  return best || over;
}

// Варианты замены: [деталь, разница в цене], ближайшие по мощности (слабее — только если дешевле)
function alternatives(b, kind, n = 10) {
  const list = DB[kind], cur = list.find(p => p.id === b.ids[kind]);
  const pr = p => kind === "ssd" ? p.price_new : priceOf(p, b.used);
  const curP = pr(cur);
  let items = list.filter(p => p.id !== cur.id && pr(p))
    .filter(p => kind !== "ram" || b.cpu.ram.includes(p.type))
    .filter(p => kind !== "cpu" || DB.mobo.some(m => m.socket === p.socket))
    .map(p => [p, pr(p) - curP]);
  if (kind === "cpu" || kind === "gpu") {
    const key = kind === "gpu" || b.purpose === "games" ? "score" : "mt";
    items.sort((a, c) => (a[0][key] || 0) - (c[0][key] || 0));
    const below = items.filter(x => (x[0][key] || 0) <= (cur[key] || 0) && x[1] < 0).slice(-Math.floor(n / 2));
    const above = items.filter(x => (x[0][key] || 0) > (cur[key] || 0)).slice(0, n - below.length);
    items = [...below, ...above];
  } else items.sort((a, c) => a[1] - c[1]);
  return items;
}
const ICONS = { cpu: "🧠", gpu: "🎮", mobo: "🔌", ram: "📏", ssd: "💾", psu: "⚡", case: "🗄", cooler: "🌀" };
function perfLabel(b) {
  const s = b.gpu.score;
  if (b.purpose === "work") {
    const m = b.cpu.mt;
    return m >= 70 ? "Тяжёлый монтаж 4K, 3D" : m >= 50 ? "Монтаж 1080p–4K, стримы" : m >= 35 ? "Монтаж 1080p, офис" : "Офис и учёба";
  }
  return s >= 90 ? "4K на высоких" : s >= 70 ? "1440p ультра, 4K средние" : s >= 50 ? "1440p на высоких" : s >= 35 ? "1080p ультра" : s >= 20 ? "1080p высокие" : "1080p средние";
}
function meter(pct) {
  const r = 26, c = 2 * Math.PI * r, off = c * (1 - pct);
  return `<svg class="meter" viewBox="0 0 64 64"><circle cx="32" cy="32" r="${r}" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="7"/>
    <circle class="arc" cx="32" cy="32" r="${r}" fill="none" stroke="#B8A6F5" stroke-width="7" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${off}" transform="rotate(-90 32 32)"/>
    <text x="32" y="37" text-anchor="middle" fill="#F3F1FA" font-family="Manrope" font-weight="700" font-size="16">${Math.round(pct * 100)}</text></svg>`;
}

function renderBuild() {
  const range = $("#budget"), budget = +range.value;
  range.style.setProperty("--fill", ((budget - range.min) / (range.max - range.min) * 100) + "%");
  $("#budget-num").textContent = budget.toLocaleString("ru-RU").replace(/,/g, " ");
  $$("#budget-chips button").forEach(b => b.classList.toggle("on", +b.dataset.v === budget));
  const b = build(budget, state.purpose, state.mode === "used", state.lock);
  state.build = b;
  const out = $("#build-out");
  if (!b) {
    paint(out, `<div class="empty">На ${rub(budget)} нормальную сборку не собрать.<br>Подвинь бюджет вправо${state.mode === "new" ? " или включи «С б/у»" : ""}.</div>`, "empty");
    return;
  }
  const pct = Math.min(1, (state.purpose === "games" ? b.gpu.score : b.cpu.mt) / 100);
  const left = b.budget - b.total;
  paint(out, `
    <div class="card">
      <div class="perf"><div><div class="perf-label">Потянет</div><div class="perf-val">${perfLabel(b)}</div></div>${meter(pct)}</div>
      <div class="parts">
        ${b.items.map(([k, role, name, price, u]) => `
          <div class="part${SWAP[k] ? " swap" : ""}${state.mine.includes(k) ? " mine" : ""}" ${SWAP[k] ? `data-k="${k}"` : ""}><div class="ic">${ICONS[k]}</div>
            <div class="nm"><small>${role}${u ? '<span class="tag">Б/У</span>' : ""}${state.mine.includes(k) ? '<span class="tag mine">твой выбор</span>' : ""}</small><div>${esc(name)}</div></div>
            <div class="pr">${rub(price)}${SWAP[k] ? '<i class="sw">⇄</i>' : ""}</div></div>`).join("")}
      </div>
      <div class="total"><span>Итого</span><b>${rub(b.total)}</b></div>
      ${left < 0 ? `<p class="note warn">⚠️ Сверх бюджета на ${rub(-left)} — из-за замен.</p>` : ""}
      ${state.mine.length ? `<button class="btn" style="margin-top:12px" id="b-reset">↩️ Вернуть оптимальную</button>` : `<p class="note">Нажми на процессор, видеокарту, память или SSD, чтобы заменить.</p>`}
      ${left >= 3000 ? `<p class="note">Остаётся ${rub(left)} — ${left >= 25000 ? "это потолок по мощности, остаток лучше пустить на монитор или SSD на 2 ТБ" : "можно взять SSD побольше или кулер потише"}.</p>` : ""}
      ${b.used ? `<p class="note">⚠️ Б/у детали проверяй перед покупкой — оценивай объявления во вкладке «Оценка».</p>` : ""}
      <button class="btn primary" style="margin-top:14px" id="b-pro">⭐ Мастер доработает под тебя — ${PRO_BUILD_STARS} ⭐</button>
      <p class="note" style="text-align:center;margin-top:6px">Проверит под твои игры, уберёт лишнее, подскажет, где сэкономить</p>
      <button class="btn" style="margin-top:10px" id="b-order">🔧 Собрать мне это под ключ</button>
    </div>
    <p class="hint">Цены ориентировочные: новое — ${esc(DB.sources?.new || "DNS")}, б/у — ${esc(DB.sources?.used || "Авито")}</p>`, "b:" + state.purpose + state.mode);
  $$(".part.swap", out).forEach(el => el.onclick = () => openSwap(el.dataset.k));
  const rs = $("#b-reset"); if (rs) rs.onclick = () => { state.lock = {}; state.mine = []; haptic(); renderBuild(); };
  $("#b-order").onclick = () => { haptic("medium"); showScreen("s-order"); };
  $("#b-pro").onclick = () => { haptic("medium"); sendToBot({ type: "pro_build", budget: b.budget, purpose: b.purpose, build: buildSummary(b) }); };
}


const SWAP = { cpu: "Процессор", gpu: "Видеокарта", ram: "Память", ssd: "Накопитель" };
function openSwap(kind) {
  const b = state.build; if (!b) return;
  haptic();
  const alts = alternatives(b, kind);
  const cur = b.items.find(i => i[0] === kind);
  const sheet = document.createElement("div");
  sheet.className = "sheet";
  sheet.innerHTML = `<div class="sheet-bg"></div><div class="sheet-box">
    <div class="sheet-grip"></div>
    <div class="sheet-h">${SWAP[kind]}</div>
    <div class="sheet-cur">Сейчас: ${esc(cur[2])} — ${rub(cur[3])}</div>
    <div class="sheet-list">${alts.length ? alts.map(([p, d], i) => `<button data-i="${i}"><span>${esc(p.name)}</span>
      <b class="${d > 0 ? "up" : "down"}">${d > 0 ? "+" : d < 0 ? "−" : "±"}${rub(Math.abs(d))}</b></button>`).join("")
      : `<div class="empty">Других вариантов под эту сборку нет</div>`}</div>
    <p class="hint">Плату, блок питания и память подберу под замену автоматически.</p></div>`;
  document.body.appendChild(sheet);
  requestAnimationFrame(() => sheet.classList.add("open"));
  const close = () => { sheet.classList.remove("open"); setTimeout(() => sheet.remove(), 300); };
  $(".sheet-bg", sheet).onclick = close;
  $$(".sheet-list button", sheet).forEach(btn => btn.onclick = () => {
    const p = alts[+btn.dataset.i][0];
    // остальное оставляем как было, подстраиваются только плата, БП и корпус
    state.lock = { cpu: b.ids.cpu, gpu: b.ids.gpu, ram: b.ids.ram, ssd: b.ids.ssd, [kind]: p.id };
    const ramNow = DB.ram.find(r => r.id === b.ids.ram);
    if (kind === "cpu" && !p.ram.includes(ramNow.type)) delete state.lock.ram; // другой тип памяти — подберём
    if (!state.mine.includes(kind)) state.mine.push(kind);
    haptic("medium"); close(); renderBuild();
  });
}

function buildSummary(b) {
  return `${b.purpose === "games" ? "Игры" : "Работа"}, ${b.used ? "с б/у" : "новое"}, ${rub(b.total)}\n` +
    b.items.map(([, role, name, price, u]) => `• ${role}: ${name}${u ? " (б/у)" : ""} — ${rub(price)}`).join("\n");
}

/* ---------- Поле выбора модели (для дуэли) ---------- */
function makePicker(root, onPick, filter) {
  const input = $("input", root), box = $(".suggest", root), wrap = $(".search", root);
  let list = [];
  const set = p => { input.value = p ? p.name : ""; wrap.classList.toggle("has", !!p); box.classList.remove("open"); onPick(p); };
  input.addEventListener("input", () => {
    wrap.classList.toggle("has", !!input.value);
    onPick(null);
    list = searchParts(input.value).filter(p => !filter || filter(p));
    if (!list.length) { box.classList.remove("open"); return; }
    box.innerHTML = list.map((p, i) => `<button data-i="${i}">${esc(p.name)}<small>${p.cat === "gpu" ? "видеокарта" : "процессор"}</small></button>`).join("");
    box.classList.add("open");
    $$("button", box).forEach(b => b.onclick = () => { haptic(); set(list[+b.dataset.i]); });
  });
  $(".clear", root).onclick = () => { set(null); input.focus(); };
  return { set };
}

/* ---------- Дуэль (порт core/duel.py) ---------- */
function renderDuel() {
  const out = $("#duel-out"), [a, b] = state.duel;
  if (!a || !b) { paint(out, `<div class="empty">Выбери две модели — например <b>3070</b> и <b>4060</b></div>`, "empty"); return; }
  if (a.id === b.id) { paint(out, `<div class="empty">Выбери две разные модели</div>`, "same"); return; }
  const cat = a.cat, key = cat === "gpu" ? "score" : "mt";
  const prices = $$(".d-price").map(i => parsePrice(i.value));
  const sides = [a, b].map((p, i) => {
    const [cost, src] = prices[i] ? [prices[i], "в объявлении"] : p.price_used ? [p.price_used, "б/у рынок"] : [p.price_new, "новая"];
    return { p, cost, src, perf: p[key] || p.score || 1 };
  });
  const [A, B] = sides;
  const fi = A.perf >= B.perf ? 0 : 1, fast = sides[fi];
  const diff = Math.abs(A.perf - B.perf) / Math.min(A.perf, B.perf) * 100;
  const per = sides.map(s => s.cost / s.perf), ci = per[0] <= per[1] ? 0 : 1, win = sides[ci].p.name;
  let title, note, k;
  if (diff < 10) { title = `Бери ${win}`; note = "Мощность почти та же, а платишь меньше."; k = "great"; }
  else if (ci === fi) { title = `Бери ${win}`; note = "И быстрее, и выгоднее. Без вариантов."; k = "great"; }
  else {
    const extra = Math.abs(A.cost - B.cost) / Math.max(1, Math.abs(A.perf - B.perf));
    title = "Решай по бюджету"; k = "pricey";
    note = `${fast.p.name} быстрее, но ${win} выгоднее по цене за мощность. Доплата ~${rub(extra)} за каждое «очко» мощности.`;
  }
  const c = zoneColor(k), max = Math.max(A.perf, B.perf);
  const what = cat === "gpu" ? "в играх" : "в многопотоке (монтаж, рендер)";
  const power = diff < 10 ? `почти наравне (разница ~${Math.round(diff)}%)` : `${esc(fast.p.name)} быстрее на ~${Math.round(diff)}%`;
  const miners = sides.filter(s => cat === "gpu" && s.p.mining_risk)
    .map(s => `<div class="miner">⛏️ ${esc(s.p.name)} — карта эпохи майнинга: при покупке б/у проверь температуры памяти.</div>`).join("");
  paint(out, `
    <div class="card">
      <div class="verdict-top"><div class="v-name">⚔️ ${esc(A.p.name)} vs ${esc(B.p.name)}</div></div>
      <div class="v-title" style="color:${c}">${esc(title)}</div>
      <p class="v-note">${esc(note)}</p>
      <div class="duel-bars">${sides.map((s, i) => `
        <div class="duel-bar${i === fi && diff >= 10 ? " win" : ""}">
          <div class="lbl"><span>${esc(s.p.name)}</span><b>${s.perf}</b></div>
          <div class="track"><div class="fill" style="width:${s.perf / max * 100}%"></div></div>
        </div>`).join("")}
      </div>
      <p class="note">Мощность ${what}: ${power}</p>
      <div class="rows">
        ${sides.map(s => `<div class="row"><span>${esc(s.p.name)}</span><b>${rub(s.cost)}<em>${s.src}${s.p.price_new ? ` · новая ~${rub(s.p.price_new)}` : ""}</em></b></div>`).join("")}
        <div class="row"><span>₽ за «очко» мощности</span><b>${rub(per[0])} vs ${rub(per[1])}</b></div>
        <div class="row"><span>Разница в цене</span><b>${rub(Math.abs(A.cost - B.cost))}</b></div>
      </div>
      ${miners}
      <p class="note">Мощность — сводная оценка ${cat === "gpu" ? "видеокарт" : "процессоров"} по обзорам, ±5–7% в разных играх.</p>
    </div>`, "d:" + a.id + b.id);
  haptic("medium");
}

/* ---------- Оценка системника (порт core/pcparse.py) ---------- */
const PC_WORDS = ["пк", "системник", "компьютер", "сборка", "системный блок", "игровой"];
const NW = "[^a-zа-яё0-9_]"; // «не буква» с кириллицей (в JS \W и \b её не понимают)

function findIn(text, cat) {
  const t = norm(text);
  let best = null;
  for (const part of DB[cat] || []) for (const alias of part.aliases || []) {
    const a = norm(alias);
    if (t.includes(a) && (!best || a.length > best[1].length)) best = [part, a];
  }
  return best;
}

function pcRam(text, gpuAlias) {
  const t = text.toLowerCase().split(gpuAlias.trim()).join(" ");
  const ddr = t.includes("ddr5") ? "DDR5" : t.includes("ddr4") ? "DDR4" : null;
  const sizes = [];
  for (const m of t.matchAll(/(\d{1,3})\s*(gb|гб|g(?![a-zа-я0-9])|г(?![a-zа-я0-9]))/g)) {
    const size = +m[1];
    if (![8, 16, 24, 32, 48, 64, 128].includes(size)) continue;
    const start = m.index, end = m.index + m[0].length;
    const before = t.slice(Math.max(0, start - 14), start), after = t.slice(end, end + 6);
    if (new RegExp(`(ssd|nvme|m\\.?2|hdd|диск|накопит)${NW}*$`).test(before) || new RegExp(`^${NW}*(ssd|nvme|m\\.?2|hdd)`).test(after)) continue;
    const score = /озу|ram|ddr|оператив|памят/.test(before + m[0] + after) ? 2 : 1;
    sizes.push([score, size]);
  }
  if (!sizes.length) return [null, ddr];
  sizes.sort((x, y) => (y[0] - x[0]) || (y[1] - x[1]));
  return [sizes[0][1], ddr];
}

function pcSsd(text) {
  const t = text.toLowerCase();
  let m = t.match(/(\d(?:[.,]\d)?)\s*(tb|тб)/);
  if (m) return Math.trunc(parseFloat(m[1].replace(",", ".")) * 1000);
  for (const re of [/(ssd|nvme|m\.?2)\D{0,12}(\d{3,4})\s*(gb|гб)?/, /(\d{3,4})\s*(gb|гб)?\s*(ssd|nvme|m\.?2)/]) {
    m = t.match(re);
    if (m) {
      const nums = m.slice(1).filter(g => g && /^\d+$/.test(g));
      if (nums.length && [120, 128, 240, 250, 256, 480, 500, 512, 960, 1000, 1024, 2000, 2048].includes(+nums[0])) return +nums[0];
    }
  }
  return null;
}

function pcPrice(text, exclude) {
  const t = text.toLowerCase().replace(/ /g, " ");
  let best = null;
  const re = /(\d{1,3}(?: \d{3})+|\d+)(?:[.,](\d))?\s*(к(?![а-я])|k(?![a-z])|тыс[а-я]*|₽|р(?![а-яa-z0-9])|руб[а-я]*)?/g;
  for (const m of t.matchAll(re)) {
    if (m.index > 0 && /\d/.test(t[m.index - 1])) continue;
    const raw = m[1].replace(/ /g, "");
    if (exclude.has(raw)) continue;
    let val = parseFloat(raw + (m[2] ? "." + m[2] : ""));
    const suf = m[3] || "", before = t.slice(Math.max(0, m.index - 6), m.index);
    if (/^(к|k|тыс)/.test(suf)) val *= 1000;
    const strong = !!suf || before.includes("за") || before.includes("цена");
    if (!(val >= 8000 && val <= 1500000)) continue;
    if (!strong && val < 15000) continue;
    if (!best || strong > best[0] || (strong === best[0] && val > best[1])) best = [strong, val];
  }
  return best ? Math.trunc(best[1]) : null;
}

const pcUsed = (p, k = 0.6) => p.price_used || Math.round(p.price_new * k / 100) * 100;

function evaluatePc(text) {
  const cpu = findIn(text, "cpu"), gpu = findIn(text, "gpu"), low = text.toLowerCase();
  if (!((cpu && gpu) || ((cpu || gpu) && PC_WORDS.some(w => low.includes(w))))) return null;
  const items = [], notes = [];
  if (cpu) items.push(["cpu", "Процессор", cpu[0].name, cpu[0].price_used, ""]);
  else notes.push("процессор не указан — не учитываю");
  if (gpu) items.push(["gpu", "Видеокарта", gpu[0].name, gpu[0].price_used, ""]);
  else notes.push("видеокарта не указана — не учитываю");

  let [size, ddr] = pcRam(text, gpu ? gpu[1] : "");
  if (!ddr) ddr = cpu && cpu[0].socket === "AM5" ? "DDR5" : "DDR4";
  const ramGuess = size == null; size = size || 16;
  const rams = {}; DB.ram.filter(r => r.type === ddr).forEach(r => rams[r.size] = r);
  const base16 = pcUsed(rams[16]);
  const ramPrice = { 8: Math.floor(base16 / 2), 16: base16, 32: rams[32] ? pcUsed(rams[32]) : base16 * 2 }[size] ?? Math.floor(base16 * size / 16);
  items.push(["ram", "Память", `${size} ГБ ${ddr}` + (ramGuess ? " (не указано, считаю 16)" : ""), ramPrice, ""]);

  let mobos = DB.mobo.filter(b => cpu && b.socket === cpu[0].socket); if (!mobos.length) mobos = DB.mobo;
  const mobo = mobos.reduce((x, y) => y.price_used < x.price_used ? y : x);
  items.push(["mobo", "Материнская плата", `на ${mobo.socket} (бюджетная)`, mobo.price_used, "оценка"]);

  let ssd = pcSsd(text); const ssdGuess = ssd == null; ssd = ssd || 512;
  const s512 = DB.ssd.find(s => s.size === 512), s1 = DB.ssd.find(s => s.size === 1000);
  const ssdPrice = ssd <= 512 ? pcUsed(s512) : pcUsed(s1) * Math.max(1, Math.round(ssd / 1000));
  items.push(["ssd", "Накопитель", `SSD ${ssd < 1000 ? ssd + " ГБ" : Math.round(ssd / 1000) + " ТБ"}` + (ssdGuess ? " (не указано)" : ""), ssdPrice, ""]);

  const need = (gpu ? (gpu[0].psu_min ?? 500) : 450) + (cpu && (cpu[0].tdp || 0) >= 120 ? 100 : 0);
  const fit = DB.psu.filter(p => p.watt >= need);
  const psu = fit.length ? fit.reduce((x, y) => y.watt < x.watt ? y : x) : DB.psu[DB.psu.length - 1];
  items.push(["psu", "Блок питания", `${psu.watt} Вт`, pcUsed(psu), "оценка"]);
  const cs = gpu && (gpu[0].score || 0) >= 50 ? DB.case[1] : DB.case[0];
  items.push(["case", "Корпус", cs.airflow ? "с продувом" : "простой", pcUsed(cs), "оценка"]);
  if (cpu && !cpu[0].box_cooler) items.push(["cooler", "Кулер", "башенный", pcUsed(DB.cooler[0]), "оценка"]);

  const fair = items.reduce((s, i) => s + i[3], 0);
  const exclude = new Set();
  [cpu, gpu].forEach(f => f && (f[0].name.match(/\d{3,5}/g) || []).forEach(x => exclude.add(x)));
  const res = { items, fair, notes, cpu: cpu && cpu[0], gpu: gpu && gpu[0], textPrice: pcPrice(text, exclude) };
  return res;
}

function pcVerdict(r) {
  if (r < 0.75) return ["sus", "🚩", "Подозрительно дёшево", "Сильно ниже рынка: проверь, не развод ли (предоплата, «карта у родственников», подмена железа)."];
  if (r <= 0.95) return ["great", "🔥", "Выгодно", "Дешевле, чем собрать из б/у деталей. Обязательно проверь вживую."];
  if (r <= 1.12) return ["ok", "✅", "Нормальная цена", "В рынке: продавец берёт немного за сборку. Можно торговаться на 5–10%."];
  if (r <= 1.3) return ["pricey", "⚠️", "Дороговато", "Выгоднее купить детали по отдельности или поторговаться."];
  return ["over", "❌", "Переплата", "За эти деньги можно собрать заметно мощнее."];
}

function renderPc() {
  const out = $("#pc-out"), text = $("#pc-text").value;
  if (!text.trim()) { paint(out, `<div class="empty">Вставь текст объявления — например<br><b>Ryzen 5 5600, RTX 3060, 16 ГБ, SSD 512, за 55к</b></div>`, "empty"); return; }
  const res = evaluatePc(text);
  if (!res) { paint(out, `<div class="empty">Не нашёл в тексте процессор и видеокарту.<br>Нужны обе модели — или слово «ПК»/«системник» и одна из них.</div>`, "none"); return; }
  const price = parsePrice($("#pc-price").value) || res.textPrice;
  const names = [res.cpu, res.gpu].filter(Boolean).map(p => p.name).join(" + ");
  let head = `<div class="v-title">Вбей цену из объявления</div><p class="v-note">Сравню с рынком и скажу, стоит ли брать.</p>`, pill = "", k = null;
  if (price) {
    const r = price / res.fair, [key, emoji, title, note] = pcVerdict(r); k = key;
    const c = zoneColor(key);
    pill = `<div class="pill" style="background:${c}22;color:${c}">${emoji} ${Math.round(r * 100)}% рынка</div>`;
    head = `<div class="v-title" style="color:${c}">${title}</div><p class="v-note">${note}</p>`;
  }
  paint(out, `
    <div class="card">
      <div class="verdict-top"><div class="v-name">🖥 ${esc(names)}</div>${pill}</div>
      ${head}
      <div class="parts">
        ${res.items.map(([kk, role, name, pr, tag]) => `
          <div class="part"><div class="ic">${ICONS[kk]}</div>
            <div class="nm"><small>${role}${tag ? ` · ${tag}` : ""}</small><div>${esc(name)}</div></div>
            <div class="pr">~${rub(pr)}</div></div>`).join("")}
      </div>
      <div class="total"><span>Собрать из б/у</span><b>~${rub(res.fair)}</b></div>
      ${price ? `<div class="rows"><div class="row"><span>Цена в объявлении</span><b>${rub(price)}</b></div>
        <div class="row"><span>Разница</span><b>${price >= res.fair ? "+" : "−"}${rub(Math.abs(price - res.fair))}</b></div></div>` : ""}
      ${res.notes.map(n => `<p class="note">* ${esc(n)}</p>`).join("")}
      <div class="checks"><h3>Проверь перед покупкой</h3>
        ${["Скрины CPU-Z / GPU-Z — модели должны совпадать с описанием", "Стресс-тест 15 минут (OCCT/AIDA64) с температурами",
           "Модель и мощность блока питания — на нём часто экономят"].map(t => `<div class="check"><div class="box"></div><span>${esc(t)}</span></div>`).join("")}
      </div>
      <button class="btn primary" style="margin-top:12px" id="pc-pro">⭐ Проверить объявление с мастером</button>
    </div>`, "pc:" + names + ":" + (k || "wait"));
  $$(".check", out).forEach(el => el.onclick = () => { el.classList.toggle("done"); haptic("soft"); });
  $("#pc-pro").onclick = () => sendToBot({ type: "pro_check", kind: "pc", part: "Системник: " + names, price: price || null });
}

/* ---------- Заказ ---------- */
function renderOrder() {
  const b = state.build;
  $("#order-build").innerHTML = b ? `<div class="attached"><b>Прикреплена сборка:</b> ${esc(b.cpu.name)} + ${esc(b.gpu.name)}, ${rub(b.total)}</div>` : "";
}

function sendToBot(payload) {
  const data = JSON.stringify(payload);
  if (tg && tg.initData !== undefined && tg.sendData) {
    try { tg.sendData(data); return; } catch (e) { /* открыто не через кнопку клавиатуры */ }
  }
  toast("Чтобы отправить, открой приложение кнопкой «📱 Открыть приложение» под полем ввода в чате");
}

function toast(text) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
}

/* ---------- Навигация ---------- */
function showScreen(id) {
  $$(".screen").forEach(s => s.classList.toggle("active", s.id === id));
  $$(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.s === id));
  if (id === "s-build") renderBuild();
  if (id === "s-order") renderOrder();
  if (id === "s-duel") renderDuel();
  if (id === "s-pc") renderPc();
  window.scrollTo(0, 0);
}

async function init() {
  DB = await fetch("parts.json?v=" + Date.now()).then(r => r.json());
  $("#updated").textContent = `цены обновлены ${DB.updated || ""}`;

  // Оценка
  const popular = ["rtx3060", "rtx3070", "rtx4060", "rx6600", "r5-5600", "i5-12400f"];
  $("#popular").innerHTML = popular.map(id => allPriceParts().find(p => p.id === id)).filter(Boolean)
    .map(p => `<button data-id="${p.id}">${esc(short(p.name))}</button>`).join("");
  $$("#popular button").forEach(b => b.onclick = () => pickPart(allPriceParts().find(p => p.id === b.dataset.id)));
  $("#q").addEventListener("input", e => {
    $(".search").classList.toggle("has", !!e.target.value);
    state.part = null; renderVerdict(); renderSuggest(searchParts(e.target.value));
  });
  $("#q-clear").onclick = () => { $("#q").value = ""; $(".search").classList.remove("has"); state.part = null; $("#suggest").classList.remove("open"); renderVerdict(); $("#q").focus(); };
  document.addEventListener("click", e => {
    const f = e.target.closest(".field");
    $$(".suggest").forEach(s => { if (!f || !f.contains(s)) s.classList.remove("open"); });
  });
  $("#price").addEventListener("input", e => {
    const digits = e.target.value.replace(/[^\d]/g, "");
    e.target.value = digits ? (+digits).toLocaleString("ru-RU").replace(/,/g, " ") : "";
    renderVerdict();
  });
  renderVerdict();

  // Денежные поля: «25 000»
  const moneyInput = (el, cb) => el.addEventListener("input", () => {
    const digits = el.value.replace(/[^\d]/g, "");
    el.value = digits ? (+digits).toLocaleString("ru-RU").replace(/,/g, " ") : "";
    cb();
  });

  // Дуэль: вторая модель — той же категории, что первая
  const pickers = [0, 1].map(i => makePicker($("#pk-" + i), p => { state.duel[i] = p; renderDuel(); },
    p => { const o = state.duel[1 - i]; return !o || o.cat === p.cat; }));
  $$(".d-price").forEach(el => moneyInput(el, renderDuel));
  const pairs = [["rtx3070", "rtx4060"], ["rtx3060", "rx6600"], ["r5-5600", "i5-12400f"]];
  const byId = id => allPriceParts().find(p => p.id === id);
  $("#duel-popular").innerHTML = pairs.filter(([x, y]) => byId(x) && byId(y)).map(([x, y]) =>
    `<button data-a="${x}" data-b="${y}">${esc(short(byId(x).name))} vs ${esc(short(byId(y).name))}</button>`).join("");
  $$("#duel-popular button").forEach(b => b.onclick = () => {
    state.duel = [null, null]; pickers[0].set(byId(b.dataset.a)); pickers[1].set(byId(b.dataset.b)); haptic();
  });

  // Системник
  $("#pc-text").addEventListener("input", renderPc);
  moneyInput($("#pc-price"), renderPc);

  // Сборка
  $("#budget-chips").innerHTML = [50000, 80000, 100000, 150000, 200000].map(v => `<button data-v="${v}">${v / 1000}к</button>`).join("");
  $$("#budget-chips button").forEach(b => b.onclick = () => { $("#budget").value = b.dataset.v; haptic(); renderBuild(); });
  $("#budget").addEventListener("input", () => { renderBuild(); });
  $("#budget").addEventListener("change", () => haptic("soft"));
  $$(".seg").forEach(seg => $$("button", seg).forEach(btn => btn.onclick = () => {
    $$("button", seg).forEach(x => x.classList.toggle("on", x === btn));
    seg.classList.toggle("right", btn === $$("button", seg)[1]);
    state[seg.dataset.name] = btn.dataset.v; haptic(); renderBuild();
  }));

  // Заказ
  $("#o-send").onclick = () => {
    const city = $("#o-city").value.trim(), text = $("#o-text").value.trim();
    if (!text && !state.build) { toast("Опиши, что нужно, или собери ПК во вкладке «Сборка»"); return; }
    haptic("heavy");
    sendToBot({ type: "order", city, text, build: state.build ? buildSummary(state.build) : "" });
  };

  $$(".tabs button").forEach(b => b.onclick = () => { haptic(); showScreen(b.dataset.s); });
  const start = new URLSearchParams(location.search).get("tab");
  if (start) showScreen("s-" + start);
}
init();
