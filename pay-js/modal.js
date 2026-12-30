(function (App) {
  const { SHIFT_DEFAULTS, TYPE_RULES, upsertLog, deleteLog } = App.storage;

  let els = {};
  let onSavedCallback = null;

  function getDefaultTimes(shift) {
    if (App.settings && App.settings.getDefaultShiftTimes) {
      return App.settings.getDefaultShiftTimes(shift);
    }
    return SHIFT_DEFAULTS[shift] || SHIFT_DEFAULTS.day;
  }

  function getDefaultHalfTimes(shift, period) {
    if (App.settings && App.settings.getDefaultHalfShiftTimes) {
      return App.settings.getDefaultHalfShiftTimes(shift, period);
    }
    if (shift === "night") {
      return period === "pm"
        ? { start: "20:30", end: "00:30" }
        : { start: "01:30", end: "05:30" };
    }
    return period === "pm"
      ? { start: "08:30", end: "12:30" }
      : { start: "13:30", end: "17:30" };
  }

  function applyDefaultTimesForCurrentType() {
    const type = els.shiftTypeSelect.value;
    const shift = els.workShiftInput.value;

    if (type === "half") {
      const defaults = getDefaultHalfTimes(shift, els.halfPeriodInput.value);
      els.startInput.value = defaults.start;
      els.endInput.value = defaults.end;
      return;
    }

    const defaults = getDefaultTimes(shift);
    els.startInput.value = defaults.start;
    els.endInput.value = defaults.end;
  }

  function updateHalfButtonLabels() {
    const isNight = els.workShiftInput.value === "night";
    els.halfButtons.forEach((btn) => {
      if (btn.dataset.half === "am") {
        btn.textContent = isNight ? "전반 반차" : "오전 반차";
      } else {
        btn.textContent = isNight ? "후반 반차" : "오후 반차";
      }
    });
  }

  function updateHalfNotice() {
    const isPm = els.halfPeriodInput.value === "pm";
    els.shiftNotice.textContent = isPm
      ? "오후(후반) 유급 4시간이 인정돼요. 전반 실근로(최대 4시간)와 합산해 기본 8시간으로 계산돼요."
      : "오전(전반) 유급 4시간이 인정돼요. 실근로 4시간 초과분(잔업)은 연장 배수가 적용돼요.";
    els.shiftNotice.classList.remove("hidden", "is-drop");
    els.shiftNotice.classList.add("is-keep");
  }

  function setWorkShift(shift, applyDefaults = false) {
    const validShift = shift === "night" ? "night" : "day";
    els.workShiftInput.value = validShift;

    els.shiftButtons.forEach((btn) => {
      const isActive = btn.dataset.shift === validShift;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });

    updateHalfButtonLabels();
    if (applyDefaults) applyDefaultTimesForCurrentType();
  }

  function setHalfPeriod(period, applyDefaults = false) {
    const validPeriod = period === "pm" ? "pm" : "am";
    els.halfPeriodInput.value = validPeriod;

    els.halfButtons.forEach((btn) => {
      const isActive = btn.dataset.half === validPeriod;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });

    if (els.shiftTypeSelect.value === "half") {
      updateHalfNotice();
      if (applyDefaults) applyDefaultTimesForCurrentType();
    }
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
      els.halfPeriodGroup.classList.add("hidden");
      els.specialWorkGroup.style.display = "flex";
      els.timeGroup.style.display = "grid";
      if (applyDefaults) {
        applyDefaultTimesForCurrentType();
        if (holidayName) {
          els.isSpecialInput.checked = true;
        }
      }
      return;
    }

    if (type === "half") {
      els.workShiftGroup.style.display = "";
      els.halfPeriodGroup.classList.remove("hidden");
      els.specialWorkGroup.style.display = "none";
      els.timeGroup.style.display = "grid";
      updateHalfButtonLabels();
      updateHalfNotice();
      if (applyDefaults) {
        applyDefaultTimesForCurrentType();
      }
      return;
    }

    // 휴무 / 연차 / 결근: 교대·반차·특근·시간 입력칸 숨김
    els.workShiftGroup.style.display = "none";
    els.halfPeriodGroup.classList.add("hidden");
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
      if (log.type === "work") {
        els.shiftTypeSelect.value = "work";
        setWorkShift(log.shift, false);
        setHalfPeriod("am", false);
        els.isSpecialInput.checked = Boolean(log.isSpecial);
        const defaults = getDefaultTimes(els.workShiftInput.value);
        els.startInput.value = log.start || defaults.start;
        els.endInput.value = log.end || defaults.end;
        updateModalFields(false);
      } else if (log.type === "half_am" || log.type === "half_pm") {
        els.shiftTypeSelect.value = "half";
        setWorkShift(log.shift, false);
        setHalfPeriod(log.type === "half_pm" ? "pm" : "am", false);
        els.isSpecialInput.checked = false;
        const defaults = getDefaultHalfTimes(
          els.workShiftInput.value,
          els.halfPeriodInput.value,
        );
        els.startInput.value = log.start || defaults.start;
        els.endInput.value = log.end || defaults.end;
        updateModalFields(false);
      } else {
        els.shiftTypeSelect.value = log.type;
        setWorkShift("day", false);
        setHalfPeriod("am", false);
        els.isSpecialInput.checked = false;
        updateModalFields(false);
      }
      els.deleteLogBtn.classList.remove("hidden");
    } else {
      // 빈 법정 공휴일을 클릭하면 기본 선택을 '휴무(유급)'로 열어 바로 저장 가능하게 함
      els.shiftTypeSelect.value = holidayName ? "off" : "work";
      setWorkShift("day", false);
      setHalfPeriod("am", false);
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
      halfPeriodGroup: document.getElementById("halfPeriodGroup"),
      halfPeriodInput: document.getElementById("halfPeriodInput"),
      halfButtons: document.querySelectorAll(".half-btn"),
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

    // 근무 구분(정상근무/반차/휴무/연차/결근) 변경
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

    // 오전(전반) / 오후(후반) 반차 버튼 클릭 시 기본 시간 자동 전환
    els.halfButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextHalf = btn.dataset.half;
        if (nextHalf === els.halfPeriodInput.value) return;
        setHalfPeriod(nextHalf, true);
      });
    });

    els.closeModalBtn.addEventListener("click", close);
    els.modal.addEventListener("click", (e) => {
      if (e.target === els.modal) close();
    });

    els.workLogForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const dateStr = els.workDateInput.value;
      const selectedType = els.shiftTypeSelect.value;

      if (selectedType === "half") {
        const halfType =
          els.halfPeriodInput.value === "pm" ? "half_pm" : "half_am";
        upsertLog(dateStr, {
          type: halfType,
          shift: els.workShiftInput.value,
          isSpecial: false,
          start: els.startInput.value,
          end: els.endInput.value,
        });
      } else {
        upsertLog(dateStr, {
          type: selectedType,
          shift: selectedType === "work" ? els.workShiftInput.value : "",
          isSpecial:
            selectedType === "work" ? els.isSpecialInput.checked : false,
          start: selectedType === "work" ? els.startInput.value : "",
          end: selectedType === "work" ? els.endInput.value : "",
        });
      }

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
