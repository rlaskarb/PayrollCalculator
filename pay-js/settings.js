/**
 * ============================================================================
 * 출퇴근 월급계산기 - 월별 근무·급여 기준 설정 관리 (settings.js)
 * ----------------------------------------------------------------------------
 * - 달력 월(YYYY-MM)별로 근무·급여 기준 설정 전체를 저장
 * - 저장 기록이 없는 달은 가장 가까운 이전 달의 설정을 자동으로 상속
 * - 이전 기록도 없으면 기존 저장값(하위 호환) 또는 기본 최저시급 기준 적용
 * - 비로그인은 localStorage, 로그인은 기존 Supabase user_settings.settings 사용
 * ============================================================================
 */
(function (App) {
  const {
    DEFAULT_MIN_WAGE,
    SHIFT_DEFAULTS,
    formatWithComma,
    getCleanNumber,
    readNumber,
    loadRawSettings,
    saveRawSettings,
  } = App.storage;

  // 월별 저장 대상 설정 ID (근무·급여 기준 13개 + 소득세 직접입력)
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
  const MONTH_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

  // HTML 초기 기본값 스냅샷 (로그인 전 첫 화면 및 기본 기준 복원용)
  const defaultValues = {};
  let activeMonthKey = "";
  let currentSourceInfo = { source: "default", sourceMonthKey: null };
  let saveTimer = null;
  let isDirty = false;

  function toMonthKey(year, month) {
    return `${Number(year)}-${String(Number(month)).padStart(2, "0")}`;
  }

  function formatMonthLabel(monthKey) {
    if (!MONTH_KEY_REGEX.test(monthKey)) return "";
    const [y, m] = monthKey.split("-");
    return `${y}년 ${Number(m)}월`;
  }

  function sanitizeSnapshot(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const snap = {};
    let hasAny = false;
    SETTING_IDS.forEach((id) => {
      if (raw[id] !== undefined && raw[id] !== null && raw[id] !== "") {
        snap[id] = COMMA_FIELD_IDS.includes(id)
          ? String(getCleanNumber(raw[id]))
          : String(raw[id]);
        hasAny = true;
      }
    });
    return hasAny ? snap : null;
  }

  // 기존 평면 설정과 새 월별 설정(version: 2)을 모두 안전하게 읽기
  function normalizeStore(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { version: 2, fallback: null, byMonth: {} };
    }

    if (
      raw.version === 2 &&
      raw.byMonth &&
      typeof raw.byMonth === "object" &&
      !Array.isArray(raw.byMonth)
    ) {
      const byMonth = {};
      Object.keys(raw.byMonth).forEach((key) => {
        if (!MONTH_KEY_REGEX.test(key)) return;
        const snap = sanitizeSnapshot(raw.byMonth[key]);
        if (snap) byMonth[key] = snap;
      });
      return {
        version: 2,
        fallback: sanitizeSnapshot(raw.fallback),
        byMonth,
      };
    }

    // 기존 버전에서 저장돼 있던 단일 설정 객체는 fallback으로 자동 호환
    return {
      version: 2,
      fallback: sanitizeSnapshot(raw),
      byMonth: {},
    };
  }

  function loadStore() {
    return normalizeStore(loadRawSettings());
  }

  function cloneStore(store) {
    const byMonth = {};
    Object.keys(store.byMonth || {}).forEach((key) => {
      byMonth[key] = { ...store.byMonth[key] };
    });
    return {
      version: 2,
      fallback: store.fallback ? { ...store.fallback } : null,
      byMonth,
    };
  }

  // 현재 달에 적용할 설정 찾기: [해당 월 저장값] -> [직전 월 상속] -> [기존 저장값] -> [기본값]
  function resolveMonthConfig(store, monthKey) {
    if (
      MONTH_KEY_REGEX.test(monthKey) &&
      Object.prototype.hasOwnProperty.call(store.byMonth, monthKey)
    ) {
      return {
        values: store.byMonth[monthKey],
        source: "saved",
        sourceMonthKey: monthKey,
      };
    }

    if (MONTH_KEY_REGEX.test(monthKey)) {
      const pastKeys = Object.keys(store.byMonth)
        .filter((key) => key < monthKey)
        .sort();
      if (pastKeys.length > 0) {
        const prevKey = pastKeys[pastKeys.length - 1];
        return {
          values: store.byMonth[prevKey],
          source: "inherited",
          sourceMonthKey: prevKey,
        };
      }
    }

    if (store.fallback) {
      return {
        values: store.fallback,
        source: "fallback",
        sourceMonthKey: null,
      };
    }

    return {
      values: null,
      source: "default",
      sourceMonthKey: null,
    };
  }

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

  // 1) 정상근무용: 상단 설정(정규 출근 기준 + 8시간 + 점심 휴게)을 반영한 주간/야간 기본 출퇴근 시간 계산
  function getDefaultShiftTimes(shift = "day") {
    const isNight = shift === "night";
    const fallback = isNight ? SHIFT_DEFAULTS.night : SHIFT_DEFAULTS.day;
    const s = getSettings();
    const baseStartStr = s.stdStart || SHIFT_DEFAULTS.day.start;
    const lunchMin = Math.round((s.lunchBreak ?? 1) * 60);

    if (!baseStartStr.includes(":")) {
      return { start: fallback.start, end: fallback.end };
    }

    const [h, m] = baseStartStr.split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) {
      return { start: fallback.start, end: fallback.end };
    }

    const startMin = (h * 60 + m + (isNight ? 720 : 0)) % 1440;
    const endMin = (startMin + 480 + lunchMin) % 1440;

    const toHHMM = (total) =>
      `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;

    return {
      start: toHHMM(startMin),
      end: toHHMM(endMin),
    };
  }

  // 2) 반차용: 오전(전반) / 오후(후반) 기본 출퇴근 시간 계산
  function getDefaultHalfShiftTimes(shift = "day", period = "am") {
    const isNight = shift === "night";
    const s = getSettings();
    const baseStartStr = s.stdStart || SHIFT_DEFAULTS.day.start;
    const lunchMin = Math.round((s.lunchBreak ?? 1) * 60);

    let baseMin = 510; // 기본 08:30
    if (baseStartStr.includes(":")) {
      const [h, m] = baseStartStr.split(":").map(Number);
      if (Number.isFinite(h) && Number.isFinite(m)) {
        baseMin = h * 60 + m;
      }
    }

    const shiftStartMin = (baseMin + (isNight ? 720 : 0)) % 1440;
    const midPointMin = (shiftStartMin + 240 + lunchMin) % 1440;

    // 오후(후반) 반차: 정규 출근 ~ (출근 + 4h + 점심) / 예: 08:30 ~ 13:30
    // 오전(전반) 반차: (출근 + 4h + 점심) ~ 4시간 뒤 / 예: 13:30 ~ 17:30
    const startMin = period === "pm" ? shiftStartMin : midPointMin;
    const endMin = period === "pm" ? midPointMin : (midPointMin + 240) % 1440;

    const toHHMM = (total) =>
      `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;

    return {
      start: toHHMM(startMin),
      end: toHHMM(endMin),
    };
  }

  function updateMonthBadge() {
    const badgeEl = document.getElementById("settingsMonthBadge");
    if (!badgeEl) return;

    if (currentSourceInfo.source === "saved") {
      badgeEl.textContent = `${formatMonthLabel(activeMonthKey)} 저장됨`;
      badgeEl.classList.add("ok");
    } else if (currentSourceInfo.source === "inherited") {
      badgeEl.textContent = `${formatMonthLabel(currentSourceInfo.sourceMonthKey)} 기준 적용`;
      badgeEl.classList.remove("ok");
    } else if (currentSourceInfo.source === "fallback") {
      badgeEl.textContent = "기존 설정 적용";
      badgeEl.classList.remove("ok");
    } else {
      badgeEl.textContent = "기본 기준 적용";
      badgeEl.classList.remove("ok");
    }
  }

  // 상단 부제목, 월 기준 배지, 명세서 배수 문구를 현재 설정값과 동기화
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

    updateMonthBadge();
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
    const store = loadStore();
    const resolved = resolveMonthConfig(store, activeMonthKey);
    currentSourceInfo = {
      source: resolved.source,
      sourceMonthKey: resolved.sourceMonthKey,
    };

    resetToDefaults();
    if (resolved.values) {
      SETTING_IDS.forEach((id) => {
        const el = document.getElementById(id);
        const val = resolved.values[id];
        if (el && val !== undefined && val !== "") {
          el.value = COMMA_FIELD_IDS.includes(id)
            ? formatWithComma(val) || "0"
            : val;
        }
      });
    }
  }

  function collectCurrentSnapshot() {
    const data = {};
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      data[id] = COMMA_FIELD_IDS.includes(id)
        ? String(getCleanNumber(el.value))
        : el.value;
    });
    return data;
  }

  function persistCurrentMonth(emitEvent = true) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    isDirty = false;

    if (!MONTH_KEY_REGEX.test(activeMonthKey)) {
      const now = new Date();
      activeMonthKey = toMonthKey(now.getFullYear(), now.getMonth() + 1);
    }

    const store = loadStore();
    store.byMonth[activeMonthKey] = collectCurrentSnapshot();
    saveRawSettings(cloneStore(store));

    currentSourceInfo = {
      source: "saved",
      sourceMonthKey: activeMonthKey,
    };

    if (emitEvent) {
      emitSettingsUpdated();
    } else {
      syncSettingLabels();
    }
  }

  // 달력에서 월이 바뀔 때 호출 (calendar.js 연동)
  function setActiveMonth(year, month) {
    const nextKey = toMonthKey(year, month);
    if (!MONTH_KEY_REGEX.test(nextKey) || nextKey === activeMonthKey) return;

    // 직전 달에서 수정 중이던 내용이 아직 저장 대기 중이면 먼저 이전 달에 저장
    if (saveTimer || isDirty) {
      persistCurrentMonth(false);
    }

    activeMonthKey = nextKey;
    loadSettings();
    syncSettingLabels();
  }

  // 로그인·로그아웃 후 저장소에서 현재 달의 설정을 다시 읽어 화면 반영
  function reload() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    isDirty = false;
    loadSettings();
    emitSettingsUpdated();
  }

  function saveSettings() {
    persistCurrentMonth(true);
  }

  // 타이핑 중 실시간 계산은 바로 실행하고, 저장은 0.4초 뒤 한 번만 실행
  function scheduleSaveSettings() {
    isDirty = true;
    emitSettingsUpdated();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      persistCurrentMonth(true);
    }, 400);
  }

  function init(year, month) {
    const now = new Date();
    activeMonthKey = toMonthKey(
      year || now.getFullYear(),
      month || now.getMonth() + 1,
    );

    // 1) HTML 초기 기본값 스냅샷 저장 (기본 시급은 storage.js의 DEFAULT_MIN_WAGE 기준)
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (id === "hourlyWage") {
        el.value = formatWithComma(DEFAULT_MIN_WAGE);
      } else if (COMMA_FIELD_IDS.includes(id)) {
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

    // 3) 모든 설정 필드에 실시간 계산 + 현재 달 기준 자동 저장 이벤트 연결
    SETTING_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;

      if (COMMA_FIELD_IDS.includes(id)) {
        el.addEventListener("input", (e) => {
          e.target.value = formatWithComma(e.target.value);
          scheduleSaveSettings();
        });

        // 클릭만 했다가 수정 없이 빠져나갈 때는 해당 월을 불필요하게 저장하지 않음
        el.addEventListener("blur", (e) => {
          if (e.target.value.trim() === "") {
            e.target.value = id === "hourlyWage" ? DEFAULT_MIN_WAGE : "0";
            isDirty = true;
          }
          if (isDirty || saveTimer) {
            saveSettings();
          }
        });

        el.addEventListener("change", () => {
          if (isDirty || saveTimer) {
            saveSettings();
          }
        });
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
    setActiveMonth,
    getSettings,
    getDefaultShiftTimes,
    getDefaultHalfShiftTimes,
    syncSettingLabels,
    loadSettings,
    saveSettings,
  };
})((window.PayrollApp = window.PayrollApp || {}));
