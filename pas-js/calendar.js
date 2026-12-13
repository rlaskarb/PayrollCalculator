document.addEventListener("DOMContentLoaded", () => {
  const STORAGE_KEY = "halla_salary_logs_v1";
  let currentYear = 2026;
  let currentMonth = 12; // 1 ~ 12

  const shiftInfo = {
    day: { label: "주간근무", className: "tag-day" },
    night: { label: "야간근무", className: "tag-night" },
    leave: { label: "연차", className: "tag-leave" },
    off: { label: "휴무", className: "tag-off" },
  };

  function loadLogs() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {
      return {};
    }
  }

  function saveLogs(logs) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(logs));
  }

  function renderCalendar() {
    const titleEl = document.getElementById("currentMonthTitle");
    const targetInput = document.getElementById("targetMonth");
    const grid = document.getElementById("calendarGrid");

    const monthStr = String(currentMonth).padStart(2, "0");
    titleEl.textContent = `${currentYear}년 ${currentMonth}월`;
    if (targetInput) targetInput.value = `${currentYear}-${monthStr}`;

    grid.innerHTML = "";
    const logs = loadLogs();

    const firstDay = new Date(currentYear, currentMonth - 1, 1).getDay();
    const lastDate = new Date(currentYear, currentMonth, 0).getDate();

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

    for (let i = 0; i < firstDay; i++) {
      const empty = document.createElement("div");
      empty.className = "cal-day empty";
      grid.appendChild(empty);
    }

    for (let day = 1; day <= lastDate; day++) {
      const dateStr = `${currentYear}-${monthStr}-${String(day).padStart(2, "0")}`;
      const dow = (firstDay + day - 1) % 7;
      const log = logs[dateStr];

      const cell = document.createElement("div");
      cell.className = "cal-day";
      if (dow === 0) cell.classList.add("sun");
      if (dow === 6) cell.classList.add("sat");
      if (dateStr === todayStr) cell.classList.add("today");

      let html = `<div class="cal-day-header"><span class="cal-day-num">${day}</span></div>`;

      if (log && shiftInfo[log.type]) {
        const info = shiftInfo[log.type];
        const isNoTime = log.type === "off" || log.type === "leave";
        const timeLabel = isNoTime ? "" : `${log.start}~${log.end}`;

        html += `
          <div class="cal-log-info">
            <span class="cal-tag ${info.className}">${info.label}</span>
            ${timeLabel ? `<span class="cal-time-text">${timeLabel}</span>` : ""}
          </div>
        `;
      }

      cell.innerHTML = html;
      cell.addEventListener("click", () => openModal(dateStr, log));
      grid.appendChild(cell);
    }
  }

  // 모달 열기 / 닫기 / 저장
  const modal = document.getElementById("workModal");
  const shiftSelect = document.getElementById("shiftTypeInput");
  const timeGroup = document.getElementById("timeInputGroup");
  const startInput = document.getElementById("startTimeInput");
  const endInput = document.getElementById("endTimeInput");

  function updateTimeFieldsByShift(applyDefaultTimes) {
    const val = shiftSelect.value;

    if (val === "off" || val === "leave") {
      timeGroup.style.display = "none";
      return;
    }

    timeGroup.style.display = "grid";

    // 근무 구분을 직접 바꿀 때 기본 출퇴근 시간 자동 세팅
    if (applyDefaultTimes) {
      if (val === "night") {
        startInput.value = "20:30";
        endInput.value = "05:30";
      } else {
        startInput.value = "08:30";
        endInput.value = "17:30";
      }
    }
  }

  function openModal(dateStr, log) {
    document.getElementById("modalDateTitle").textContent =
      `${dateStr} 근무 입력`;
    document.getElementById("workDateInput").value = dateStr;

    const delBtn = document.getElementById("deleteLogBtn");
    if (log && shiftInfo[log.type]) {
      shiftSelect.value = log.type;
      startInput.value =
        log.start || (log.type === "night" ? "20:30" : "08:30");
      endInput.value = log.end || (log.type === "night" ? "05:30" : "17:30");
      updateTimeFieldsByShift(false); // 기존에 저장된 시간 유지
      delBtn.classList.remove("hidden");
    } else {
      shiftSelect.value = "day";
      updateTimeFieldsByShift(true); // 기본 주간근무 시간 세팅
      delBtn.classList.add("hidden");
    }

    modal.classList.remove("hidden");
  }

  function closeModal() {
    modal.classList.add("hidden");
  }

  // 근무 구분 변경 시 야간근무면 오후 출근시간으로 자동 변경
  shiftSelect.addEventListener("change", () => updateTimeFieldsByShift(true));

  document
    .getElementById("closeModalBtn")
    .addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  document.getElementById("workLogForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const dateStr = document.getElementById("workDateInput").value;
    const logs = loadLogs();

    logs[dateStr] = {
      type: shiftSelect.value,
      start: startInput.value,
      end: endInput.value,
    };

    saveLogs(logs);
    closeModal();
    renderCalendar();
  });

  document.getElementById("deleteLogBtn").addEventListener("click", () => {
    const dateStr = document.getElementById("workDateInput").value;
    const logs = loadLogs();
    delete logs[dateStr];
    saveLogs(logs);
    closeModal();
    renderCalendar();
  });

  document.getElementById("prevMonthBtn").addEventListener("click", () => {
    currentMonth -= 1;
    if (currentMonth < 1) {
      currentMonth = 12;
      currentYear -= 1;
    }
    renderCalendar();
  });

  document.getElementById("nextMonthBtn").addEventListener("click", () => {
    currentMonth += 1;
    if (currentMonth > 12) {
      currentMonth = 1;
      currentYear += 1;
    }
    renderCalendar();
  });

  document.getElementById("todayBtn").addEventListener("click", () => {
    const now = new Date();
    currentYear = now.getFullYear();
    currentMonth = now.getMonth() + 1;
    renderCalendar();
  });

  // 새로고침 시 항상 초기화될 기본 최저시급 (추후 금액 변경 시 여기만 수정)
  const DEFAULT_MIN_WAGE = "10,700";

  // 숫자 문자열에 천 단위 콤마 적용
  function formatWithComma(value) {
    const digits = String(value).replace(/[^\d]/g, "");
    if (!digits) return "";
    return Number(digits).toLocaleString("ko-KR");
  }

  // 추후 logic.js 계산 시 콤마 제거 후 순수 숫자로 변환
  window.getCleanNumber = function (value) {
    return Number(String(value).replace(/[^\d]/g, "")) || 0;
  };

  const wageInput = document.getElementById("hourlyWage");
  if (wageInput) {
    // 페이지 로드(새로고침) 시 무조건 기본 최저시급으로 세팅
    wageInput.value = DEFAULT_MIN_WAGE;

    wageInput.addEventListener("input", (e) => {
      e.target.value = formatWithComma(e.target.value);
    });
  }

  // 근무 · 급여 기준 설정 자동 저장 및 불러오기 (시급은 제외)
  const SETTINGS_KEY = "halla_salary_settings_v1";
  const settingIds = [
    "stdStart",
    "lunchBreak",
    "dinnerBreak",
    "dinnerCut",
    "otRate",
    "holRate",
    "nonTaxable",
    "manualIncomeTax",
  ];

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
      if (!saved) return;
      settingIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el && saved[id] !== undefined) {
          el.value = saved[id];
        }
      });
    } catch (e) {
      console.error("설정 불러오기 오류:", e);
    }
  }

  function saveSettings() {
    const data = {};
    settingIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) data[id] = el.value;
    });
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(data));
  }

  settingIds.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("change", saveSettings);
  });

  loadSettings();

  renderCalendar();
});
