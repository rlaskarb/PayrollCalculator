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

  function syncMonthSettings() {
    if (App.settings && App.settings.setActiveMonth) {
      App.settings.setActiveMonth(currentYear, currentMonth);
    }
  }

  // 상단 설정(정규 출근 기준 + 8시간 + 점심 휴게)을 반영한 주간/야간 기본 출퇴근 시간 계산

  function getDefaultShiftTimes(shift = "day") {
    if (App.settings && App.settings.getDefaultShiftTimes) {
      return App.settings.getDefaultShiftTimes(shift);
    }
    return shift === "night" ? SHIFT_DEFAULTS.night : SHIFT_DEFAULTS.day;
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

    if (log.type === "half_am" || log.type === "half_pm") {
      const isNight = log.shift === "night";
      const shiftMeta = SHIFT_DEFAULTS[log.shift] || SHIFT_DEFAULTS.day;
      const periodLabel =
        log.type === "half_am"
          ? isNight
            ? "전반반차"
            : "오전반차"
          : isNight
            ? "후반반차"
            : "오후반차";

      return `
        <div class="cal-log-info">
          <div class="cal-tag-row">
            <span class="cal-tag tag-half">${periodLabel}</span>
            ${isNight ? `<span class="cal-tag ${shiftMeta.className}">야간</span>` : ""}
          </div>
          ${log.start && log.end ? `<span class="cal-time-text">${log.start}~${log.end}</span>` : ""}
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
    if (emitEvent !== false) {
      syncMonthSettings();
    }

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
      syncMonthSettings();
      renderCalendar();
    });

    document.getElementById("nextMonthBtn").addEventListener("click", () => {
      currentMonth += 1;
      if (currentMonth > 12) {
        currentMonth = 1;
        currentYear += 1;
      }
      syncMonthSettings();
      renderCalendar();
    });

    document.getElementById("todayBtn").addEventListener("click", () => {
      const now = new Date();
      currentYear = now.getFullYear();
      currentMonth = now.getMonth() + 1;
      syncMonthSettings();
      renderCalendar();
    });
  }

  function bindBulkActionEvents() {
    const autoFillBtn = document.getElementById("btnAutoFill");
    const resetBtn = document.getElementById("btnReset");

    const bulkModal = document.getElementById("bulkFillModal");
    const bulkTitle = document.getElementById("bulkModalTitle");
    const closeBulkBtn = document.getElementById("closeBulkModalBtn");
    const bulkForm = document.getElementById("bulkFillForm");
    const bulkStartDay = document.getElementById("bulkStartDay");
    const bulkEndDay = document.getElementById("bulkEndDay");
    const bulkDowBtns = document.querySelectorAll(".bulk-dow-btn");
    const bulkShiftInput = document.getElementById("bulkShiftInput");
    const bulkShiftBtns = document.querySelectorAll(".bulk-shift-btn");
    const bulkStartTime = document.getElementById("bulkStartTime");
    const bulkEndTime = document.getElementById("bulkEndTime");
    const bulkHolidayOffInput = document.getElementById("bulkHolidayOffInput");
    const bulkOverwriteInput = document.getElementById("bulkOverwriteInput");

    const setBulkShift = (shift, applyDefaults = true) => {
      const validShift = shift === "night" ? "night" : "day";
      if (bulkShiftInput) bulkShiftInput.value = validShift;
      bulkShiftBtns.forEach((btn) => {
        const isActive = btn.dataset.shift === validShift;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
      });
      if (applyDefaults && bulkStartTime && bulkEndTime) {
        const times = getDefaultShiftTimes(validShift);
        bulkStartTime.value = times.start;
        bulkEndTime.value = times.end;
      }
    };

    const openBulkModal = () => {
      const lastDate = new Date(currentYear, currentMonth, 0).getDate();

      if (bulkTitle) {
        bulkTitle.textContent = `${currentYear}년 ${currentMonth}월 일괄 채우기`;
      }
      if (bulkStartDay) {
        bulkStartDay.min = "1";
        bulkStartDay.max = String(lastDate);
        bulkStartDay.value = "1";
      }
      if (bulkEndDay) {
        bulkEndDay.min = "1";
        bulkEndDay.max = String(lastDate);
        bulkEndDay.value = String(lastDate);
      }

      // 기본 선택 요일: 월(1) ~ 금(5)
      bulkDowBtns.forEach((btn) => {
        const dow = Number(btn.dataset.dow);
        const isWeekday = dow >= 1 && dow <= 5;
        btn.classList.toggle("active", isWeekday);
        btn.setAttribute("aria-pressed", String(isWeekday));
      });

      setBulkShift("day", true);
      if (bulkHolidayOffInput) bulkHolidayOffInput.checked = true;
      if (bulkOverwriteInput) bulkOverwriteInput.checked = false;

      bulkModal.classList.remove("hidden");
    };

    const closeBulkModal = () => {
      if (bulkModal) bulkModal.classList.add("hidden");
    };

    if (bulkModal && bulkForm) {
      bulkShiftBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          const nextShift = btn.dataset.shift;
          if (bulkShiftInput && nextShift === bulkShiftInput.value) return;
          setBulkShift(nextShift, true);
        });
      });

      bulkDowBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          const nextActive = !btn.classList.contains("active");
          btn.classList.toggle("active", nextActive);
          btn.setAttribute("aria-pressed", String(nextActive));
        });
      });

      if (closeBulkBtn) {
        closeBulkBtn.addEventListener("click", closeBulkModal);
      }
      bulkModal.addEventListener("click", (e) => {
        if (e.target === bulkModal) closeBulkModal();
      });

      bulkForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const lastDate = new Date(currentYear, currentMonth, 0).getDate();
        const startDay = parseInt(bulkStartDay.value, 10);
        const endDay = parseInt(bulkEndDay.value, 10);

        if (
          !Number.isInteger(startDay) ||
          !Number.isInteger(endDay) ||
          startDay < 1 ||
          endDay > lastDate ||
          startDay > endDay
        ) {
          alert(
            `적용 기간은 1일 ~ ${lastDate}일 사이로 올바르게 입력해 주세요.`,
          );
          return;
        }

        const daysOfWeek = Array.from(bulkDowBtns)
          .filter((btn) => btn.classList.contains("active"))
          .map((btn) => Number(btn.dataset.dow));

        if (daysOfWeek.length === 0) {
          alert("적용할 요일을 1개 이상 선택해 주세요.");
          return;
        }

        const shift = bulkShiftInput?.value === "night" ? "night" : "day";
        const start = bulkStartTime?.value || "";
        const end = bulkEndTime?.value || "";

        if (!start || !end) {
          alert("출근 시간과 퇴근 시간을 모두 입력해 주세요.");
          return;
        }

        const overwrite = Boolean(bulkOverwriteInput?.checked);
        const autoHolidayOff = Boolean(bulkHolidayOffInput?.checked);

        const template = {
          type: "work",
          shift,
          isSpecial: false,
          start,
          end,
        };

        const { addedCount } = fillWeekdaysByMonth(
          currentYear,
          currentMonth,
          template,
          overwrite,
          { startDay, endDay, daysOfWeek, autoHolidayOff },
        );

        if (addedCount === 0) {
          alert(
            "선택한 조건에 새로 채울 빈 날짜가 없어요.\n기존 기록까지 바꾸려면 [이미 입력된 날짜도 덮어쓰기]를 체크해 주세요.",
          );
          return;
        }

        closeBulkModal();
        renderCalendar();
      });
    }

    if (autoFillBtn) {
      autoFillBtn.addEventListener("click", () => {
        if (bulkModal) {
          openBulkModal();
          return;
        }

        // 모달 HTML이 없을 때의 안전 폴백
        const times = getDefaultShiftTimes("day");
        const template = {
          type: "work",
          shift: "day",
          isSpecial: false,
          start: times.start,
          end: times.end,
        };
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
    App.settings.init(currentYear, currentMonth);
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
