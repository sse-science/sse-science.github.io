/* SSE Periodic Table — Interactive Quantum, Subshell Filling & Element Explorer */
(function () {
  "use strict";

  const DATA = window.SSE_PERIODIC_DATA;
  if (!DATA || !Array.isArray(DATA.ELEMENTS)) return;

  const ELEMENTS = DATA.ELEMENTS;
  const ELEMENT_BY_Z = new Map(ELEMENTS.map((e) => [e.z, e]));
  const CATEGORY_MAP = new Map(DATA.CATEGORIES.map((c) => [c.id, c]));

  const SUPERSCRIPTS = {
    "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
    "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹"
  };

  function toSup(num) {
    return String(num)
      .split("")
      .map((ch) => SUPERSCRIPTS[ch] || ch)
      .join("");
  }

  /* ========================================================================
     Quantum Chemistry Engine: Subshells, Hund's Rule, (n, l, ml, ms), Magnetism
     ======================================================================== */
  function computeSubshells(el) {
    let rem = el.z;
    const counts = {};
    for (const sub of DATA.AUFBAU_ORDER) {
      if (rem <= 0) break;
      const take = Math.min(rem, sub.cap);
      counts[sub.label] = take;
      rem -= take;
    }
    if (el.exception) {
      for (const [k, v] of Object.entries(el.exception)) {
        if (v === 0) delete counts[k];
        else counts[k] = v;
      }
    }
    const ordered = [];
    for (const sub of DATA.AUFBAU_ORDER) {
      const cnt = counts[sub.label] || 0;
      if (cnt > 0) {
        ordered.push({ ...sub, count: cnt });
      }
    }
    return ordered;
  }

  /**
   * Generates the exact ordered sequence of all electrons (1..Z) following
   * Aufbau order and Hund's Rule (all spin-up +½ across m_l = -l..+l first,
   * then spin-down -½ across m_l = -l..+l).
   */
  function buildElectronSequence(subshells) {
    const seq = [];
    let index = 0;
    for (const sub of subshells) {
      const numOrbitals = 2 * sub.l + 1;
      // Pass 1: parallel spin-up (+1/2) across m_l = -l to +l
      const upCount = Math.min(sub.count, numOrbitals);
      for (let i = 0; i < upCount; i++) {
        index += 1;
        seq.push({
          electronIndex: index,
          subshell: sub.label,
          n: sub.n,
          l: sub.l,
          lChar: sub.lChar,
          orbitalIndex: i,
          ml: -sub.l + i,
          ms: +0.5
        });
      }
      // Pass 2: paired spin-down (-1/2) across m_l = -l to +l
      const downCount = Math.max(0, sub.count - numOrbitals);
      for (let i = 0; i < downCount; i++) {
        index += 1;
        seq.push({
          electronIndex: index,
          subshell: sub.label,
          n: sub.n,
          l: sub.l,
          lChar: sub.lChar,
          orbitalIndex: i,
          ml: -sub.l + i,
          ms: -0.5
        });
      }
    }
    return seq;
  }

  function computeShells(subshells) {
    const byN = {};
    let maxN = 1;
    for (const s of subshells) {
      byN[s.n] = (byN[s.n] || 0) + s.count;
      if (s.n > maxN) maxN = s.n;
    }
    const out = [];
    for (let n = 1; n <= maxN; n++) {
      out.push(byN[n] || 0);
    }
    return out;
  }

  function formatFullConfig(subshells) {
    return subshells.map((s) => `${s.label}${toSup(s.count)}`).join(" ");
  }

  function formatShorthandConfig(el, subshells) {
    const core = DATA.NOBLE_CORES.find((c) => c.z < el.z);
    if (!core) return formatFullConfig(subshells);
    const coreEl = ELEMENT_BY_Z.get(core.z);
    const coreSubs = computeSubshells(coreEl);
    const coreMap = new Map(coreSubs.map((s) => [s.label, s.count]));
    const outer = [];
    for (const s of subshells) {
      if (coreMap.get(s.label) === s.count) continue;
      outer.push(s);
    }
    // Sort outer subshells by principal n then l for clean IUPAC display
    outer.sort((a, b) => a.n - b.n || a.l - b.l);
    return `[${core.symbol}] ${outer.map((s) => `${s.label}${toSup(s.count)}`).join(" ")}`;
  }

  function computeMagnetism(subshells) {
    let unpaired = 0;
    for (const s of subshells) {
      const orbs = 2 * s.l + 1;
      unpaired += s.count <= orbs ? s.count : 2 * orbs - s.count;
    }
    const mu = Math.sqrt(unpaired * (unpaired + 2));
    return {
      unpaired,
      nature: unpaired > 0 ? "Paramagnetic" : "Diamagnetic",
      mu: mu.toFixed(2)
    };
  }

  function computeValenceCount(el, shells, subshells) {
    if (el.block === "s" || el.block === "p") {
      return shells[shells.length - 1];
    }
    // For d/f blocks, include outer ns + partially filled (n-1)d / (n-2)f
    const maxN = shells.length;
    let count = 0;
    for (const s of subshells) {
      if (s.n === maxN) count += s.count;
      else if (s.n === maxN - 1 && s.l === 2 && s.count < 10) count += s.count;
      else if (s.n === maxN - 2 && s.l === 3 && s.count < 14) count += s.count;
    }
    return count;
  }

  function parseApproxNeutrons(el) {
    const cleaned = String(el.mass).replace(/[()]/g, "");
    const num = parseFloat(cleaned);
    if (Number.isNaN(num)) return "—";
    return Math.max(0, Math.round(num) - el.z);
  }

  function formatTemp(kelvin) {
    if (kelvin === null || kelvin === undefined) return "Unknown";
    const c = (kelvin - 273.15).toFixed(1);
    return `${kelvin} K (${c} °C)`;
  }

  /* ========================================================================
     State & DOM Refs
     ======================================================================== */
  const state = {
    category: null,
    block: "all",
    phase: "all",
    exceptionsOnly: false,
    query: "",
    activeZ: null,
    activeTab: "quantum",
    bohrPaused: false,
    fillCount: 1,
    selectedElectronIdx: null,
    fillTimer: null
  };

  const tableEl = document.getElementById("periodic-table");
  const mobileLegendEl = document.getElementById("mobile-legend");
  const searchInput = document.getElementById("search-input");
  const clearSearchBtn = document.getElementById("clear-search");
  const exceptionsToggleBtn = document.getElementById("exceptions-toggle");
  const resetFiltersBtn = document.getElementById("reset-filters");
  const statusCountEl = document.getElementById("status-count");

  const modalBackdrop = document.getElementById("element-modal");
  const modalCard = document.getElementById("modal-card");
  const btnPrev = document.getElementById("btn-prev");
  const btnNext = document.getElementById("btn-next");
  const btnClose = document.getElementById("btn-close");
  const bohrStage = document.getElementById("bohr-stage");
  const bohrToggleBtn = document.getElementById("bohr-toggle");
  const fillSlider = document.getElementById("fill-slider");
  const fillCountLabel = document.getElementById("fill-count-label");
  const fillPlayBtn = document.getElementById("fill-play");
  const fillResetBtn = document.getElementById("fill-reset");
  const orbitalDiagram = document.getElementById("orbital-diagram");
  const tempSlider = document.getElementById("temp-slider");
  const tempReadout = document.getElementById("temp-readout");
  const tempPhaseBadge = document.getElementById("temp-phase-badge");

  /* ========================================================================
     Render Periodic Table & Category Legend
     ======================================================================== */
  const elementBtns = new Map();
  let legendButtons = [];
  let placeholderEls = [];

  function renderTable() {
    const frag = document.createDocumentFragment();

    // 1. Inline category legend inside top gap (row 1, cols 3–17)
    const keyDiv = document.createElement("div");
    keyDiv.className = "key";
    const keyRow = document.createElement("div");
    keyRow.className = "key-row";
    for (const cat of DATA.CATEGORIES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `key-btn ${cat.id}`;
      btn.dataset.cat = cat.id;
      btn.textContent = cat.label;
      btn.addEventListener("click", () => toggleCategory(cat.id));
      keyRow.appendChild(btn);
      legendButtons.push(btn);
    }
    keyDiv.appendChild(keyRow);
    frag.appendChild(keyDiv);

    // Mobile legend
    const mFrag = document.createDocumentFragment();
    for (const cat of DATA.CATEGORIES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `key-btn ${cat.id}`;
      btn.dataset.cat = cat.id;
      btn.textContent = cat.label;
      btn.addEventListener("click", () => toggleCategory(cat.id));
      mFrag.appendChild(btn);
      legendButtons.push(btn);
    }
    mobileLegendEl.appendChild(mFrag);

    // 2. All 118 Element Tiles
    for (const el of ELEMENTS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `element ${el.category} c${el.col} r${el.row}`;
      btn.dataset.z = String(el.z);
      btn.title = `${el.z} ${el.name} (${el.symbol}) — Click for subshells, quantum numbers & discovery`;

      btn.innerHTML = `
        <div class="square">
          <div class="atomic-number">${el.z}</div>
          <div class="block-tag">${el.block}</div>
          <div class="label">
            <div class="symbol">${el.symbol}</div>
            <div class="name">${el.name}</div>
          </div>
          <div class="atomic-mass">${el.mass}</div>
          ${el.exception ? '<div class="ex-dot" title="Aufbau Exception">★</div>' : ""}
        </div>
      `;

      btn.addEventListener("click", () => openModal(el.z));
      frag.appendChild(btn);
      elementBtns.set(el.z, btn);
    }

    // 3. Lanthanoid & Actinoid Placeholders + Connector Gap
    const lanPh = document.createElement("div");
    lanPh.className = "placeholder lanthanoid c3 r6";
    lanPh.dataset.cat = "lanthanoid";
    lanPh.innerHTML = '<div class="square">57–71</div>';
    lanPh.title = "Filter Lanthanoids (57–71)";
    lanPh.addEventListener("click", () => toggleCategory("lanthanoid"));
    frag.appendChild(lanPh);
    placeholderEls.push(lanPh);

    const actPh = document.createElement("div");
    actPh.className = "placeholder actinoid c3 r7";
    actPh.dataset.cat = "actinoid";
    actPh.innerHTML = '<div class="square">89–103</div>';
    actPh.title = "Filter Actinoids (89–103)";
    actPh.addEventListener("click", () => toggleCategory("actinoid"));
    frag.appendChild(actPh);
    placeholderEls.push(actPh);

    const gapDiv = document.createElement("div");
    gapDiv.className = "gap c3 r8";
    frag.appendChild(gapDiv);

    tableEl.appendChild(frag);
  }

  /* ========================================================================
     Filtering & Search
     ======================================================================== */
  function toggleCategory(catId) {
    state.category = state.category === catId ? null : catId;
    applyFilters();
  }

  function applyFilters() {
    const q = state.query.trim().toLowerCase();
    let visibleCount = 0;

    for (const el of ELEMENTS) {
      const btn = elementBtns.get(el.z);
      if (!btn) continue;

      let match = true;
      if (state.category && el.category !== state.category) match = false;
      if (state.block !== "all" && el.block !== state.block) match = false;
      if (state.phase !== "all" && el.phase !== state.phase) match = false;
      if (state.exceptionsOnly && !el.exception) match = false;

      if (match && q) {
        const hay = `${el.z} ${el.symbol} ${el.name} ${el.category} ${el.block}-block ${el.whereDiscovered} ${el.foundIn} ${el.discoveredBy} ${el.uses}`.toLowerCase();
        if (!hay.includes(q)) match = false;
      }

      btn.classList.toggle("dimmed", !match);
      if (match) visibleCount += 1;
    }

    for (const btn of legendButtons) {
      const isAct = state.category === btn.dataset.cat;
      btn.classList.toggle("active", isAct);
      btn.classList.toggle("dimmed", Boolean(state.category && !isAct));
    }

    for (const ph of placeholderEls) {
      const dim = Boolean(
        (state.category && state.category !== ph.dataset.cat) ||
        (state.block !== "all" && state.block !== "f") ||
        state.phase === "Gas" ||
        state.phase === "Liquid"
      );
      ph.classList.toggle("dimmed", dim);
    }

    const hasAnyFilter = Boolean(
      state.category || state.block !== "all" || state.phase !== "all" || state.exceptionsOnly || q
    );
    resetFiltersBtn.hidden = !hasAnyFilter;
    clearSearchBtn.hidden = !q;
    statusCountEl.textContent = `Showing ${visibleCount} of ${ELEMENTS.length} elements`;
  }

  /* ========================================================================
     Modal Rendering: Bohr Model, Orbitals, Quantum Numbers, Discovery, Props
     ======================================================================== */
  let currentSubshells = [];
  let currentElectrons = [];

  function stopFillAnimation() {
    if (state.fillTimer) {
      window.clearInterval(state.fillTimer);
      state.fillTimer = null;
    }
    fillPlayBtn.textContent = "▶ Play Filling";
  }

  function openModal(z) {
    const el = ELEMENT_BY_Z.get(z);
    if (!el) return;

    stopFillAnimation();
    state.activeZ = z;
    currentSubshells = computeSubshells(el);
    currentElectrons = buildElectronSequence(currentSubshells);
    state.fillCount = el.z;
    state.selectedElectronIdx = el.z;

    const catObj = CATEGORY_MAP.get(el.category) || { label: el.category, color: "#759fff" };
    modalCard.style.setProperty("--el-color", catObj.color);

    // Header
    document.getElementById("modal-z").textContent = el.z;
    document.getElementById("modal-block").textContent = `${el.block}-block`;
    document.getElementById("modal-symbol").textContent = el.symbol;
    document.getElementById("modal-mass").textContent = el.mass;
    document.getElementById("modal-el-name").textContent = el.name;
    document.getElementById("modal-exception-pill").hidden = !el.exception;

    const groupTxt = el.group ? `Group ${el.group}` : (el.row === 9 ? "Lanthanide Series" : "Actinide Series");
    document.getElementById("modal-subtitle").textContent =
      `${catObj.label} · Period ${el.period} · ${groupTxt} · ${el.block}-block`;

    const shells = computeShells(currentSubshells);
    const mag = computeMagnetism(currentSubshells);
    const valence = computeValenceCount(el, shells, currentSubshells);

    document.getElementById("modal-badges").innerHTML = `
      <span class="badge-pill badge-accent">${el.phase === "Unknown" ? "Synthetic / Predicted" : el.phase + " at 298 K"}</span>
      <span class="badge-pill">${mag.nature}</span>
      <span class="badge-pill">Discovered: ${el.year}</span>
      <span class="badge-pill">Oxidation: ${el.ox}</span>
    `;

    btnPrev.disabled = z <= 1;
    btnNext.disabled = z >= 118;

    // Tab 1: Bohr Model
    renderBohrModel(el, shells);

    // Tab 1: Config
    document.getElementById("valence-tag").textContent = `Valence e⁻: ${valence}`;
    document.getElementById("config-short").textContent = formatShorthandConfig(el, currentSubshells);
    document.getElementById("config-full").textContent = formatFullConfig(currentSubshells);

    const exBox = document.getElementById("exception-callout");
    if (el.exception && el.exceptionNote) {
      exBox.hidden = false;
      exBox.innerHTML = `<strong>★ Aufbau Exception:</strong> ${el.exceptionNote}`;
    } else {
      exBox.hidden = true;
    }

    // Tab 1: Slider & Orbital Diagram
    fillSlider.min = "1";
    fillSlider.max = String(el.z);
    fillSlider.value = String(el.z);
    renderOrbitalDiagram();

    // Magnetism Strip
    const neutrons = parseApproxNeutrons(el);
    document.getElementById("magnetism-strip").innerHTML = `
      <span class="mag-pill">Protons: <strong>${el.z}</strong></span>
      <span class="mag-pill">Neutrons (≈): <strong>${neutrons}</strong></span>
      <span class="mag-pill">Electrons: <strong>${el.z}</strong></span>
      <span class="mag-pill">Unpaired e⁻ (u): <strong>${mag.unpaired}</strong></span>
      <span class="mag-pill">Nature: <strong>${mag.nature}</strong></span>
      <span class="mag-pill">μ = √[u(u+2)]: <strong>${mag.mu} BM</strong></span>
    `;

    // Tab 2: Discovery & Where Found
    document.getElementById("disc-by").textContent = el.discoveredBy;
    document.getElementById("disc-year").textContent = el.year;
    document.getElementById("disc-where").textContent = el.whereDiscovered;
    document.getElementById("disc-etymology").textContent = el.etymology;
    document.getElementById("disc-found-in").textContent = el.foundIn;
    document.getElementById("disc-appearance").textContent = el.appearance;
    document.getElementById("disc-fact").textContent = el.fact;

    const usesEl = document.getElementById("disc-uses");
    usesEl.innerHTML = el.uses
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean)
      .map((u) => `<span class="use-tag">${u}</span>`)
      .join("");

    // Tab 3: Physical & Atomic Properties
    document.getElementById("prop-z").textContent = el.z;
    document.getElementById("prop-mass").textContent = `${el.mass} u`;
    document.getElementById("prop-pne").textContent = `${el.z} p⁺ · ${neutrons} n⁰ · ${el.z} e⁻`;
    document.getElementById("prop-pgb").textContent = `Period ${el.period} · ${groupTxt} · ${el.block}-block`;
    document.getElementById("prop-en").textContent = el.en !== null ? `${el.en} (Pauling)` : "N/A";
    document.getElementById("prop-ie").textContent = el.ie !== null ? `${el.ie} kJ/mol` : "Unknown";
    document.getElementById("prop-radius").textContent = el.radius !== null ? `${el.radius} pm` : "Unknown";
    document.getElementById("prop-ox").textContent = el.ox;
    document.getElementById("prop-phase").textContent = el.phase === "Unknown" ? "Unknown / Synthetic" : el.phase;
    document.getElementById("prop-melt").textContent = formatTemp(el.meltK);
    document.getElementById("prop-boil").textContent = formatTemp(el.boilK);
    document.getElementById("prop-density").textContent = el.density;
    document.getElementById("prop-mag").textContent = `${mag.nature} (${mag.unpaired} unpaired e⁻)`;
    document.getElementById("prop-mu").textContent = `${mag.mu} BM`;
    document.getElementById("prop-shells").textContent = shells
      .map((cnt, idx) => `${DATA.SHELL_NAMES[idx]}:${cnt}`)
      .join(" · ");

    // Reset Temperature Simulator to 298 K
    tempSlider.value = "298";
    updateTempSimulator(el, 298);

    modalBackdrop.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeModal() {
    stopFillAnimation();
    modalBackdrop.hidden = true;
    document.body.style.overflow = "";
    state.activeZ = null;
  }

  function renderBohrModel(el, shells) {
    bohrStage.innerHTML = "";
    bohrStage.classList.toggle("paused", state.bohrPaused);
    bohrToggleBtn.textContent = state.bohrPaused ? "Play" : "Pause";

    const nucleus = document.createElement("div");
    nucleus.className = "bohr-nucleus";
    nucleus.textContent = el.symbol;
    bohrStage.appendChild(nucleus);

    const count = shells.length;
    const minDiam = 60;
    const maxDiam = 212;
    const step = count > 1 ? (maxDiam - minDiam) / (count - 1) : 0;

    shells.forEach((eCount, idx) => {
      const diam = count === 1 ? 130 : minDiam + idx * step;
      const ring = document.createElement("div");
      ring.className = "bohr-ring";
      ring.style.width = `${diam}px`;
      ring.style.height = `${diam}px`;
      ring.style.animationDuration = `${6 + idx * 4.5}s`;
      ring.style.animationDirection = idx % 2 === 0 ? "normal" : "reverse";

      for (let i = 0; i < eCount; i++) {
        const arm = document.createElement("div");
        arm.className = "bohr-electron-arm";
        arm.style.transform = `rotate(${(360 / eCount) * i}deg)`;
        const dot = document.createElement("div");
        dot.className = "bohr-electron-dot";
        arm.appendChild(dot);
        ring.appendChild(arm);
      }

      bohrStage.appendChild(ring);
    });

    const chipsEl = document.getElementById("shell-chips");
    chipsEl.innerHTML = shells
      .map((cnt, idx) => `<span class="shell-chip">${DATA.SHELL_NAMES[idx]}: <span>${cnt}</span></span>`)
      .join("");
  }

  function renderOrbitalDiagram() {
    const el = ELEMENT_BY_Z.get(state.activeZ);
    if (!el) return;

    const filledCount = Math.max(1, Math.min(state.fillCount, el.z));
    fillCountLabel.textContent = `${filledCount} / ${el.z}`;
    fillSlider.value = String(filledCount);

    const activeSlice = currentElectrons.slice(0, filledCount);
    const lastElectron = activeSlice[activeSlice.length - 1];

    if (!state.selectedElectronIdx || state.selectedElectronIdx > filledCount) {
      state.selectedElectronIdx = filledCount;
    }
    const inspectedElectron =
      activeSlice[state.selectedElectronIdx - 1] || lastElectron;

    // Group activeSlice by subshell + orbitalIndex
    const cellMap = new Map();
    for (const e of activeSlice) {
      const key = `${e.subshell}:${e.orbitalIndex}`;
      if (!cellMap.has(key)) cellMap.set(key, []);
      cellMap.get(key).push(e);
    }

    orbitalDiagram.innerHTML = "";
    const frag = document.createDocumentFragment();

    for (const sub of currentSubshells) {
      const subFilled = activeSlice.filter((e) => e.subshell === sub.label).length;
      const grp = document.createElement("div");
      grp.className =
        "subshell-group" +
        (lastElectron && lastElectron.subshell === sub.label ? " is-active-subshell" : "");

      const title = document.createElement("div");
      title.className = "subshell-title";
      title.innerHTML = `${sub.label}<sup>${subFilled}</sup>`;
      grp.appendChild(title);

      const boxesWrap = document.createElement("div");
      boxesWrap.className = "orbital-boxes";

      const numOrbs = 2 * sub.l + 1;
      for (let i = 0; i < numOrbs; i++) {
        const ml = -sub.l + i;
        const mlStr = ml > 0 ? `+${ml}` : String(ml);
        const electronsInBox = cellMap.get(`${sub.label}:${i}`) || [];

        const cell = document.createElement("div");
        cell.className = "orbital-cell";

        const box = document.createElement("button");
        box.type = "button";
        box.className = "orbital-box";

        const hasSelected = electronsInBox.some(
          (e) => e.electronIndex === inspectedElectron.electronIndex
        );
        const hasLast = electronsInBox.some(
          (e) => e.electronIndex === lastElectron.electronIndex
        );
        if (hasSelected) box.classList.add("selected");
        if (hasLast) box.classList.add("is-last");

        if (electronsInBox.length === 0) {
          box.innerHTML = '<span style="opacity:0.2;font-size:11px">·</span>';
          box.title = `${sub.label} orbital (m_l = ${mlStr}) — Empty`;
        } else {
          box.innerHTML = electronsInBox
            .map((e) =>
              e.ms > 0
                ? '<span class="spin-up">↑</span>'
                : '<span class="spin-down">↓</span>'
            )
            .join("");
          box.title = `${sub.label} (n=${sub.n}, l=${sub.l}, m_l=${mlStr}) — Click to inspect quantum numbers`;
          box.addEventListener("click", () => {
            // Cycle between spin-up and spin-down if box has 2 electrons
            if (
              electronsInBox.length === 2 &&
              state.selectedElectronIdx === electronsInBox[1].electronIndex
            ) {
              state.selectedElectronIdx = electronsInBox[0].electronIndex;
            } else {
              state.selectedElectronIdx =
                electronsInBox[electronsInBox.length - 1].electronIndex;
            }
            renderOrbitalDiagram();
          });
        }

        const mlEl = document.createElement("span");
        mlEl.className = "ml-label";
        mlEl.textContent = mlStr;

        cell.appendChild(box);
        cell.appendChild(mlEl);
        boxesWrap.appendChild(cell);
      }

      grp.appendChild(boxesWrap);
      frag.appendChild(grp);
    }

    orbitalDiagram.appendChild(frag);
    renderQuantumNumbers(inspectedElectron, filledCount);
  }

  function renderQuantumNumbers(e, filledCount) {
    const shellLetter = DATA.SHELL_NAMES[e.n - 1] || `n=${e.n}`;
    const lInfo = DATA.L_SHAPES[e.l] || { letter: e.lChar, name: "Orbital" };
    const mlText = e.ml > 0 ? `+${e.ml}` : String(e.ml);
    const mlRange = e.l === 0 ? "0" : `-${e.l} … +${e.l}`;
    const msText = e.ms > 0 ? "+½ ↑" : "-½ ↓";
    const msDesc = e.ms > 0 ? "Spin Up (+½)" : "Spin Down (-½)";
    const isLast = e.electronIndex === filledCount;

    document.getElementById("qn-electron-tag").textContent =
      `${isLast ? "Last e⁻" : "Selected e⁻"} (#${e.electronIndex} in ${e.subshell})`;
    document.getElementById("qn-n").textContent = e.n;
    document.getElementById("qn-n-desc").textContent = `Principal · ${shellLetter} shell`;
    document.getElementById("qn-l").textContent = e.l;
    document.getElementById("qn-l-desc").textContent = `${lInfo.letter}-subshell · ${lInfo.name}`;
    document.getElementById("qn-m").textContent = mlText;
    document.getElementById("qn-m-desc").textContent = `Magnetic · range ${mlRange}`;
    document.getElementById("qn-s").textContent = msText;
    document.getElementById("qn-s-desc").textContent = msDesc;
  }

  function updateTempSimulator(el, kelvin) {
    const c = Math.round(kelvin - 273.15);
    tempReadout.textContent = `${kelvin} K (${c} °C)`;
    let phase = "Unknown";
    if (el.meltK !== null && el.boilK !== null) {
      if (kelvin < el.meltK) phase = "Solid";
      else if (kelvin < el.boilK) phase = "Liquid";
      else phase = "Gas";
    } else if (el.meltK !== null) {
      phase = kelvin < el.meltK ? "Solid" : "Liquid / Gas";
    } else {
      phase = el.phase === "Unknown" ? "Predicted / Unknown" : el.phase;
    }
    tempPhaseBadge.textContent = phase;
  }

  /* ========================================================================
     Event Listeners
     ======================================================================== */
  searchInput.addEventListener("input", (e) => {
    state.query = e.target.value;
    applyFilters();
  });

  clearSearchBtn.addEventListener("click", () => {
    state.query = "";
    searchInput.value = "";
    applyFilters();
  });

  document.querySelectorAll("[data-block]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.block = btn.dataset.block;
      document.querySelectorAll("[data-block]").forEach((b) => b.classList.toggle("active", b === btn));
      applyFilters();
    });
  });

  document.querySelectorAll("[data-phase]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.phase = btn.dataset.phase;
      document.querySelectorAll("[data-phase]").forEach((b) => b.classList.toggle("active", b === btn));
      applyFilters();
    });
  });

  exceptionsToggleBtn.addEventListener("click", () => {
    state.exceptionsOnly = !state.exceptionsOnly;
    exceptionsToggleBtn.classList.toggle("active", state.exceptionsOnly);
    applyFilters();
  });

  resetFiltersBtn.addEventListener("click", () => {
    state.category = null;
    state.block = "all";
    state.phase = "all";
    state.exceptionsOnly = false;
    state.query = "";
    searchInput.value = "";
    exceptionsToggleBtn.classList.remove("active");
    document.querySelectorAll("[data-block]").forEach((b) => b.classList.toggle("active", b.dataset.block === "all"));
    document.querySelectorAll("[data-phase]").forEach((b) => b.classList.toggle("active", b.dataset.phase === "all"));
    applyFilters();
  });

  // Modal Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      state.activeTab = target;
      document.querySelectorAll(".tab-btn").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll(".tab-panel").forEach((p) => {
        p.classList.toggle("active", p.id === `tab-${target}`);
      });
    });
  });

  // Modal Navigation
  btnClose.addEventListener("click", closeModal);
  modalBackdrop.addEventListener("click", (e) => {
    if (e.target === modalBackdrop) closeModal();
  });
  btnPrev.addEventListener("click", () => {
    if (state.activeZ && state.activeZ > 1) openModal(state.activeZ - 1);
  });
  btnNext.addEventListener("click", () => {
    if (state.activeZ && state.activeZ < 118) openModal(state.activeZ + 1);
  });

  document.addEventListener("keydown", (e) => {
    if (modalBackdrop.hidden) return;
    if (e.key === "Escape") closeModal();
    else if (e.key === "ArrowLeft" && state.activeZ > 1) openModal(state.activeZ - 1);
    else if (e.key === "ArrowRight" && state.activeZ < 118) openModal(state.activeZ + 1);
  });

  // Bohr Pause/Play
  bohrToggleBtn.addEventListener("click", () => {
    state.bohrPaused = !state.bohrPaused;
    bohrStage.classList.toggle("paused", state.bohrPaused);
    bohrToggleBtn.textContent = state.bohrPaused ? "Play" : "Pause";
  });

  // Orbital Step-by-Step Filling Controls
  fillSlider.addEventListener("input", () => {
    stopFillAnimation();
    state.fillCount = Number(fillSlider.value);
    state.selectedElectronIdx = state.fillCount;
    renderOrbitalDiagram();
  });

  fillResetBtn.addEventListener("click", () => {
    if (!state.activeZ) return;
    stopFillAnimation();
    state.fillCount = state.activeZ;
    state.selectedElectronIdx = state.activeZ;
    renderOrbitalDiagram();
  });

  fillPlayBtn.addEventListener("click", () => {
    if (!state.activeZ) return;
    if (state.fillTimer) {
      stopFillAnimation();
      return;
    }
    if (state.fillCount >= state.activeZ) {
      state.fillCount = 1;
      state.selectedElectronIdx = 1;
      renderOrbitalDiagram();
    }
    fillPlayBtn.textContent = "⏸ Pause";
    const speedMs = state.activeZ > 54 ? 95 : state.activeZ > 20 ? 150 : 260;
    state.fillTimer = window.setInterval(() => {
      if (!state.activeZ || state.fillCount >= state.activeZ) {
        stopFillAnimation();
        return;
      }
      state.fillCount += 1;
      state.selectedElectronIdx = state.fillCount;
      renderOrbitalDiagram();
    }, speedMs);
  });

  // Temperature Simulator Controls
  tempSlider.addEventListener("input", () => {
    const el = ELEMENT_BY_Z.get(state.activeZ);
    if (el) updateTempSimulator(el, Number(tempSlider.value));
  });

  document.querySelectorAll("[data-temp]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = Number(btn.dataset.temp);
      tempSlider.value = String(k);
      const el = ELEMENT_BY_Z.get(state.activeZ);
      if (el) updateTempSimulator(el, k);
    });
  });

  // Initialize
  renderTable();
  applyFilters();
})();
