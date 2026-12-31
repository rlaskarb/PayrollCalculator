/**
 * ============================================================================
 * 출퇴근 월급계산기 - 급여 및 세금 계산 엔진 (logic.js)
 * ----------------------------------------------------------------------------
 * 역할:
 *  1) 일별 출퇴근 기록을 근로시간(기본/연장/특근/야간)으로 분해
 *  2) 달력 월~금 기준 주차별 주휴수당 판정 (월 경계 이월 · 휴무 인정 반영)
 *  3) 월 지급액 집계 및 연도별 4대보험(2026/2027) · 3.3% · 2.2% 공제 계산
 *  4) 상단 KPI, 월급명세서, 주차별 주휴수당 카드 DOM 자동 갱신
 *
 * 연동 이벤트:
 *  - attendanceUpdated (calendar.js 발행: 월 이동, 근무 저장/삭제)
 *  - settingsUpdated   (settings.js 발행: 시급·배수·휴게·소득세·공제방식 변경)
 * ============================================================================
 */
(function (App) {
  /* ==========================================================================
   * 1. 연도별 4대보험 요율 및 사업소득 원천징수 요율 상수
   * ========================================================================== */
  const INSURANCE_RATES_BY_YEAR = {
    2026: {
      yearLabel: 2026,
      nps: 0.0475, // 국민연금 근로자 부담분 (4.75%)
      npsText: "(4.75%)",
      npsMin: 410000, // 기준소득월액 하한
      npsMax: 6590000, // 기준소득월액 상한
      nhis: 0.03595, // 건강보험 근로자 부담분 (3.595%)
      nhisText: "(3.595%)",
      ltciOfNhis: 0.1314, // 장기요양보험 (건강보험료의 13.14%)
      ltciText: "(건보료 × 13.14%)",
      ei: 0.009, // 고용보험 근로자 부담분 (0.9%)
      eiText: "(0.9%)",
    },
    2027: {
      yearLabel: 2027,
      nps: 0.05, // 국민연금 근로자 부담분 (5.0%)
      npsText: "(5.0%)",
      npsMin: 410000,
      npsMax: 6590000,
      nhis: 0.03595, // 건강보험 근로자 부담분 (3.595% 동결)
      nhisText: "(3.595%)",
      ltciOfNhis: 0.139, // 장기요양보험 (건강보험료의 13.90%)
      ltciText: "(건보료 × 13.90%)",
      ei: 0.01, // 고용보험 근로자 부담분 (1.0%)
      eiText: "(1.0%)",
    },
  };

  const FREELANCE_RATES = {
    freelance: {
      badge: "3.3% 공제",
      income: 0.03,
      local: 0.003,
      incomeText: "(3.0%)",
      localText: "(0.3%)",
    },
    freelance22: {
      badge: "2.2% 공제",
      income: 0.02,
      local: 0.002,
      incomeText: "(2.0%)",
      localText: "(0.2%)",
    },
  };

  function getInsuranceRates(year) {
    return year >= 2027
      ? INSURANCE_RATES_BY_YEAR[2027]
      : INSURANCE_RATES_BY_YEAR[2026];
  }

  function getFreelanceRates(taxMode) {
    return taxMode === "freelance22"
      ? FREELANCE_RATES.freelance22
      : FREELANCE_RATES.freelance;
  }

  // 현재 계산 대상 상태 (월 이동 / 공제 탭 전환 시 갱신)
  const state = {
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    taxMode: "insurance", // "insurance" | "freelance" (3.3%) | "freelance22" (2.2%)
  };

  /* ==========================================================================
   * 2. 공통 수학 · 시간 · 날짜 · 포맷 유틸리티
   * ========================================================================== */

  // 원 단위 10원 미만 절사 (4대보험 및 세금 표준 절사 방식)
  const floor10 = (value) => Math.floor(Math.max(0, value) / 10) * 10;

  // 분 단위 절사 (1분 / 10분 / 30분 단위 설정 반영)
  const floorToUnit = (minutes, unit) => {
    const safeUnit = Math.max(1, Number(unit) || 1);
    return Math.floor(Math.max(0, minutes) / safeUnit) * safeUnit;
  };

  // Date 객체 -> "YYYY-MM-DD" 문자열
  function formatDateStr(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  // Date 객체 -> "M/D" 짧은 날짜 표기
  function formatShortDate(dateObj) {
    return `${dateObj.getMonth() + 1}/${dateObj.getDate()}`;
  }

  // "HH:MM" 문자열을 하루 기준 분(0 ~ 1439)으로 변환
  function parseTimeToMin(timeStr) {
    if (!timeStr || !timeStr.includes(":")) return null;
    const [h, m] = timeStr.split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return h * 60 + m;
  }

  // 두 시간 구간 [aStart, aEnd]와 [bStart, bEnd]가 겹치는 분(min) 계산
  function getOverlapMin(aStart, aEnd, bStart, bEnd) {
    return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
  }

  // 분 -> 시간 문자열 ("480" -> "8h", "510" -> "8.5h")
  function formatHours(minutes) {
    const hours = Number((minutes / 60).toFixed(2));
    return `${hours}h`;
  }

  // 숫자 -> 원화 문자열 ("1500000" -> "1,500,000원")
  function formatWon(amount, isMinus = false) {
    const abs = Math.abs(Math.round(amount)).toLocaleString("ko-KR");
    return isMinus ? `-${abs}원` : `${abs}원`;
  }

  // 배수 표시 문자열 (1.5 -> "1.5", 2 -> "2.0")
  function formatRate(rate, isAdditive = false) {
    const numText = Number.isInteger(rate) ? rate.toFixed(1) : String(rate);
    return isAdditive ? `+${numText}` : numText;
  }

  // DOM 텍스트 안전 갱신 헬퍼
  function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  /* ==========================================================================
   * 3. 일별 근로시간 분석 엔진
   * ========================================================================== */
  function calcDayWork(log, settings) {
    const empty = {
      baseMin: 0,
      otMin: 0,
      holMin: 0,
      holOtMin: 0,
      nightMin: 0,
      totalMin: 0,
    };

    if (!log) return empty;

    // 1) 연차: 유급 8시간(480분) 정상근무 인정
    if (log.type === "leave") {
      return { ...empty, baseMin: 480, totalMin: 480 };
    }

    // 2) 휴무 중 법정 공휴일: 유급 8시간(480분) 자동 인정
    if (
      log.type === "off" &&
      App.holidays &&
      App.holidays.isPublicHoliday(log.date)
    ) {
      return { ...empty, baseMin: 480, totalMin: 480 };
    }

    // 3) 반차 (오전/전반 반차: half_am, 오후/후반 반차: half_pm)
    if (log.type === "half_am" || log.type === "half_pm") {
      const LEAVE_MIN = 240;
      let rawStart = parseTimeToMin(log.start);
      let endMin = parseTimeToMin(log.end);
      if (rawStart === null || endMin === null) {
        return { ...empty, baseMin: LEAVE_MIN, totalMin: LEAVE_MIN };
      }

      const isNightShift = log.shift === "night";
      const stdStartBase = parseTimeToMin(settings.stdStart) ?? 510;
      const dinnerCutBase = parseTimeToMin(settings.dinnerCut) ?? 1080;
      const lunchBreakMin = Math.round((settings.lunchBreak || 0) * 60);
      const dinnerBreakMin = Math.round((settings.dinnerBreak || 0) * 60);

      if (isNightShift && log.type === "half_am" && rawStart < 720) {
        rawStart += 1440;
        endMin += 1440;
      }
      if (endMin <= rawStart) {
        endMin += 1440;
      }

      const refStartMin = isNightShift ? stdStartBase + 720 : stdStartBase;
      const secondBreakEndMin = isNightShift
        ? dinnerCutBase + 720
        : dinnerCutBase;

      // A) 오전(전반) 반차
      if (log.type === "half_am") {
        const startMin = rawStart;
        if (endMin <= startMin) {
          return { ...empty, baseMin: LEAVE_MIN, totalMin: LEAVE_MIN };
        }

        const grossMin = endMin - startMin;
        const secondBreakStartMin = secondBreakEndMin - dinnerBreakMin;
        const dinnerDeductMin =
          dinnerBreakMin > 0
            ? getOverlapMin(
                startMin,
                endMin,
                secondBreakStartMin,
                secondBreakEndMin,
              )
            : 0;

        const rawNetMin = Math.max(0, grossMin - dinnerDeductMin);
        const netMin = floorToUnit(rawNetMin, settings.timeUnit);

        let nightRawMin =
          getOverlapMin(startMin, endMin, 0, 360) +
          getOverlapMin(startMin, endMin, 1320, 1800);

        if (dinnerDeductMin > 0 && nightRawMin > 0) {
          const breakInNight = getOverlapMin(
            Math.max(startMin, secondBreakStartMin),
            Math.min(endMin, secondBreakEndMin),
            1320,
            1800,
          );
          nightRawMin -= breakInNight;
        }

        const nightMin = Math.min(
          netMin,
          floorToUnit(Math.max(0, nightRawMin), settings.timeUnit),
        );

        const workBaseMin = Math.min(netMin, 240);
        const otMin = Math.max(0, netMin - 240);
        const baseMin = LEAVE_MIN + workBaseMin;

        return {
          baseMin,
          otMin,
          holMin: 0,
          holOtMin: 0,
          nightMin,
          totalMin: baseMin + otMin,
        };
      }

      // B) 오후(후반) 반차
      const startMin = Math.max(rawStart, refStartMin);
      if (endMin <= startMin) {
        return { ...empty, baseMin: LEAVE_MIN, totalMin: LEAVE_MIN };
      }

      const cappedEndMin = Math.min(endMin, startMin + 240 + lunchBreakMin);
      const grossMin = Math.max(0, cappedEndMin - startMin);

      const lunchDeductMin =
        grossMin > 240 ? Math.min(lunchBreakMin, grossMin - 240) : 0;

      const rawNetMin = Math.max(0, grossMin - lunchDeductMin);
      const netMin = Math.min(240, floorToUnit(rawNetMin, settings.timeUnit));

      let nightRawMin =
        getOverlapMin(startMin, cappedEndMin, 0, 360) +
        getOverlapMin(startMin, cappedEndMin, 1320, 1800);

      if (isNightShift && nightRawMin > 0) {
        nightRawMin -= lunchDeductMin;
      }

      const nightMin = Math.min(
        netMin,
        floorToUnit(Math.max(0, nightRawMin), settings.timeUnit),
      );

      const baseMin = LEAVE_MIN + netMin;
      return {
        baseMin,
        otMin: 0,
        holMin: 0,
        holOtMin: 0,
        nightMin,
        totalMin: baseMin,
      };
    }

    // 4) 일반 무급휴무 / 결근
    if (log.type !== "work") {
      return empty;
    }

    // 5) 정상근무(주간/야간)
    const rawStart = parseTimeToMin(log.start);
    let endMin = parseTimeToMin(log.end);
    if (rawStart === null || endMin === null) return empty;

    if (endMin <= rawStart) {
      endMin += 1440;
    }

    const isNightShift = log.shift === "night";
    const stdStartBase = parseTimeToMin(settings.stdStart) ?? 510;
    const dinnerCutBase = parseTimeToMin(settings.dinnerCut) ?? 1080;

    const refStartMin = isNightShift ? stdStartBase + 720 : stdStartBase;
    const secondBreakEndMin = isNightShift
      ? dinnerCutBase + 720
      : dinnerCutBase;

    const startMin = Math.max(rawStart, refStartMin);
    if (endMin <= startMin) return empty;

    const grossMin = endMin - startMin;

    // 6) 휴게시간 자동 차감
    const lunchBreakMin = Math.round((settings.lunchBreak || 0) * 60);
    const dinnerBreakMin = Math.round((settings.dinnerBreak || 0) * 60);

    const lunchDeductMin =
      grossMin > 240 ? Math.min(lunchBreakMin, grossMin - 240) : 0;

    const secondBreakStartMin = secondBreakEndMin - dinnerBreakMin;
    const dinnerDeductMin =
      dinnerBreakMin > 0
        ? getOverlapMin(
            startMin,
            endMin,
            secondBreakStartMin,
            secondBreakEndMin,
          )
        : 0;

    // 7) 실근로시간 확정 및 시간 인정 단위 절사
    const rawNetMin = Math.max(0, grossMin - lunchDeductMin - dinnerDeductMin);
    const netMin = floorToUnit(rawNetMin, settings.timeUnit);
    if (netMin <= 0) return empty;

    // 8) 야간근로(22:00 ~ 익일 06:00) 시간 계산
    let nightRawMin =
      getOverlapMin(startMin, endMin, 0, 360) +
      getOverlapMin(startMin, endMin, 1320, 1800);

    if (isNightShift && nightRawMin > 0) {
      nightRawMin -= lunchDeductMin;
    }

    if (dinnerDeductMin > 0 && nightRawMin > 0) {
      const breakInNight = getOverlapMin(
        Math.max(startMin, secondBreakStartMin),
        Math.min(endMin, secondBreakEndMin),
        1320,
        1800,
      );
      nightRawMin -= breakInNight;
    }

    const nightMin = Math.min(
      netMin,
      floorToUnit(Math.max(0, nightRawMin), settings.timeUnit),
    );

    // 9) 평일 vs 특근 분기 (8시간 = 480분 기준)
    if (log.isSpecial) {
      const holMin = Math.min(netMin, 480);
      const holOtMin = Math.max(0, netMin - 480);
      return {
        baseMin: 0,
        otMin: 0,
        holMin,
        holOtMin,
        nightMin,
        totalMin: netMin,
      };
    }

    const baseMin = Math.min(netMin, 480);
    const otMin = Math.max(0, netMin - 480);
    return {
      baseMin,
      otMin,
      holMin: 0,
      holOtMin: 0,
      nightMin,
      totalMin: netMin,
    };
  }

  // 하루 1건의 예상 일당(원) 계산 (달력 날짜 칸 표시용)
  function calcDayPay(log, settings) {
    if (!log || !settings) return 0;
    const work = calcDayWork(log, settings);
    const wage = settings.hourlyWage || 0;
    if (wage <= 0) return 0;

    return (
      Math.round((work.baseMin / 60) * wage) +
      Math.round((work.otMin / 60) * wage * settings.otRate) +
      Math.round((work.holMin / 60) * wage * settings.holRate) +
      Math.round((work.holOtMin / 60) * wage * settings.holOtRate) +
      Math.round((work.nightMin / 60) * wage * settings.nightAddRate)
    );
  }

  /* ==========================================================================
   * 4. 주차별 주휴수당 · 주 총근무시간 · 예상 주급 계산 엔진
   *    - full40 : 월~금 40시간 이상 시 8시간 지급
   *    - part15 : 월~일 15시간 이상 시 비례 지급 (최대 8시간)
   *    - none   : 주휴수당 미적용 (주차별 근무시간·예상 주급만 집계)
   * ========================================================================== */
  function evaluateWeekSpan(monDate, allLogs, settings, juhyuType = "full40") {
    const qualifyDays = juhyuType === "part15" ? 7 : 5;

    let baseMin = 0; // 주휴 판정 대상 기본근로 (정상근무 + 연차 + 공휴일)
    let offCreditMin = 0; // 일반 무급 휴무(off)의 주휴 인정 보정 시간
    let specialCreditMin = 0; // 특근의 주휴 인정 시간 (일 8h 이내)
    let unpaidOffDays = 0; // 일반 무급 휴무 일수
    let hasActualWork = false; // 실제 출근 1일 이상 여부
    let hasAbsent = false; // 결근 1일 이상 여부
    let weekWorkedMin = 0; // 월~일 7일간 전체 총근무시간 (잔업·특근 포함)
    let weekDayPay = 0; // 월~일 7일간 일당 합계 (주휴수당 제외)
    const rawWeekLogs = [];

    for (let offset = 0; offset < 7; offset++) {
      const curDate = new Date(
        monDate.getFullYear(),
        monDate.getMonth(),
        monDate.getDate() + offset,
      );
      const dateStr = formatDateStr(curDate);
      const rawLog = allLogs[dateStr];
      if (!rawLog) continue;

      const logWithDate = { date: dateStr, ...rawLog };
      const work = calcDayWork(logWithDate, settings);

      // 1) 일주일(월~일) 총근무시간 및 일당 합계는 기준과 무관하게 7일 전체 집계
      weekWorkedMin += work.totalMin;
      weekDayPay += calcDayPay(logWithDate, settings);

      // 2) 주휴수당 판정 대상 기간 (full40: 월~금 5일 / part15: 월~일 7일)
      if (offset >= qualifyDays) continue;

      rawWeekLogs.push(logWithDate);

      if (logWithDate.countsForWeeklyHoliday === false) {
        hasAbsent = true;
      }

      baseMin += work.baseMin;

      const isPublicHoliday =
        App.holidays && App.holidays.isPublicHoliday(dateStr);

      if (
        logWithDate.type === "work" ||
        logWithDate.type === "half_am" ||
        logWithDate.type === "half_pm"
      ) {
        hasActualWork = true;
        if (logWithDate.isSpecial) {
          specialCreditMin += isPublicHoliday
            ? Math.max(work.holMin, 480)
            : work.holMin;
        }
      }

      if (logWithDate.type === "off" && !isPublicHoliday) {
        offCreditMin += 480;
        unpaidOffDays += 1;
      }
    }

    if (
      window.SalaryCalendar &&
      !window.SalaryCalendar.isWeeklyHolidayEligible(rawWeekLogs)
    ) {
      hasAbsent = true;
    }

    return {
      baseMin,
      qualifyMin: baseMin + offCreditMin + specialCreditMin,
      unpaidOffDays,
      hasActualWork,
      hasAbsent,
      weekWorkedMin,
      weekDayPay,
    };
  }

  function calcWeeklyHoliday(year, month, allLogs, settings) {
    const lastDate = new Date(year, month, 0).getDate();
    const juhyuType = settings.juhyuType || "full40";
    const wage = settings.hourlyWage || 0;
    const weeks = [];
    let weekNo = 0;
    let lastSundayDay = 0;
    let eligibleWeeks = 0;
    let totalJuhyuMin = 0;

    for (let day = 1; day <= lastDate; day++) {
      const d = new Date(year, month - 1, day);
      if (d.getDay() !== 0) continue; // 일요일(주휴일) 귀속 기준

      weekNo += 1;
      lastSundayDay = day;

      const monDate = new Date(year, month - 1, day - 6);
      const endDate =
        juhyuType === "part15"
          ? new Date(year, month - 1, day) // 월~일
          : new Date(year, month - 1, day - 2); // 월~금
      const evalResult = evaluateWeekSpan(
        monDate,
        allLogs,
        settings,
        juhyuType,
      );

      let status = "wait";
      let badgeText = "대기";
      let grantedMin = 0;

      if (juhyuType === "none") {
        status = "wait";
        badgeText = "미적용";
      } else if (evalResult.hasAbsent) {
        status = "absent";
        badgeText = "제외";
      } else if (juhyuType === "part15") {
        // 주 15시간(900분) 이상 시 비례 지급: (주 소정근로 / 40) * 8 = min(시간, 40h) / 5
        if (evalResult.qualifyMin >= 900 && evalResult.hasActualWork) {
          status = "pass";
          badgeText = "지급";
          grantedMin = Math.round(Math.min(evalResult.qualifyMin, 2400) / 5);
          eligibleWeeks += 1;
          totalJuhyuMin += grantedMin;
        } else if (evalResult.qualifyMin >= 900 && !evalResult.hasActualWork) {
          status = "short";
          badgeText = "출근 없음";
        } else if (evalResult.qualifyMin > 0) {
          status = "short";
          badgeText = "미달";
        }
      } else {
        // 기본 풀타임: 월~금 40시간(2400분) 이상 시 8시간(480분) 지급
        if (evalResult.qualifyMin >= 2400 && evalResult.hasActualWork) {
          status = "pass";
          badgeText = "지급";
          grantedMin = 480;
          eligibleWeeks += 1;
          totalJuhyuMin += 480;
        } else if (evalResult.qualifyMin >= 2400 && !evalResult.hasActualWork) {
          status = "short";
          badgeText = "출근 없음";
        } else if (evalResult.qualifyMin > 0) {
          status = "short";
          badgeText = "미달";
        }
      }

      const juhyuPay = Math.round((grantedMin / 60) * wage);

      weeks.push({
        weekNo,
        juhyuType,
        label: `${weekNo}주차 (${formatShortDate(monDate)}~${formatShortDate(endDate)})`,
        baseMin: evalResult.baseMin,
        qualifyMin: evalResult.qualifyMin,
        unpaidOffDays: evalResult.unpaidOffDays,
        weekWorkedMin: evalResult.weekWorkedMin,
        weekGrossPay: evalResult.weekDayPay + juhyuPay,
        status,
        badgeText,
        grantedMin,
      });
    }

    // 월말 마지막 일요일 이후 남은 기간 (다음 달 이월)
    if (lastSundayDay < lastDate) {
      const carryMon = new Date(year, month - 1, lastSundayDay + 1);
      const carryEnd =
        juhyuType === "part15"
          ? new Date(year, month - 1, lastSundayDay + 7)
          : new Date(year, month - 1, lastSundayDay + 5);
      const nextMonthNum = month === 12 ? 1 : month + 1;
      const carryEval = evaluateWeekSpan(
        carryMon,
        allLogs,
        settings,
        juhyuType,
      );

      weeks.push({
        weekNo: weekNo + 1,
        juhyuType,
        label: `이월 (${formatShortDate(carryMon)}~${formatShortDate(carryEnd)})`,
        baseMin: carryEval.baseMin,
        qualifyMin: carryEval.qualifyMin,
        unpaidOffDays: carryEval.unpaidOffDays,
        weekWorkedMin: carryEval.weekWorkedMin,
        weekGrossPay: carryEval.weekDayPay,
        status: "carryover",
        badgeText: juhyuType === "none" ? "월말" : `${nextMonthNum}월 지급`,
        grantedMin: 0,
      });
    }

    return { weeks, eligibleWeeks, totalJuhyuMin };
  }

  /* ==========================================================================
   * 5. 월간 지급 내역(세전) 집계 엔진
   * ========================================================================== */
  function calcMonthlyEarnings(year, month, logs, allLogs, settings) {
    const dayResults = logs.map((log) => ({
      day: Number(log.date.split("-")[2]),
      log,
      work: calcDayWork(log, settings),
    }));

    const totals = dayResults.reduce(
      (acc, { work }) => {
        acc.baseMin += work.baseMin;
        acc.otMin += work.otMin;
        acc.holMin += work.holMin;
        acc.holOtMin += work.holOtMin;
        acc.nightMin += work.nightMin;
        acc.workedTotalMin += work.totalMin;
        return acc;
      },
      {
        baseMin: 0,
        otMin: 0,
        holMin: 0,
        holOtMin: 0,
        nightMin: 0,
        workedTotalMin: 0,
      },
    );

    const weekly = calcWeeklyHoliday(year, month, allLogs, settings);

    const wage = settings.hourlyWage || 0;
    const payBase = Math.round((totals.baseMin / 60) * wage);
    const payJuhyu = Math.round((weekly.totalJuhyuMin / 60) * wage);
    const payOt = Math.round((totals.otMin / 60) * wage * settings.otRate);
    const payHol = Math.round((totals.holMin / 60) * wage * settings.holRate);
    const payHolOt = Math.round(
      (totals.holOtMin / 60) * wage * settings.holOtRate,
    );
    const payNightAdd = Math.round(
      (totals.nightMin / 60) * wage * settings.nightAddRate,
    );

    // 만근수당 계산 (일급 1일 고정 / 월차 차감형)
    const hasAbsentInMonth = logs.some(
      (l) => l.type === "absent" || l.countsForWeeklyHoliday === false,
    );
    const hasActualWorkInMonth = logs.some(
      (l) => l.type === "work" || l.type === "half_am" || l.type === "half_pm",
    );

    let payFullAttend = 0;
    let fullAttendLabel = "(미적용)";

    if (settings.fullAttendType === "day8") {
      if (hasAbsentInMonth) {
        fullAttendLabel = "(결근으로 제외)";
      } else if (hasActualWorkInMonth) {
        payFullAttend = Math.round(8 * wage);
        fullAttendLabel = "(만근 달성 · 8h)";
      } else {
        fullAttendLabel = "(출근 대기)";
      }
    } else if (settings.fullAttendType === "month_leave") {
      if (hasAbsentInMonth) {
        fullAttendLabel = "(결근으로 제외)";
      } else if (!hasActualWorkInMonth) {
        fullAttendLabel = "(출근 대기)";
      } else {
        const usedLeaveHours = logs.reduce((sum, l) => {
          if (l.type === "leave") return sum + 8;
          if (l.type === "half_am" || l.type === "half_pm") return sum + 4;
          return sum;
        }, 0);
        const remainHours = Math.max(0, 8 - usedLeaveHours);

        if (remainHours === 8) {
          payFullAttend = Math.round(8 * wage);
          fullAttendLabel = "(만근 달성 · 8h)";
        } else if (remainHours > 0) {
          payFullAttend = Math.round(remainHours * wage);
          fullAttendLabel = `(반차 차감 · ${remainHours}h)`;
        } else {
          fullAttendLabel = "(연차·반차 소진)";
        }
      }
    }

    const grossPay =
      payBase +
      payJuhyu +
      payOt +
      payHol +
      payHolOt +
      payNightAdd +
      payFullAttend;

    const totalRecognizedMin = totals.workedTotalMin + weekly.totalJuhyuMin;

    return {
      ...totals,
      weekly,
      totalRecognizedMin,
      payBase,
      payJuhyu,
      payOt,
      payHol,
      payHolOt,
      payNightAdd,
      payFullAttend,
      fullAttendLabel,
      grossPay,
    };
  }

  /* ==========================================================================
   * 6. 세금 및 공제 계산 엔진 (2026·2027 4대보험 / 3.3% / 2.2%)
   * ========================================================================== */
  function estimateMonthlyIncomeTax(
    taxableMonthly,
    dependents = 1,
    monthlyNps = 0,
  ) {
    if (taxableMonthly < 1060000) return 0;

    const annual = taxableMonthly * 12;
    const familyCount = Math.max(1, Math.min(11, Math.floor(dependents || 1)));

    let earnedDed = 0;
    if (annual <= 5000000) {
      earnedDed = annual * 0.7;
    } else if (annual <= 15000000) {
      earnedDed = 3500000 + (annual - 5000000) * 0.4;
    } else if (annual <= 45000000) {
      earnedDed = 7500000 + (annual - 15000000) * 0.15;
    } else if (annual <= 100000000) {
      earnedDed = 12000000 + (annual - 45000000) * 0.05;
    } else {
      earnedDed = Math.min(20000000, 14750000 + (annual - 100000000) * 0.02);
    }

    const personalDed = familyCount * 1500000;
    const pensionDed = monthlyNps * 12;

    let specialDed = 0;
    if (familyCount === 1) {
      if (annual <= 30000000) specialDed = 3100000 + annual * 0.04;
      else if (annual <= 45000000)
        specialDed = 3100000 + annual * 0.04 - (annual - 30000000) * 0.05;
      else if (annual <= 70000000) specialDed = 3100000 + annual * 0.015;
      else specialDed = 3100000 + annual * 0.005;
    } else if (familyCount === 2) {
      if (annual <= 30000000) specialDed = 3600000 + annual * 0.04;
      else if (annual <= 45000000)
        specialDed = 3600000 + annual * 0.04 - (annual - 30000000) * 0.05;
      else if (annual <= 70000000) specialDed = 3600000 + annual * 0.02;
      else specialDed = 3600000 + annual * 0.01;
    } else {
      if (annual <= 30000000) specialDed = 5000000 + annual * 0.07;
      else if (annual <= 45000000)
        specialDed = 5000000 + annual * 0.07 - (annual - 30000000) * 0.05;
      else if (annual <= 70000000) specialDed = 5000000 + annual * 0.05;
      else specialDed = 5000000 + annual * 0.03;
    }

    const taxBase = Math.max(
      0,
      annual - earnedDed - personalDed - pensionDed - specialDed,
    );

    let calcTax = 0;
    if (taxBase <= 14000000) {
      calcTax = taxBase * 0.06;
    } else if (taxBase <= 50000000) {
      calcTax = 840000 + (taxBase - 14000000) * 0.15;
    } else if (taxBase <= 88000000) {
      calcTax = 6240000 + (taxBase - 50000000) * 0.24;
    } else if (taxBase <= 150000000) {
      calcTax = 15360000 + (taxBase - 88000000) * 0.35;
    } else if (taxBase <= 300000000) {
      calcTax = 37060000 + (taxBase - 150000000) * 0.38;
    } else {
      calcTax = 94060000 + (taxBase - 300000000) * 0.4;
    }

    const rawCredit =
      calcTax <= 1300000 ? calcTax * 0.55 : 715000 + (calcTax - 1300000) * 0.3;

    let creditCap = 740000;
    if (annual > 70000000) {
      creditCap = Math.max(500000, 660000 - (annual - 70000000) * 0.5);
    } else if (annual > 33000000) {
      creditCap = Math.max(660000, 740000 - (annual - 33000000) * 0.008);
    }

    const annualTax = Math.max(0, calcTax - Math.min(rawCredit, creditCap));
    return floor10(annualTax / 12);
  }

  // 모드 A: 4대보험 + 근로소득세/지방소득세 (달력 연도별 요율 자동 적용)
  function calcInsuranceDeduction(grossPay, settings, year = state.year) {
    if (grossPay <= 0) {
      return { nps: 0, nhis: 0, ltci: 0, ei: 0, incomeTotal: 0, total: 0 };
    }

    const rates = getInsuranceRates(year);
    const taxable = Math.max(0, grossPay - (settings.nonTaxable || 0));
    const npsBase = Math.min(Math.max(taxable, rates.npsMin), rates.npsMax);

    const nps = taxable > 0 ? floor10(npsBase * rates.nps) : 0;
    const nhis = floor10(taxable * rates.nhis);
    const ltci = floor10(nhis * rates.ltciOfNhis);
    const ei = floor10(taxable * rates.ei);

    const incomeTax =
      settings.manualIncomeTax > 0
        ? floor10(settings.manualIncomeTax)
        : estimateMonthlyIncomeTax(taxable, settings.dependents, nps);
    const localTax = floor10(incomeTax * 0.1);
    const incomeTotal = incomeTax + localTax;

    return {
      nps,
      nhis,
      ltci,
      ei,
      incomeTotal,
      total: nps + nhis + ltci + ei + incomeTotal,
    };
  }

  // 모드 B: 3.3% / 2.2% 원천징수 계산
  function calcFreelanceDeduction(
    grossPay,
    settings = {},
    taxMode = state.taxMode,
  ) {
    if (grossPay <= 0) {
      return { bizIncome: 0, bizLocal: 0, total: 0 };
    }
    const rates = getFreelanceRates(taxMode);
    const taxable = Math.max(0, grossPay - (settings.nonTaxable || 0));
    const bizIncome = floor10(taxable * rates.income);
    const bizLocal = floor10(taxable * rates.local);
    return { bizIncome, bizLocal, total: bizIncome + bizLocal };
  }

  /* ==========================================================================
   * 7. 화면(DOM) 렌더링 함수
   * ========================================================================== */
  function syncDeductionUI(taxMode, year) {
    const isInsurance = taxMode === "insurance";
    const insList = document.getElementById("deductInsurance");
    const freeList = document.getElementById("deductFreelance");

    if (insList) insList.classList.toggle("hidden", !isInsurance);
    if (freeList) freeList.classList.toggle("hidden", isInsurance);

    const insRates = getInsuranceRates(year);
    setText("rateNps", insRates.npsText);
    setText("rateNhis", insRates.nhisText);
    setText("rateLtci", insRates.ltciText);
    setText("rateEi", insRates.eiText);

    if (isInsurance) {
      setText("taxModeBadge", `${insRates.yearLabel} 4대보험`);
    } else {
      const freeRates = getFreelanceRates(taxMode);
      setText("taxModeBadge", freeRates.badge);
      setText("rateBizIncome", freeRates.incomeText);
      setText("rateBizLocal", freeRates.localText);
    }
  }

  function renderResults(earnings, deduction, settings) {
    const netPay = Math.max(0, earnings.grossPay - deduction.total);

    // 7-1) 상단 요약 KPI 카드 4개
    setText("kpiNetPay", formatWon(netPay));
    setText("kpiGrossPay", formatWon(earnings.grossPay));
    setText("kpiTotalTax", formatWon(deduction.total, true));
    setText("kpiTotalHours", formatHours(earnings.totalRecognizedMin));

    // 7-2) 지급 내역 (세전)
    setText(
      "lblBaseHours",
      `(${formatHours(earnings.baseMin)} · 연차·공휴일 포함)`,
    );
    setText("payBase", formatWon(earnings.payBase));

    setText(
      "lblJuhyuHours",
      settings.juhyuType === "none"
        ? "(미적용)"
        : `(${earnings.weekly.eligibleWeeks}주 · ${formatHours(earnings.weekly.totalJuhyuMin)})`,
    );
    setText("payJuhyu", formatWon(earnings.payJuhyu));

    setText(
      "lblOtHours",
      `(${formatHours(earnings.otMin)} × ${formatRate(settings.otRate)}배)`,
    );
    setText("payOt", formatWon(earnings.payOt));

    setText(
      "lblHolHours",
      `(${formatHours(earnings.holMin)} × ${formatRate(settings.holRate)}배)`,
    );
    setText("payHol", formatWon(earnings.payHol));

    setText(
      "lblHolOtHours",
      `(${formatHours(earnings.holOtMin)} × ${formatRate(settings.holOtRate)}배)`,
    );
    setText("payHolOt", formatWon(earnings.payHolOt));

    setText(
      "lblNightAddHours",
      `(${formatHours(earnings.nightMin)} × ${formatRate(settings.nightAddRate, true)}배)`,
    );
    setText("payNightAdd", formatWon(earnings.payNightAdd));

    setText("lblFullAttend", earnings.fullAttendLabel);
    setText("payFullAttend", formatWon(earnings.payFullAttend));

    setText("sumGross", formatWon(earnings.grossPay));

    // 7-3) 공제 내역 UI 및 금액 반영
    syncDeductionUI(state.taxMode, state.year);
    if (state.taxMode === "insurance") {
      setText("taxNps", formatWon(deduction.nps));
      setText("taxNhis", formatWon(deduction.nhis));
      setText("taxLtci", formatWon(deduction.ltci));
      setText("taxEi", formatWon(deduction.ei));
      setText("taxIncome", formatWon(deduction.incomeTotal));
    } else {
      setText("taxBizIncome", formatWon(deduction.bizIncome));
      setText("taxBizLocal", formatWon(deduction.bizLocal));
    }
    setText("sumDeduction", formatWon(deduction.total, true));

    // 7-4) 주차별 주휴수당 · 주급 카드
    renderWeekSummary(earnings.weekly.weeks, settings);
  }

  function renderWeekSummary(weeks, settings = {}) {
    const container = document.getElementById("weekSummary");
    if (!container) return;

    const juhyuType = settings.juhyuType || "full40";
    const ruleTextMap = {
      full40: "평일 40h↑ · 주휴 8h (세전)",
      part15: "주 15h↑ 비례 · 교대/알바 (세전)",
      none: "주휴 미적용 · 세전 주급",
    };
    setText("weekRuleSubtitle", ruleTextMap[juhyuType] || ruleTextMap.full40);

    container.innerHTML = weeks
      .map((w) => {
        const chipClass = `week-chip is-${w.status}${w.status === "pass" ? " pass" : ""}`;

        // 주휴 판정 기준 표시
        let mainHoursHtml = "";
        if (juhyuType === "none") {
          mainHoursHtml = `<strong class="num">총 ${formatHours(w.weekWorkedMin)}</strong>`;
        } else if (juhyuType === "part15") {
          const grantNote =
            w.grantedMin > 0
              ? ` <span class="week-juhyu-grant">(+${formatHours(w.grantedMin)})</span>`
              : "";
          mainHoursHtml = `<strong class="num">${formatHours(w.qualifyMin)} / 15h↑${grantNote}</strong>`;
        } else {
          mainHoursHtml = `<strong class="num">${formatHours(w.qualifyMin)} / 40h</strong>`;
        }

        // 휴무 안내 문구 축약
        const subNote =
          juhyuType !== "none" && w.unpaidOffDays > 0
            ? `<span class="slip-sub week-sub-note">휴무 ${w.unpaidOffDays}일 포함</span>`
            : "";

        // 하단 라벨 축약 (주 총근무 -> 총근무 / 예상 주급 -> 주급)
        const payLabel = w.status === "carryover" ? "이월 주급" : "주급";

        return `
          <div class="${chipClass}">
            <div class="week-chip-top">
              <span class="week-label">${w.label}</span>
              <span
                class="badge week-badge is-${w.status}"
                title="${w.badgeText}"
                aria-label="${w.badgeText}"
              >
                <span class="status-dot" aria-hidden="true"></span>
                <span class="badge-text">${w.badgeText}</span>
              </span>
            </div>
            ${mainHoursHtml}
            ${subNote}
            <div class="week-meta-list">
              <div class="week-meta-row">
                <span>주 총근무</span>
                <strong class="num">${formatHours(w.weekWorkedMin)}</strong>
              </div>
              <div class="week-meta-row">
                <span>${payLabel}</span>
                <strong class="num week-pay-val">${formatWon(w.weekGrossPay)}</strong>
              </div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  /* ==========================================================================
   * 8. 통합 재계산 실행 및 이벤트 연결
   * ========================================================================== */
  function syncTargetMonthFromDom() {
    if (App.calendar && typeof App.calendar.getCurrentMonth === "function") {
      const { year, month } = App.calendar.getCurrentMonth();
      state.year = year;
      state.month = month;
      return;
    }

    const targetVal = document.getElementById("targetMonth")?.value;
    if (targetVal && targetVal.includes("-")) {
      const [y, m] = targetVal.split("-").map(Number);
      if (y && m) {
        state.year = y;
        state.month = m;
      }
    }
  }

  function recalcAll() {
    if (!window.SalaryCalendar) return;

    const settings = window.SalaryCalendar.getSettings();
    state.taxMode = settings.taxMode || "insurance";

    const logs = window.SalaryCalendar.getLogsByMonth(state.year, state.month);
    const allLogs = window.SalaryCalendar.getAllLogs();

    const earnings = calcMonthlyEarnings(
      state.year,
      state.month,
      logs,
      allLogs,
      settings,
    );
    const deduction =
      state.taxMode === "insurance"
        ? calcInsuranceDeduction(earnings.grossPay, settings, state.year)
        : calcFreelanceDeduction(earnings.grossPay, settings, state.taxMode);

    renderResults(earnings, deduction, settings);
  }

  // 상단 4대보험 / 3.3% / 2.2% 탭 클릭 시 settings.js에 월별 저장
  function bindTaxToggle() {
    const toggleBtns = document.querySelectorAll(".tax-toggle button");
    toggleBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.mode || "insurance";
        if (App.settings && typeof App.settings.setTaxMode === "function") {
          App.settings.setTaxMode(nextMode);
        } else {
          state.taxMode = nextMode;
          recalcAll();
        }
      });
    });
  }

  // 달력 변경(월 이동 · 입력 · 삭제) 감지
  window.addEventListener("attendanceUpdated", (e) => {
    if (e.detail && e.detail.year && e.detail.month) {
      state.year = e.detail.year;
      state.month = e.detail.month;
    }
    recalcAll();
  });

  // 상단 근무·급여 설정 및 공제방식 변경 감지
  window.addEventListener("settingsUpdated", () => {
    recalcAll();
  });

  // 초기 페이지 로드 시 탭 연결 및 최초 1회 계산 실행
  document.addEventListener("DOMContentLoaded", () => {
    bindTaxToggle();
    syncTargetMonthFromDom();
    recalcAll();
  });

  App.logic = {
    recalcAll,
    calcDayWork,
    calcDayPay,
    calcMonthlyEarnings,
    calcInsuranceDeduction,
    calcFreelanceDeduction,
  };
})((window.PayrollApp = window.PayrollApp || {}));
