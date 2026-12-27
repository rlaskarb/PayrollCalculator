/**
 * ============================================================================
 * 출퇴근 월급계산기 - 근무·급여 기준 설정 관리 (settings.js)
 * ----------------------------------------------------------------------------
 * - 기본 시급 포함 모든 설정값을 로컬(비로그인) 또는 Supabase(로그인)에 자동 저장
 * - 기본 시급 / 비과세 수당 천 단위 콤마 실시간 적용
 * - 입력 시 즉시 재계산 + 디바운스(0.4초) 자동 저장으로 DB 중복 호출 방지
 * ============================================================================
 */
(function (App) {
  const {
    DEFAULT_MIN_WAGE,
    formatWithComma,
    getCleanNumber,
    readNumber,
    loadRawSettings,
    saveRawSettings,
  } = App.storage;

  // 저장 대상 설정 ID (기본 시급 포함 전체)
  const SETTING_IDS = [
    "hourlyWage",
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
    "fullAttendType",
    "manualIncomeTax",
  ];

  // 천 단위 콤마를 적용할 입력칸 ID 목록
  const COMMA_FIELD_IDS = ["hourlyWage", "nonTaxable"];

  // HTML 초기 기본값 스냅샷 (계정 전환·로그아웃 시 복원용)
  const defaultValues = {};
  let saveTimer = null;

  // 현재 설정값 읽기 (logic.js · calendar.js에서 참조)
  function getSettings() {
    const wageEl = document.getElementById("hourlyWage");
    const nonTaxableEl = document.getElementById("nonTaxable");

    return {
      hourlyWage: wageEl
        ? getCleanNumber(wageEl.value)
        : getCleanNumber(DEFAULT_MIN_WAGE),
      timeUnit: readNumber("timeUnit", 1),
      stdStart: document.getElementById("stdStart")?.value || "08:30",
      lunchBreak: readNumber("lunchBreak", 1),
      dinnerBreak: readNumber("dinnerBreak", 0.5),
      dinnerCut: document.getElementById("dinnerCut")?.value || "18:00",
      otRate: readNumber("otRate", 1.5),
      holRate: readNumber("holRate", 1.5),
      holOtRate: readNumber("holOtRate", 2.0),
      nightAddRate: readNumber("nightAddRate", 0.5),
      nonTaxable: nonTaxableEl ? getCleanNumber(nonTaxableEl.value) : 0,
      dependents: readNumber("dependents", 1),
      fullAttendType:
        document.getElementById("fullAttendType")?.value || "none",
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

  function emitSettingsUpdated() {
    syncSettingLabels();
    window.dispatchEvent(
      new CustomEvent("settingsUpdated", { detail: getSettings() }),
    );
  }

  function resetToDefaults() {
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el && defaultValues[id] !== undefined) {
        el.value = defaultValues[id];
      }
    });
  }

  function loadSettings() {
    const saved = loadRawSettings();
    if (!saved) return;
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el && saved[id] !== undefined && saved[id] !== "") {
        el.value = COMMA_FIELD_IDS.includes(id)
          ? formatWithComma(saved[id])
          : saved[id];
      }
    });
  }

  // 로그인·로그아웃 후 저장소에서 설정을 다시 읽어 화면 반영
  function reload() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    resetToDefaults();
    loadSettings();
    emitSettingsUpdated();
  }

  // 현재 입력된 모든 설정값을 객체로 수집해 저장소(로컬/Supabase)에 저장
  function saveSettings() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    const data = {};
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      data[id] = COMMA_FIELD_IDS.includes(id)
        ? String(getCleanNumber(el.value))
        : el.value;
    });
    saveRawSettings(data);
    emitSettingsUpdated();
  }

  // 타이핑 중 실시간 계산은 바로 실행하고, DB 저장은 0.4초 뒤 한 번만 실행
  function scheduleSaveSettings() {
    emitSettingsUpdated();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveSettings();
    }, 400);
  }

  function init() {
    // 1) HTML 초기 기본값 스냅샷 저장
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (id === "hourlyWage" && !el.value) el.value = DEFAULT_MIN_WAGE;
      if (COMMA_FIELD_IDS.includes(id)) {
        el.value = formatWithComma(el.value || "0") || "0";
      }
      defaultValues[id] = el.value;
    });

    // 2) 공제 내역 - 근로소득세 직접 수정 토글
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

    // 3) 모든 설정 필드에 실시간 계산 + 자동 저장 이벤트 연결
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;

      if (COMMA_FIELD_IDS.includes(id)) {
        el.addEventListener("input", (e) => {
          e.target.value = formatWithComma(e.target.value);
          scheduleSaveSettings();
        });

        // 빈 칸으로 두고 포커스를 뺐을 때 기본값으로 정리
        el.addEventListener("blur", (e) => {
          if (e.target.value.trim() === "") {
            e.target.value = id === "hourlyWage" ? DEFAULT_MIN_WAGE : "0";
          }
          saveSettings();
        });

        el.addEventListener("change", saveSettings);
      } else {
        if (el.tagName === "INPUT") {
          el.addEventListener("input", scheduleSaveSettings);
        }
        el.addEventListener("change", saveSettings);
      }
    });

    loadSettings();
    syncSettingLabels();
  }

  App.settings = {
    init,
    reload,
    getSettings,
    syncSettingLabels,
    loadSettings,
    saveSettings,
  };
})((window.PayrollApp = window.PayrollApp || {}));
