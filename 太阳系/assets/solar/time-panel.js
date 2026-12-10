/* ============================================================
   时间面板

   面板只负责「把用户意图翻译成 simTime」：现在、日期选择、时区、步进、
   儒略日、复制链接。位置信息已移除；天体运行由 hud 的统一时间轴驱动，
   不需要观测地参数。
   ============================================================ */
import { Q, qZone } from "./config.js";
import {
  utcMsToTTDays, ttDaysToUtcMs, ttDaysToJD, jdToTTDays,
  civilParts, civilToUtcMs, toLocalInput, parseLocalInput,
  formatOffset, zoneOffsetMinutes, deltaTSeconds, accuracyNote,
  MODEL_MIN_YEAR, MODEL_MAX_YEAR,
} from "./ephemeris-time.js";

const STEP_MS = { hour: 3600000, minute: 60000, second: 1000 };

const p2 = (n) => String(n).padStart(2, "0");
const setText = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };

export function createTimePanel({ hud }) {
  const $ = (id) => document.getElementById(id);
  const panel = $("tp");
  const toggleBtn = $("timeToggle");
  const inputEl = $("tpInput");
  const dateBtn = $("tpDateBtn");
  const dateText = $("tpDateText");
  const zoneSel = $("tpZone");
  const unitSel = $("tpUnit");
  const jdEl = $("tpJD");
  const noteEl = $("tpNote");
  const copyBtn = $("tpCopy");

  /* ---------- 时区 ----------
     缺省跟随系统时钟（页面一开就与手表一致）。固定偏移让任意历史历元都能
     复现，不受收件人时区数据库影响；也保留 ?zone= 传进来的 IANA 名。 */
  let zoneMode = "system";
  if (qZone !== null) {
    if (typeof qZone === "string") zoneMode = qZone;
    else zoneMode = String(qZone);
  }

  function buildZoneOptions() {
    zoneSel.replaceChildren();
    const values = [];
    const add = (value, label) => {
      const o = document.createElement("option");
      o.value = value; o.textContent = label;
      zoneSel.appendChild(o);
      values.push(value);
      return o;
    };
    add("system", "系统本地");
    for (let m = -720; m <= 840; m += 60) add(String(m), formatOffset(m));
    // ?zone= 传进来的 IANA 名补一项，否则链接复现不出原时区
    if (typeof qZone === "string" && zoneMode === qZone) add(qZone, qZone);
    if (!values.includes(zoneMode)) zoneMode = "system";
    zoneSel.value = zoneMode;
  }

  function resolveZone() {
    if (zoneMode === "system") return null;
    if (zoneMode === qZone && typeof qZone === "string") return qZone;
    return Number(zoneMode);
  }

  function applyZone() {
    hud.setZone(resolveZone());
    zoneSel.value = zoneMode;
    refresh();
  }

  buildZoneOptions();
  hud.setZone(resolveZone());

  /* ---------- 开合 ---------- */
  let panelOpen = false;
  function setPanelOpen(next) {
    panelOpen = next;
    panel.classList.toggle("on", next);
    toggleBtn.classList.toggle("on", next);
    toggleBtn.textContent = next ? "时间 ▾" : "时间 ▸";
    toggleBtn.setAttribute("aria-expanded", String(next));
    if (next) refresh();
  }
  toggleBtn.addEventListener("click", (e) => { e.stopPropagation(); setPanelOpen(!panelOpen); });

  // 「现在」由 hud 推进时间轴，这里只把面板读数立刻跟上，不等 4Hz 轮询
  $("tpNow").addEventListener("click", (e) => { e.stopPropagation(); refresh(); });

  /* ---------- 输入时间 ---------- */
  function jumpToMs(ms) {
    if (!Number.isFinite(ms)) return;
    hud.jumpTo(utcMsToTTDays(ms));
    refresh();
  }
  function applyInput() {
    const parts = parseLocalInput(inputEl.value);
    if (!parts) { refresh(); return; }   // 非法输入退回当前历元的显示
    jumpToMs(civilToUtcMs(parts, resolveZone()));
  }
  inputEl.addEventListener("change", applyInput);

  /* 日期入口：点击拉起系统日期选择框。
     showPicker() 需要用户手势内调用，且控件不能 display:none；
     个别环境（无头浏览器、老版本 Safari）不支持时退回 focus()，
     让用户仍能直接键盘输入。 */
  function openDatePicker() {
    if (typeof inputEl.showPicker === "function") {
      try { inputEl.showPicker(); return; } catch (_) { /* 落到下面的兜底 */ }
    }
    inputEl.focus();
  }
  dateBtn.addEventListener("click", (e) => { e.stopPropagation(); openDatePicker(); });
  // 原生控件的 change 事件在选完后触发；键盘直接输入时 Enter 确认
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); applyInput(); inputEl.blur(); }
  });

  jdEl.addEventListener("change", () => {
    const jd = parseFloat(jdEl.value);
    if (Number.isFinite(jd)) jumpToMs(ttDaysToUtcMs(jdToTTDays(jd)));
    else refresh();
  });

  zoneSel.addEventListener("change", () => { zoneMode = zoneSel.value; applyZone(); });

  /* ---------- 步进 ---------- */
  // 年/月/日按民用日历走：保持当地钟点不变，跨夏令时也不会错一小时；
  // 时/分/秒按绝对时长走，就是物理上的 3600/60/1 秒。
  function step(sign) {
    const ms = hud.getUtcMs();
    const zone = resolveZone();
    const unit = unitSel.value;
    if (STEP_MS[unit]) { jumpToMs(ms + sign * STEP_MS[unit]); return; }
    const c = civilParts(ms, zone);
    if (unit === "year") c.year += sign;
    else if (unit === "month") {
      c.month += sign;
      // 1 月 31 日 + 1 月应是 2 月 28/29 日，而不是溢出到 3 月
      c.day = Math.min(c.day, new Date(Date.UTC(c.year, c.month, 0)).getUTCDate());
    } else c.day += sign;
    jumpToMs(civilToUtcMs(c, zone));
  }
  $("tpMinus").addEventListener("click", (e) => { e.stopPropagation(); step(-1); });
  $("tpPlus").addEventListener("click", (e) => { e.stopPropagation(); step(1); });

  /* ---------- 复制状态链接 ---------- */
  let copyTimer = 0;
  copyBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    const ms = hud.getUtcMs();
    const zone = resolveZone();
    const url = new URL(location.href);
    url.searchParams.delete("t");
    url.searchParams.delete("jd");
    // 位置信息已移除：链接不再带 lat/lon，旧链接里的参数也清掉
    url.searchParams.delete("lat");
    url.searchParams.delete("lon");
    url.searchParams.set("date", toLocalInput(ms, zone));
    // 收件人的系统时区可能不同，链接里必须写死偏移才能复现同一瞬间
    url.searchParams.set("zone", String(zoneOffsetMinutes(ms, zone)));
    let ok = false;
    try { await navigator.clipboard.writeText(url.toString()); ok = true; } catch (_) {}
    setText(copyBtn, ok ? "已复制" : "复制失败");
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => setText(copyBtn, "复制状态链接"), 1600);
  });

  /* ---------- 读数 ---------- */
  function refresh() {
    const days = hud.getSimTime();
    const ms = hud.getUtcMs();
    const zone = resolveZone();

    // 原生控件始终跟住当前历元（showPicker 拉起时要显示的就是当前值）
    {
      // 浏览器会把 :00 秒截掉，直接比字符串会导致每次刷新都重写控件
      const cur = parseLocalInput(inputEl.value);
      const curMs = cur ? civilToUtcMs(cur, zone) : NaN;
      if (!(Math.abs(curMs - ms) < 1000)) inputEl.value = toLocalInput(ms, zone);
    }
    if (document.activeElement !== jdEl) {
      const v = ttDaysToJD(days).toFixed(6);
      if (jdEl.value !== v) jdEl.value = v;
    }

    // 按钮上显示人类可读的当前历元
    const c = civilParts(ms, zone);
    setText(dateText,
      `${String(c.year).padStart(4, "0")}-${p2(c.month)}-${p2(c.day)}`
      + ` ${p2(c.hour)}:${p2(c.minute)}:${p2(c.second)}`);

    const note = accuracyNote(ms);
    setText(noteEl, note.level === "out"
      ? `超出 ${MODEL_MIN_YEAR}–${MODEL_MAX_YEAR} · 位置仅供参考`
      : `ΔT ${deltaTSeconds(ms).toFixed(3)} s · 适用 ${MODEL_MIN_YEAR}–${MODEL_MAX_YEAR}`);
    noteEl.classList.toggle("warn", note.level === "out");
  }

  // 每帧调用，内部限到 4Hz：面板收起时完全不跑；
  // 重新打开由 setPanelOpen 立即 refresh 一次。
  let acc = 0;
  function tick(dt) {
    if (!panelOpen) return;
    acc += dt;
    if (acc < 0.25) return;
    acc = 0;
    refresh();
  }

  setPanelOpen(Q.get("time") === "1");
  refresh();

  return { tick, refresh, setPanelOpen };
}