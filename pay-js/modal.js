(function (App) {
  const { SHIFT_DEFAULTS, TYPE_RULES, upsertLog, deleteLog } = App.storage;

  let els = {};
  let onSavedCallback = null;

  function applyDefaultShiftTimes() {
    const defaults =
      SHIFT_DEFAULTS[els.workShiftInput.value] || SHIFT_DEFAULTS.day;
    els.startInput.value = defaults.start;
    els.endInput.value = defaults.end;
  }

  function setWorkShift(shift, applyDefaults = false) {
    const validShift = shift === "night" ? "night" : "day";
    els.workShiftInput.value = validShift;

    els.shiftButtons.forEach((btn) => {
      const isActive = btn.dataset.shift === validShift;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });

    if (applyDefaults) applyDefaultShiftTimes();
  }

  function updateModalFields(applyDefaults) {
    const type = els.shiftTypeSelect.value;
    const dateStr = els.workDateInput.value;
    const holidayName = App.holidays
      ? App.holidays.getHolidayName(dateStr)
      : null;

    // 안내 문구 초기화
    els.shiftNotice.classList.add("hidden");
    els.shiftNotice.classList.remove("is-keep", "is-drop");
    els.shiftNotice.textContent = "";

    if (type === "work") {
      els.workShiftGroup.style.display = "";
      els.specialWorkGroup.style.display = "flex";
      els.timeGroup.style.display = "grid";
      if (applyDefaults) {
        applyDefaultShiftTimes();
        // 법정 공휴일을 정상근무로 변경하면 특근(휴일근로) 체크를 자동 제안
        if (holidayName) {
          els.isSpecialInput.checked = true;
        }
      }
      return;
    }

    // 정상근무가 아니면 교대 버튼·특근 체크박스·시간 입력칸 숨김
    els.workShiftGroup.style.display = "none";
    els.specialWorkGroup.style.display = "none";
    els.timeGroup.style.display = "none";

    if (type === "off") {
      els.shiftNotice.textContent = holidayName
        ? `법정 공휴일(${holidayName})이에요. 휴무여도 유급(8시간)과 주휴수당이 자동 인정돼요.`
        : "쉬는 날이에요. 급여는 없지만 주휴수당은 그대로 인정돼요.";
      els.shiftNotice.classList.remove("hidden");
      els.shiftNotice.classList.add("is-keep");
    } else if (type === "leave") {
      els.shiftNotice.textContent =
        "유급 휴가예요. 기본급과 주휴수당이 정상 인정돼요.";
      els.shiftNotice.classList.remove("hidden");
      els.shiftNotice.classList.add("is-keep");
    } else if (type === "absent") {
      els.shiftNotice.textContent =
        "이날 급여와 해당 주 주휴수당은 계산에서 제외돼요.";
      els.shiftNotice.classList.remove("hidden");
      els.shiftNotice.classList.add("is-drop");
    }
  }

  function open(dateStr, log) {
    const holidayName = App.holidays
      ? App.holidays.getHolidayName(dateStr)
      : null;

    els.modalDateTitle.textContent = holidayName
      ? `${dateStr} (${holidayName}) 근무 입력`
      : `${dateStr} 근무 입력`;
    els.workDateInput.value = dateStr;

    if (log && TYPE_RULES[log.type]) {
      els.shiftTypeSelect.value = log.type;
      if (log.type === "work") {
        setWorkShift(log.shift, false);
        els.isSpecialInput.checked = Boolean(log.isSpecial);
        const defaults = SHIFT_DEFAULTS[els.workShiftInput.value];
        els.startInput.value = log.start || defaults.start;
        els.endInput.value = log.end || defaults.end;
        updateModalFields(false);
      } else {
        setWorkShift("day", false);
        els.isSpecialInput.checked = false;
        updateModalFields(false);
      }
      els.deleteLogBtn.classList.remove("hidden");
    } else {
      // 빈 법정 공휴일을 클릭하면 기본 선택을 '휴무(유급)'로 열어 바로 저장 가능하게 함
      els.shiftTypeSelect.value = holidayName ? "off" : "work";
      setWorkShift("day", false);
      els.isSpecialInput.checked = false;
      updateModalFields(true);
      els.deleteLogBtn.classList.add("hidden");
    }

    els.modal.classList.remove("hidden");
  }

  function close() {
    els.modal.classList.add("hidden");
  }

  function init({ onSaved } = {}) {
    onSavedCallback = onSaved || null;

    els = {
      modal: document.getElementById("workModal"),
      modalDateTitle: document.getElementById("modalDateTitle"),
      workDateInput: document.getElementById("workDateInput"),
      shiftTypeSelect: document.getElementById("shiftTypeInput"),
      workShiftGroup: document.getElementById("workShiftGroup"),
      workShiftInput: document.getElementById("workShiftInput"),
      shiftButtons: document.querySelectorAll(".shift-btn"),
      specialWorkGroup: document.getElementById("specialWorkGroup"),
      isSpecialInput: document.getElementById("isSpecialInput"),
      shiftNotice: document.getElementById("shiftNotice"),
      timeGroup: document.getElementById("timeInputGroup"),
      startInput: document.getElementById("startTimeInput"),
      endInput: document.getElementById("endTimeInput"),
      deleteLogBtn: document.getElementById("deleteLogBtn"),
      closeModalBtn: document.getElementById("closeModalBtn"),
      workLogForm: document.getElementById("workLogForm"),
    };

    // 근무 구분(정상근무/휴무/연차/결근) 변경
    els.shiftTypeSelect.addEventListener("change", () =>
      updateModalFields(true),
    );

    // 주간 / 야간 버튼 클릭 시 활성화 및 기본 시간 자동 전환
    els.shiftButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextShift = btn.dataset.shift;
        if (nextShift === els.workShiftInput.value) return;
        setWorkShift(nextShift, true);
      });
    });

    els.closeModalBtn.addEventListener("click", close);
    els.modal.addEventListener("click", (e) => {
      if (e.target === els.modal) close();
    });

    els.workLogForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const dateStr = els.workDateInput.value;
      const type = els.shiftTypeSelect.value;

      upsertLog(dateStr, {
        type,
        shift: type === "work" ? els.workShiftInput.value : "",
        isSpecial: type === "work" ? els.isSpecialInput.checked : false,
        start: type === "work" ? els.startInput.value : "",
        end: type === "work" ? els.endInput.value : "",
      });

      close();
      if (onSavedCallback) onSavedCallback();
    });

    els.deleteLogBtn.addEventListener("click", () => {
      const dateStr = els.workDateInput.value;
      deleteLog(dateStr);
      close();
      if (onSavedCallback) onSavedCallback();
    });
  }

  App.modal = { init, open, close };
})((window.PayrollApp = window.PayrollApp || {}));
