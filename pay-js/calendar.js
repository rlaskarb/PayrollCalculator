/**
 * ============================================================================
 * 출퇴근 월급계산기 - 달력 UI 및 일괄 작업 제어 (calendar.js)
 * ============================================================================
 */
(function (App) {
  const {
    SHIFT_DEFAULTS,
    loadLogs,
    getLogsByMonth,
    fillWeekdaysByMonth,
    clearLogsByMonth,
    isWeeklyHolidayEligible,
  } = App.storage;

  // 시작 월을 오늘 날짜 기준으로 자동 설정
  const initNow = new Date();
  let currentYear = initNow.getFullYear();
  let currentMonth = initNow.getMonth() + 1; // 1 ~ 12

  // logic.js가 참조할 전역 객체 (기존 인터페이스 유지)
  window.SalaryCalendar = {
    getAllLogs: loadLogs,
    getSettings: () => App.settings.getSettings(),
    getLogsByMonth,
    isWeeklyHolidayEligible,
  };

  // 상단 설정(정규 출근 기준 + 8시간 + 점심 휴게)을 반영한 평일 기본 근무 템플릿 생성
  function getDefaultWeekdayTemplate() {
    const s = App.settings ? App.settings.getSettings() : null;
    const startStr = s?.stdStart || SHIFT_DEFAULTS.day.start;
    const lunchMin = Math.round((s?.lunchBreak ?? 1) * 60);

    let endStr = SHIFT_DEFAULTS.day.end;
    if (startStr.includes(":")) {
      const [h, m] = startStr.split(":").map(Number);
      if (Number.isFinite(h) && Number.isFinite(m)) {
        const totalMin = (h * 60 + m + 480 + lunchMin) % 1440;
        const endH = String(Math.floor(totalMin / 60)).padStart(2, "0");
        const endM = String(totalMin % 60).padStart(2, "0");
        endStr = `${endH}:${endM}`;
      }
    }

    return {
      type: "work",
      shift: "day",
      isSpecial: false,
      start: startStr,
      end: endStr,
    };
  }

  // 하루 예상 일당 배지 HTML 생성 (PC: "82,560원" / 모바일: "82,560")
  function buildDayPayHtml(log, dateStr, settings) {
    if (!log || !settings || !App.logic || !App.logic.calcDayPay) return "";
    const pay = App.logic.calcDayPay({ date: dateStr, ...log }, settings);
    if (pay <= 0) return "";
    return `<span class="cal-pay-text">${pay.toLocaleString("ko-KR")}<span class="only-desktop">원</span></span>`;
  }

  function buildDayContent(log, dateStr, settings) {
    if (!log) return "";

    const payHtml = buildDayPayHtml(log, dateStr, settings);

    if (log.type === "work") {
      const shiftMeta = SHIFT_DEFAULTS[log.shift] || SHIFT_DEFAULTS.day;
      const specialTag = log.isSpecial
        ? `<span class="cal-tag tag-special">특근</span>`
        : "";

      return `
        <div class="cal-log-info">
          <div class="cal-tag-row">
            <span class="cal-tag ${shiftMeta.className}">
              <span class="only-desktop">정상·</span>${shiftMeta.label}
            </span>
            ${specialTag}
          </div>
          <span class="cal-time-text">${log.start}~${log.end}</span>
          ${payHtml}
        </div>
      `;
    }

    if (log.type === "off") {
      const isHoliday = App.holidays && App.holidays.isPublicHoliday(dateStr);
      if (isHoliday) {
        return `
          <div class="cal-log-info">
            <span class="cal-tag tag-holiday">공휴일·유급</span>
            <span class="cal-sub-note keep">유급 8h</span>
            ${payHtml}
          </div>
        `;
      }
      return `
        <div class="cal-log-info">
          <span class="cal-tag tag-off">휴무</span>
          <span class="cal-sub-note keep">주휴 유지</span>
        </div>
      `;
    }

    if (log.type === "leave") {
      return `
        <div class="cal-log-info">
          <span class="cal-tag tag-leave">연차</span>
          <span class="cal-sub-note keep">정상<span class="only-desktop">근무</span> 인정</span>
          ${payHtml}
        </div>
      `;
    }

    if (log.type === "absent") {
      return `
        <div class="cal-log-info">
          <span class="cal-tag tag-absent">결근</span>
          <span class="cal-sub-note drop">주휴 제외</span>
        </div>
      `;
    }

    return "";
  }

  function renderCalendar(emitEvent = true) {
    const titleEl = document.getElementById("currentMonthTitle");
    const targetInput = document.getElementById("targetMonth");
    const grid = document.getElementById("calendarGrid");

    const monthStr = String(currentMonth).padStart(2, "0");
    titleEl.textContent = `${currentYear}년 ${currentMonth}월`;
    if (targetInput) targetInput.value = `${currentYear}-${monthStr}`;

    grid.innerHTML = "";
    const logs = loadLogs();
    const settings = App.settings ? App.settings.getSettings() : null;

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

      const holidayName = App.holidays
        ? App.holidays.getHolidayName(dateStr)
        : null;

      const cell = document.createElement("div");
      cell.className = "cal-day";
      if (dow === 0) cell.classList.add("sun");
      if (dow === 6) cell.classList.add("sat");
      if (holidayName) cell.classList.add("holiday");
      if (dateStr === todayStr) cell.classList.add("today");

      const holidayBadge = holidayName
        ? `<span class="cal-holiday-name" title="${holidayName}">${holidayName}</span>`
        : "";

      cell.innerHTML =
        `<div class="cal-day-header"><span class="cal-day-num">${day}</span>${holidayBadge}</div>` +
        buildDayContent(log, dateStr, settings);

      cell.addEventListener("click", () => App.modal.open(dateStr, log));
      grid.appendChild(cell);
    }

    if (emitEvent !== false) {
      window.dispatchEvent(
        new CustomEvent("attendanceUpdated", {
          detail: {
            year: currentYear,
            month: currentMonth,
            logs: getLogsByMonth(currentYear, currentMonth),
          },
        }),
      );
    }
  }

  function bindNavEvents() {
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
  }

  function bindBulkActionEvents() {
    const autoFillBtn = document.getElementById("btnAutoFill");
    const resetBtn = document.getElementById("btnReset");

    if (autoFillBtn) {
      autoFillBtn.addEventListener("click", () => {
        const template = getDefaultWeekdayTemplate();
        const { addedCount } = fillWeekdaysByMonth(
          currentYear,
          currentMonth,
          template,
          false,
        );

        if (addedCount === 0) {
          alert(
            `${currentYear}년 ${currentMonth}월의 평일은 이미 모두 입력되어 있어요.\n새로 채우려면 먼저 [초기화]를 눌러주세요.`,
          );
          return;
        }

        renderCalendar();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        const monthLogs = getLogsByMonth(currentYear, currentMonth);
        if (monthLogs.length === 0) {
          alert(
            `${currentYear}년 ${currentMonth}월에는 초기화할 기록이 없어요.`,
          );
          return;
        }

        const ok = confirm(
          `${currentYear}년 ${currentMonth}월의 출퇴근 기록 ${monthLogs.length}건을 모두 초기화할까요?\n(다른 달에 저장된 기록은 유지됩니다.)`,
        );
        if (!ok) return;

        clearLogsByMonth(currentYear, currentMonth);
        renderCalendar();
      });
    }
  }

  // 시급·배수 등 설정이 바뀌면 달력 각 칸의 하루 일당 숫자도 즉시 갱신
  window.addEventListener("settingsUpdated", () => {
    renderCalendar(false);
  });

  document.addEventListener("DOMContentLoaded", () => {
    App.settings.init();
    App.modal.init({ onSaved: () => renderCalendar(true) });
    bindNavEvents();
    bindBulkActionEvents();
    renderCalendar(true);
  });

  App.calendar = {
    render: () => renderCalendar(true),
    getCurrentMonth: () => ({ year: currentYear, month: currentMonth }),
  };
})((window.PayrollApp = window.PayrollApp || {}));
