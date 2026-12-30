/**
 * ============================================================================
 * 출퇴근 월급계산기 - 데이터 저장소 및 공통 규칙 (storage.js)
 * ----------------------------------------------------------------------------
 * - 비로그인("local"): 브라우저 localStorage에 저장
 * - 로그인("cloud"):   메모리 캐시에 즉시 반영 후 auth.js를 통해 Supabase DB 동기화
 * ============================================================================
 */
(function (App) {
  const STORAGE_KEY = "halla_salary_logs_v1";
  const SETTINGS_KEY = "halla_salary_settings_v1";

  // 기본 최저시급 (연도별 확정 시급 반영 시 여기만 수정)
  const DEFAULT_MIN_WAGE = "10,320";

  // 정상근무(주간/야간) 기본 출퇴근 시간
  const SHIFT_DEFAULTS = {
    day: { start: "08:30", end: "17:30", label: "주간", className: "tag-day" },
    night: {
      start: "20:30",
      end: "05:30",
      label: "야간",
      className: "tag-night",
    },
  };

  // 근무 구분별 기본 속성 (일당 지급 여부 / 주휴수당 판정 유지 여부)
  const TYPE_RULES = {
    work: { label: "정상근무", isPaidDay: true, countsForWeeklyHoliday: true },
    half_am: {
      label: "오전 반차",
      isPaidDay: true,
      countsForWeeklyHoliday: true,
    },
    half_pm: {
      label: "오후 반차",
      isPaidDay: true,
      countsForWeeklyHoliday: true,
    },
    off: { label: "휴무", isPaidDay: false, countsForWeeklyHoliday: true },
    leave: { label: "연차", isPaidDay: true, countsForWeeklyHoliday: true },
    absent: { label: "결근", isPaidDay: false, countsForWeeklyHoliday: false },
  };

  // 현재 저장 모드 및 클라우드 캐시
  let storageMode = "local"; // "local" | "cloud"
  let cloudLogs = {};
  let cloudSettings = null;
  let cloudAdapter = null;

  // 숫자 문자열에 천 단위 콤마 적용 ("10320" -> "10,320")
  function formatWithComma(value) {
    const digits = String(value).replace(/[^\d]/g, "");
    if (!digits) return "";
    return Number(digits).toLocaleString("ko-KR");
  }

  // 콤마 제거 후 순수 숫자로 변환 ("10,320" -> 10320)
  function getCleanNumber(value) {
    return Number(String(value).replace(/[^\d]/g, "")) || 0;
  }
  window.getCleanNumber = getCleanNumber;

  // 입력값 숫자 읽기 (0도 유효값으로 유지)
  function readNumber(id, fallback) {
    const el = document.getElementById(id);
    if (!el) return fallback;
    const raw = String(el.value).replace(/,/g, "").trim();
    if (raw === "") return fallback;
    const num = Number(raw);
    return Number.isFinite(num) ? num : fallback;
  }

  // 이전 버전 저장 데이터(day/night)도 새 구조(isSpecial 포함)로 자동 변환
  function normalizeLog(raw) {
    if (!raw || typeof raw !== "object") return null;

    let type = raw.type;
    let shift = raw.shift || "";

    if (type === "day" || type === "night") {
      shift = type;
      type = "work";
    }

    if (!TYPE_RULES[type]) return null;

    const rule = TYPE_RULES[type];

    // 1) 정상근무
    if (type === "work") {
      const validShift = shift === "night" ? "night" : "day";
      const defaults = SHIFT_DEFAULTS[validShift];
      return {
        type: "work",
        shift: validShift,
        isSpecial: Boolean(raw.isSpecial),
        start: raw.start || defaults.start,
        end: raw.end || defaults.end,
        isPaidDay: rule.isPaidDay,
        countsForWeeklyHoliday: rule.countsForWeeklyHoliday,
      };
    }

    // 2) 반차 (★ if (type === "work") 닫힌 중괄호 바깥으로 분리!)
    if (type === "half_am" || type === "half_pm") {
      const validShift = shift === "night" ? "night" : "day";
      return {
        type,
        shift: validShift,
        isSpecial: false,
        start: raw.start || "",
        end: raw.end || "",
        isPaidDay: rule.isPaidDay,
        countsForWeeklyHoliday: rule.countsForWeeklyHoliday,
      };
    }

    // 3) 휴무 / 연차 / 결근
    return {
      type,
      shift: "",
      isSpecial: false,
      start: "",
      end: "",
      isPaidDay: rule.isPaidDay,
      countsForWeeklyHoliday: rule.countsForWeeklyHoliday,
    };
  }

  // 로컬(비로그인) 저장소 직접 읽기 / 비우기 (로그인 시 병합용)
  function getLocalLogs() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
      const normalized = {};
      Object.keys(parsed).forEach((dateStr) => {
        const entry = normalizeLog(parsed[dateStr]);
        if (entry) normalized[dateStr] = entry;
      });
      return normalized;
    } catch {
      return {};
    }
  }

  function clearLocalLogs() {
    localStorage.removeItem(STORAGE_KEY);
  }
  function getLocalSettings() {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY));
    } catch {
      return null;
    }
  }

  // 현재 모드에 맞는 전체 로그 읽기
  function loadLogs() {
    if (storageMode === "cloud") {
      return { ...cloudLogs };
    }
    return getLocalLogs();
  }

  function saveLogs(logs) {
    if (storageMode === "cloud") {
      cloudLogs = { ...logs };
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(logs));
  }

  function upsertLog(dateStr, rawLog) {
    const logs = loadLogs();
    const normalized = normalizeLog(rawLog);
    if (!normalized) return logs;

    logs[dateStr] = normalized;
    saveLogs(logs);

    if (storageMode === "cloud" && cloudAdapter?.upsertLogs) {
      cloudAdapter.upsertLogs([{ dateStr, log: normalized }]);
    }
    return logs;
  }

  function deleteLog(dateStr) {
    const logs = loadLogs();
    delete logs[dateStr];
    saveLogs(logs);

    if (storageMode === "cloud" && cloudAdapter?.deleteLogs) {
      cloudAdapter.deleteLogs([dateStr]);
    }
    return logs;
  }

  // 지정한 기간·요일에 근무 기록 일괄 입력 (기본값: 해당 월 1일~말일 평일 월~금)
  // - autoHolidayOff가 true이면 평일에 낀 법정 공휴일은 자동으로 휴무(유급휴일) 처리
  function fillWeekdaysByMonth(
    year,
    month,
    templateLog,
    overwrite = false,
    options = {},
  ) {
    const logs = loadLogs();
    const monthStr = String(month).padStart(2, "0");
    const lastDate = new Date(year, month, 0).getDate();
    const normalizedTemplate = normalizeLog(templateLog);
    const holidayTemplate = normalizeLog({ type: "off" });

    if (!normalizedTemplate) {
      return { addedCount: 0, skippedCount: 0 };
    }

    const startDay = Math.max(
      1,
      Math.min(lastDate, Number(options.startDay) || 1),
    );
    const endDay = Math.max(
      startDay,
      Math.min(lastDate, Number(options.endDay) || lastDate),
    );
    const daysOfWeek =
      Array.isArray(options.daysOfWeek) && options.daysOfWeek.length > 0
        ? options.daysOfWeek
        : [1, 2, 3, 4, 5];
    const autoHolidayOff = options.autoHolidayOff !== false;

    let addedCount = 0;
    let skippedCount = 0;
    const addedEntries = [];

    for (let day = startDay; day <= endDay; day++) {
      const dow = new Date(year, month - 1, day).getDay(); // 0:일 ~ 6:토
      if (!daysOfWeek.includes(dow)) continue;

      const dateStr = `${year}-${monthStr}-${String(day).padStart(2, "0")}`;

      if (!overwrite && logs[dateStr]) {
        skippedCount += 1;
        continue;
      }

      const isHoliday =
        autoHolidayOff && App.holidays && App.holidays.isPublicHoliday(dateStr);
      const entry = isHoliday
        ? { ...holidayTemplate }
        : { ...normalizedTemplate };

      logs[dateStr] = entry;
      addedEntries.push({ dateStr, log: entry });
      addedCount += 1;
    }

    if (addedCount > 0) {
      saveLogs(logs);
      if (storageMode === "cloud" && cloudAdapter?.upsertLogs) {
        cloudAdapter.upsertLogs(addedEntries);
      }
    }

    return { addedCount, skippedCount };
  }

  // 현재 보고 있는 월의 기록만 일괄 삭제 (다른 달 기록은 안전하게 유지)
  function clearLogsByMonth(year, month) {
    const logs = loadLogs();
    const prefix = `${year}-${String(month).padStart(2, "0")}-`;
    const deletedDates = [];

    Object.keys(logs).forEach((dateStr) => {
      if (dateStr.startsWith(prefix)) {
        delete logs[dateStr];
        deletedDates.push(dateStr);
      }
    });

    if (deletedDates.length > 0) {
      saveLogs(logs);
      if (storageMode === "cloud" && cloudAdapter?.deleteLogs) {
        cloudAdapter.deleteLogs(deletedDates);
      }
    }

    return deletedDates.length;
  }

  function getLogsByMonth(year, month) {
    const all = loadLogs();
    const prefix = `${year}-${String(month).padStart(2, "0")}-`;
    return Object.keys(all)
      .filter((dateStr) => dateStr.startsWith(prefix))
      .sort()
      .map((dateStr) => ({ date: dateStr, ...all[dateStr] }));
  }

  function isWeeklyHolidayEligible(weekLogs) {
    return !weekLogs.some(
      (item) => item && item.countsForWeeklyHoliday === false,
    );
  }

  function loadRawSettings() {
    if (storageMode === "cloud") {
      return cloudSettings ? { ...cloudSettings } : null;
    }
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY));
    } catch (e) {
      console.error("설정 불러오기 오류:", e);
      return null;
    }
  }

  function saveRawSettings(data) {
    if (storageMode === "cloud") {
      cloudSettings = { ...data };
      if (cloudAdapter?.saveSettings) {
        cloudAdapter.saveSettings(cloudSettings);
      }
      return;
    }
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(data));
  }

  // auth.js 연동용 클라우드 모드 전환 메서드
  function setCloudAdapter(adapter) {
    cloudAdapter = adapter;
  }

  function enableCloudMode(logsMap, settingsObj) {
    storageMode = "cloud";
    cloudLogs = { ...(logsMap || {}) };
    cloudSettings = settingsObj ? { ...settingsObj } : null;
  }

  function disableCloudMode() {
    storageMode = "local";
    cloudLogs = {};
    cloudSettings = null;
  }

  App.storage = {
    DEFAULT_MIN_WAGE,
    SHIFT_DEFAULTS,
    TYPE_RULES,
    formatWithComma,
    getCleanNumber,
    readNumber,
    normalizeLog,
    getLocalLogs,
    clearLocalLogs,
    getLocalSettings,
    loadLogs,
    saveLogs,
    upsertLog,
    deleteLog,
    fillWeekdaysByMonth,
    clearLogsByMonth,
    getLogsByMonth,
    isWeeklyHolidayEligible,
    loadRawSettings,
    saveRawSettings,
    setCloudAdapter,
    enableCloudMode,
    disableCloudMode,
    getMode: () => storageMode,
  };
})((window.PayrollApp = window.PayrollApp || {}));
