(function (App) {
  const {
    DEFAULT_MIN_WAGE,
    formatWithComma,
    getCleanNumber,
    readNumber,
    loadRawSettings,
    saveRawSettings,
  } = App.storage;

  // localStorage 자동 저장 대상 (시급 제외)
  const SETTING_IDS = [
    "timeUnit",
    "stdStart",
    "lunchBreak",
    "dinnerBreak",
    "dinnerCut",
    "otRate",
    "holRate",
    "holOtRate",
    "nightAddRate",
    "nonTaxable",
    "dependents",
    "manualIncomeTax",
  ];

  // 현재 설정값 읽기 (logic.js 계산 엔진에서 참조)
  function getSettings() {
    return {
      hourlyWage: getCleanNumber(
        document.getElementById("hourlyWage")?.value || DEFAULT_MIN_WAGE,
      ),
      timeUnit: readNumber("timeUnit", 1),
      stdStart: document.getElementById("stdStart")?.value || "08:30",
      lunchBreak: readNumber("lunchBreak", 1),
      dinnerBreak: readNumber("dinnerBreak", 0.5),
      dinnerCut: document.getElementById("dinnerCut")?.value || "18:00",
      otRate: readNumber("otRate", 1.5),
      holRate: readNumber("holRate", 1.5),
      holOtRate: readNumber("holOtRate", 2.0),
      nightAddRate: readNumber("nightAddRate", 0.5),
      nonTaxable: readNumber("nonTaxable", 0),
      dependents: readNumber("dependents", 1),
      manualIncomeTax: readNumber("manualIncomeTax", 0),
    };
  }

  // 상단 부제목 및 명세서 배수 문구를 현재 설정값과 동기화
  function syncSettingLabels() {
    const s = getSettings();

    const subtitleEl = document.getElementById("headerSubtitle");
    if (subtitleEl) {
      const unitText =
        s.timeUnit === 1 ? "1분 단위 계산" : `${s.timeUnit}분 단위 절사`;
      subtitleEl.textContent = `${unitText} · 휴게시간 자동 차감 · 4대보험 / 3.3% 명세서`;
    }

    const updateRateHint = (id, rate, isAdditive = false) => {
      const el = document.getElementById(id);
      if (!el) return;
      const numText = Number.isInteger(rate) ? rate.toFixed(1) : String(rate);
      const formatted = isAdditive ? `+${numText}` : numText;
      el.textContent = el.textContent.replace(
        /×\s*\+?[\d.]+배/,
        `× ${formatted}배`,
      );
    };

    updateRateHint("lblOtHours", s.otRate, false);
    updateRateHint("lblHolHours", s.holRate, false);
    updateRateHint("lblHolOtHours", s.holOtRate, false);
    updateRateHint("lblNightAddHours", s.nightAddRate, true);

    const toggleTaxBtn = document.getElementById("toggleManualTaxBtn");
    if (toggleTaxBtn) {
      const hasManual = s.manualIncomeTax > 0;
      toggleTaxBtn.textContent = hasManual ? "직접 수정 중" : "직접 수정";
      toggleTaxBtn.classList.toggle("active", hasManual);
    }
  }

  function loadSettings() {
    const saved = loadRawSettings();
    if (!saved) return;
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el && saved[id] !== undefined) {
        el.value = saved[id];
      }
    });
  }

  function saveSettings() {
    const data = {};
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) data[id] = el.value;
    });
    saveRawSettings(data);
    syncSettingLabels();
    window.dispatchEvent(
      new CustomEvent("settingsUpdated", { detail: getSettings() }),
    );
  }

  function init() {
    // 공제 내역 - 근로소득세 직접 수정 토글
    const toggleManualTaxBtn = document.getElementById("toggleManualTaxBtn");
    const manualTaxBox = document.getElementById("manualTaxBox");
    const manualIncomeTaxInput = document.getElementById("manualIncomeTax");
    if (toggleManualTaxBtn && manualTaxBox) {
      toggleManualTaxBtn.addEventListener("click", () => {
        const isHidden = manualTaxBox.classList.toggle("hidden");
        if (!isHidden && manualIncomeTaxInput) {
          manualIncomeTaxInput.focus();
        }
      });
    }

    // 기본 시급: 새로고침 시 DEFAULT_MIN_WAGE로 초기화 + 실시간 천 단위 콤마
    const wageInput = document.getElementById("hourlyWage");
    if (wageInput) {
      wageInput.value = DEFAULT_MIN_WAGE;
      wageInput.addEventListener("input", (e) => {
        e.target.value = formatWithComma(e.target.value);
        window.dispatchEvent(
          new CustomEvent("settingsUpdated", { detail: getSettings() }),
        );
      });
    }

    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("change", saveSettings);
    });

    loadSettings();
    syncSettingLabels();
  }

  App.settings = {
    init,
    getSettings,
    syncSettingLabels,
    loadSettings,
    saveSettings,
  };
})((window.PayrollApp = window.PayrollApp || {}));
