/**
 * ============================================================================
 * 출퇴근 월급계산기 - 급여 및 세금 계산 엔진 (logic.js)
 * ----------------------------------------------------------------------------
 * 역할:
 *  1) 일별 출퇴근 기록을 근로시간(기본/연장/특근/야간)으로 분해
 *  2) 달력 월~금 기준 주차별 주휴수당 판정 (월 경계 이월 · 휴무 인정 반영)
 *  3) 월 지급액 집계 및 4대보험(간이세액 포함) / 3.3% 공제 계산
 *  4) 상단 KPI, 월급명세서, 주차별 주휴수당 카드 DOM 자동 갱신
 *
 * 연동 이벤트:
 *  - attendanceUpdated (calendar.js 발행: 월 이동, 근무 저장/삭제)
 *  - settingsUpdated   (settings.js 발행: 시급·배수·휴게·소득세 변경)
 * ============================================================================
 */
(function (App) {
  /* ==========================================================================
   * 1. 연도별 요율 상수 및 상태 관리
   *    - 매년 4대보험 요율이 바뀌면 RATES_2026 값만 수정하면 됩니다.
   * ========================================================================== */
  const RATES_2026 = {
    nps: 0.0475, // 국민연금 근로자 부담분 (4.75%)
    npsMin: 410000, // 기준소득월액 하한
    npsMax: 6590000, // 기준소득월액 상한
    nhis: 0.03595, // 건강보험 근로자 부담분 (3.595%)
    ltciOfNhis: 0.1314, // 장기요양보험 (건강보험료의 13.14%)
    ei: 0.009, // 고용보험 근로자 부담분 (0.9%)
    freelanceIncome: 0.03, // 3.3% 사업소득세 (3.0%)
    freelanceLocal: 0.003, // 3.3% 지방소득세 (0.3%)
  };

  // 현재 계산 대상 상태 (월 이동 / 공제 탭 전환 시 갱신)
  const state = {
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    taxMode: "insurance", // "insurance" (4대보험) | "freelance" (3.3%)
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

  // Date 객체 -> "YYYY-MM-DD" 문자열 (전달/다음달/연도 경계 자동 처리)
  function formatDateStr(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  // Date 객체 -> "M/D" 짧은 날짜 표기 (예: "11/30", "12/4")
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
   *    - 하루 출퇴근 로그 1건을 기본/연장/특근기본/특근초과/야간(분)으로 분해
   * ========================================================================== */
  function calcDayWork(log, settings) {
    const empty = {
      baseMin: 0, // 평일 기본근로 (연차·반차·공휴일 포함, 1.0배)
      otMin: 0, // 평일 연장근로 (otRate)
      holMin: 0, // 특근 기본 8h 이내 (holRate)
      holOtMin: 0, // 특근 초과 8h 초과 (holOtRate)
      nightMin: 0, // 야간 가산 22:00~06:00 (nightAddRate)
      totalMin: 0, // 하루 총 인정 근로시간 (야간 중복 제외)
    };

    if (!log) return empty;

    // 1) 연차: 유급 8시간(480분) 정상근무 인정
    if (log.type === "leave") {
      return { ...empty, baseMin: 480, totalMin: 480 };
    }

    // 2) 휴무 중 법정 공휴일(예: 12/25 성탄절): 유급 8시간(480분) 자동 인정
    if (
      log.type === "off" &&
      App.holidays &&
      App.holidays.isPublicHoliday(log.date)
    ) {
      return { ...empty, baseMin: 480, totalMin: 480 };
    }

    // 3) 반차 (오전/전반 반차: half_am, 오후/후반 반차: half_pm)
    if (log.type === "half_am" || log.type === "half_pm") {
      const LEAVE_MIN = 240; // 유급 반차 4시간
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

      // 야간 전반 반차(예: 01:30~05:30)는 자정 이후 출근이므로 익일(+24시간)로 보정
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

      // A) 오전(전반) 반차: 유급 4h 인정 + 실근로 4h 기본 + 4h 초과 잔업은 1.5배 연장
      if (log.type === "half_am") {
        const startMin = rawStart;
        if (endMin <= startMin) {
          return { ...empty, baseMin: LEAVE_MIN, totalMin: LEAVE_MIN };
        }

        const grossMin = endMin - startMin;
        // 점심(야식)은 이미 지나고 출근하므로 차감 제외, 잔업 전 석식(조식)만 차감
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

        const workBaseMin = Math.min(netMin, 240); // 실근로 기본 4시간
        const otMin = Math.max(0, netMin - 240); // 4시간 초과분 -> 연장(1.5배)
        const baseMin = LEAVE_MIN + workBaseMin; // 반차 4h + 실근로 4h = 8h

        return {
          baseMin,
          otMin,
          holMin: 0,
          holOtMin: 0,
          nightMin,
          totalMin: baseMin + otMin,
        };
      }

      // B) 오후(후반) 반차: 전반 실근로(점심 차감 후 최대 4h) + 유급 4h = 기본 8h (연장 없음)
      const startMin = Math.max(rawStart, refStartMin);
      if (endMin <= startMin) {
        return { ...empty, baseMin: LEAVE_MIN, totalMin: LEAVE_MIN };
      }

      const cappedEndMin = Math.min(endMin, startMin + 240 + lunchBreakMin);
      const grossMin = Math.max(0, cappedEndMin - startMin);

      // 4시간 초과 체류 시 점심(야식) 휴게 차감 (12:30 퇴근 0분 차감 / 13:30 퇴근 1시간 차감)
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

    // 4) 일반 무급휴무 / 결근: 일당 근로시간 0 (주휴수당 인정 여부는 4번 섹션에서 별도 판정)
    if (log.type !== "work") {
      return empty;
    }

    // 5) 정상근무(주간/야간) 시간 파싱
    const rawStart = parseTimeToMin(log.start);
    let endMin = parseTimeToMin(log.end);
    if (rawStart === null || endMin === null) return empty;

    // 퇴근 시간이 출근 시간보다 작거나 같으면 익일 퇴근(+24시간)으로 처리
    if (endMin <= rawStart) {
      endMin += 1440;
    }

    const isNightShift = log.shift === "night";
    const stdStartBase = parseTimeToMin(settings.stdStart) ?? 510; // 기본 08:30
    const dinnerCutBase = parseTimeToMin(settings.dinnerCut) ?? 1080; // 기본 18:00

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

    // 7) 실근로시간 확정 및 시간 인정 단위(1/10/30분) 절사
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

    // 9) 평일 vs 특근(휴일근로) 분기 (8시간 = 480분 기준)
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
   * 4. 주차별 주휴수당 판정 엔진 (월~금 기준 · 월 경계 이월 · 휴무 인정)
   * --------------------------------------------------------------------------
   * - 귀속 기준: 해당 주(월~일)의 주휴일(일요일)이 속한 달에 주휴수당 지급
   *   예) 2026년 12월 -> 1주차(11/30~12/4), 2주차(12/7~12/11),
   *                      3주차(12/14~12/18), 4주차(12/21~12/25)
   *       12/28~12/31은 일요일(1/3)이 1월이므로 다음 달(1월) 주휴수당으로 이월
   * - 휴무(off) 처리: 급여(baseMin)는 0원이지만, 주휴 판정 시간(qualifyMin)에는
   *   1일 8시간(480분)으로 인정하여 결근 없이 휴무가 껴도 40시간 충족 시 지급
   * ========================================================================== */

  // 월요일(monDate)부터 금요일(monDate + 4일) 5일간의 주휴 요건 집계 헬퍼
  function evaluateWeekdaySpan(monDate, allLogs, settings) {
    let baseMin = 0; // 실제 급여 인정 기본근로 (정상근무 + 연차 + 공휴일)
    let offCreditMin = 0; // 일반 무급 휴무(off)의 주휴 인정 보정 시간 (일 8h)
    let specialCreditMin = 0; // 평일 특근(isSpecial)의 주휴 인정 시간 (최대 일 8h)
    let unpaidOffDays = 0; // 일반 무급 휴무 일수 (화면 안내용)
    let hasActualWork = false; // 해당 주 실제 출근(work) 1일 이상 여부
    let hasAbsent = false; // 해당 주 결근(absent) 1일 이상 여부
    const rawWeekLogs = [];

    for (let offset = 0; offset < 5; offset++) {
      const curDate = new Date(
        monDate.getFullYear(),
        monDate.getMonth(),
        monDate.getDate() + offset,
      );
      const dateStr = formatDateStr(curDate);
      const rawLog = allLogs[dateStr];
      if (!rawLog) continue;

      const logWithDate = { date: dateStr, ...rawLog };
      rawWeekLogs.push(logWithDate);

      if (logWithDate.countsForWeeklyHoliday === false) {
        hasAbsent = true;
      }

      const work = calcDayWork(logWithDate, settings);
      baseMin += work.baseMin;

      const isPublicHoliday =
        App.holidays && App.holidays.isPublicHoliday(dateStr);

      if (
        logWithDate.type === "work" ||
        logWithDate.type === "half_am" ||
        logWithDate.type === "half_pm"
      ) {
        hasActualWork = true;

        // 평일(월~금)에 특근 체크 시: 급여는 특근 배수로 계산하되 주휴 40h 판정에는 인정
        // (법정 공휴일에 특근 출근한 경우 쉬어도 8h 인정되므로 최소 8h 보장)
        if (logWithDate.isSpecial) {
          specialCreditMin += isPublicHoliday
            ? Math.max(work.holMin, 480)
            : work.holMin;
        }
      }

      // 일반 무급 휴무(off)는 일당은 0원이지만 주휴 판정에는 8시간(480분) 인정
      // (법정 공휴일 off는 위 calcDayWork에서 이미 baseMin=480이 반영되어 중복 방지)
      if (logWithDate.type === "off" && !isPublicHoliday) {
        offCreditMin += 480;
        unpaidOffDays += 1;
      }
    }

    // SalaryCalendar 공통 결근 판정 함수와도 일관성 유지
    if (
      window.SalaryCalendar &&
      !window.SalaryCalendar.isWeeklyHolidayEligible(rawWeekLogs)
    ) {
      hasAbsent = true;
    }

    return {
      baseMin,
      qualifyMin: baseMin + offCreditMin + specialCreditMin, // 주휴 판정 합산 시간
      unpaidOffDays,
      hasActualWork,
      hasAbsent,
    };
  }

  function calcWeeklyHoliday(year, month, allLogs, settings) {
    const lastDate = new Date(year, month, 0).getDate();
    const weeks = [];
    let weekNo = 0;
    let lastSundayDay = 0;
    let eligibleWeeks = 0;
    let totalJuhyuMin = 0;

    // 1) 이번 달에 속한 모든 일요일(주휴일)을 찾아 [월~금] 5일 단위로 판정
    for (let day = 1; day <= lastDate; day++) {
      const d = new Date(year, month - 1, day);
      if (d.getDay() !== 0) continue; // 일요일만 체크 (금요일 귀속 기준이면 5로 변경)

      weekNo += 1;
      lastSundayDay = day;

      const monDate = new Date(year, month - 1, day - 6);
      const friDate = new Date(year, month - 1, day - 2);
      const evalResult = evaluateWeekdaySpan(monDate, allLogs, settings);

      let status = "wait"; // "wait" | "pass" | "short" | "absent" | "carryover"
      let badgeText = "대기";
      let grantedMin = 0;

      if (evalResult.hasAbsent) {
        status = "absent";
        badgeText = "제외";
      } else if (evalResult.qualifyMin >= 2400 && evalResult.hasActualWork) {
        // [유지보수 포인트]
        // - 5일 전부 휴무/연차만 찍고 실제 출근이 0일인 주는 지급 방지(hasActualWork)
        // - 만약 연차만 5일 써도 지급하고 싶다면 `&& evalResult.hasActualWork`를 제거하세요.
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

      weeks.push({
        weekNo,
        label: `${weekNo}주차 (${formatShortDate(monDate)}~${formatShortDate(friDate)})`,
        baseMin: evalResult.baseMin,
        qualifyMin: evalResult.qualifyMin,
        unpaidOffDays: evalResult.unpaidOffDays,
        status,
        badgeText,
        grantedMin,
      });
    }

    // 2) 월말 마지막 일요일 이후 남은 날짜(예: 12/28~12/31)는 다음 달 이월 안내 카드로 표시
    //    (이번 달 지급 합계에는 포함하지 않고, 다음 달 1주차에서 자동 합산됨)
    if (lastSundayDay < lastDate) {
      const carryMon = new Date(year, month - 1, lastSundayDay + 1);
      const carryFri = new Date(year, month - 1, lastSundayDay + 5);
      const nextMonthNum = month === 12 ? 1 : month + 1;
      const carryEval = evaluateWeekdaySpan(carryMon, allLogs, settings);

      weeks.push({
        weekNo: weekNo + 1,
        label: `이월 (${formatShortDate(carryMon)}~${formatShortDate(carryFri)})`,
        baseMin: carryEval.baseMin,
        qualifyMin: carryEval.qualifyMin,
        unpaidOffDays: carryEval.unpaidOffDays,
        status: "carryover",
        badgeText: `${nextMonthNum}월 지급`,
        grantedMin: 0,
      });
    }

    return { weeks, eligibleWeeks, totalJuhyuMin };
  }

  /* ==========================================================================
   * 5. 월간 지급 내역(세전) 집계 엔진
   * ========================================================================== */
  function calcMonthlyEarnings(year, month, logs, allLogs, settings) {
    // 1) 이번 달(1일~말일) 일별 근로시간 분석 -> 일당(기본/연장/특근/야간) 집계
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

    // 2) 주차별 주휴수당 판정 (전달 말일 기록 포함을 위해 allLogs 사용)
    const weekly = calcWeeklyHoliday(year, month, allLogs, settings);

    // 3) 항목별 금액 계산 (원 단위 반올림)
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
    // 4) 만근수당 계산 (고정 8h / 파견직 월차 정산형 8h - 연차·반차 차감)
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

    // 명세서 항목 합계와 세전 급여가 1원도 어긋나지 않도록 합산
    const grossPay =
      payBase +
      payJuhyu +
      payOt +
      payHol +
      payHolOt +
      payNightAdd +
      payFullAttend;

    // 총 인정 근로시간 = 이번 달 실근로(연차·공휴일 포함) + 이번 달 지급 주휴시간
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
   * 6. 세금 및 공제 계산 엔진 (간이세액 자동 추정 / 4대보험 / 3.3%)
   * ========================================================================== */

  // 국세청 근로소득 간이세액표 산식 기반 월 소득세 추정
  function estimateMonthlyIncomeTax(
    taxableMonthly,
    dependents = 1,
    monthlyNps = 0,
  ) {
    // 월 과세급여 106만원 미만은 간이세액표상 원천징수 0원
    if (taxableMonthly < 1060000) return 0;

    const annual = taxableMonthly * 12;
    const familyCount = Math.max(1, Math.min(11, Math.floor(dependents || 1)));

    // 1) 근로소득공제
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

    // 2) 인적공제 + 연금보험료공제
    const personalDed = familyCount * 1500000;
    const pensionDed = monthlyNps * 12;

    // 3) 특별소득공제 (간이세액표 표준 근사 산식)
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

    // 4) 과세표준 및 산출세액 (기본세율 구간)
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

    // 5) 근로소득세액공제 (한도 적용)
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

  // 모드 A: 4대보험 + 근로소득세/지방소득세 계산
  function calcInsuranceDeduction(grossPay, settings) {
    if (grossPay <= 0) {
      return { nps: 0, nhis: 0, ltci: 0, ei: 0, incomeTotal: 0, total: 0 };
    }

    const taxable = Math.max(0, grossPay - (settings.nonTaxable || 0));
    const npsBase = Math.min(
      Math.max(taxable, RATES_2026.npsMin),
      RATES_2026.npsMax,
    );

    const nps = taxable > 0 ? floor10(npsBase * RATES_2026.nps) : 0;
    const nhis = floor10(taxable * RATES_2026.nhis);
    const ltci = floor10(nhis * RATES_2026.ltciOfNhis);
    const ei = floor10(taxable * RATES_2026.ei);

    // 소득세 직접 입력값이 0보다 크면 우선 적용, 0이면 간이세액 자동 계산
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

  // 모드 B: 3.3% 원천징수 계산 (비과세 수당 입력 시 과세 대상에서 제외)
  function calcFreelanceDeduction(grossPay, settings = {}) {
    if (grossPay <= 0) {
      return { bizIncome: 0, bizLocal: 0, total: 0 };
    }
    const taxable = Math.max(0, grossPay - (settings.nonTaxable || 0));
    const bizIncome = floor10(taxable * RATES_2026.freelanceIncome);
    const bizLocal = floor10(taxable * RATES_2026.freelanceLocal);
    return { bizIncome, bizLocal, total: bizIncome + bizLocal };
  }

  /* ==========================================================================
   * 7. 화면(DOM) 렌더링 함수
   * ========================================================================== */
  function renderResults(earnings, deduction, settings) {
    const netPay = Math.max(0, earnings.grossPay - deduction.total);

    // 7-1) 상단 요약 KPI 카드 4개
    setText("kpiNetPay", formatWon(netPay));
    setText("kpiGrossPay", formatWon(earnings.grossPay));
    setText("kpiTotalTax", formatWon(deduction.total, true));
    setText("kpiTotalHours", formatHours(earnings.totalRecognizedMin));
    setText("lblFullAttend", earnings.fullAttendLabel);
    setText("payFullAttend", formatWon(earnings.payFullAttend));

    // 7-2) 지급 내역 (세전)
    setText(
      "lblBaseHours",
      `(${formatHours(earnings.baseMin)} · 연차·공휴일 포함)`,
    );
    setText("payBase", formatWon(earnings.payBase));

    setText(
      "lblJuhyuHours",
      `(${earnings.weekly.eligibleWeeks}주 · ${formatHours(earnings.weekly.totalJuhyuMin)})`,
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

    setText("sumGross", formatWon(earnings.grossPay));

    // 7-3) 공제 내역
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

    // 7-4) 주차별 주휴수당 판정 카드
    renderWeekSummary(earnings.weekly.weeks);
  }

  function renderWeekSummary(weeks) {
    const container = document.getElementById("weekSummary");
    if (!container) return;

    container.innerHTML = weeks
      .map((w) => {
        const chipClass = `week-chip is-${w.status}${w.status === "pass" ? " pass" : ""}`;

        // 일반 휴무가 포함돼 주휴가 인정된 경우 보조 설명 표시
        const subNote =
          w.unpaidOffDays > 0
            ? `<span class="slip-sub week-sub-note">휴무 ${w.unpaidOffDays}일 인정 (실근로 ${formatHours(w.baseMin)})</span>`
            : "";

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
            <strong class="num">${formatHours(w.qualifyMin)} / 40h</strong>
            ${subNote}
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
        ? calcInsuranceDeduction(earnings.grossPay, settings)
        : calcFreelanceDeduction(earnings.grossPay, settings);

    renderResults(earnings, deduction, settings);
  }

  // 상단 4대보험 <-> 3.3% 탭 전환 바인딩
  function bindTaxToggle() {
    const toggleBtns = document.querySelectorAll(".tax-toggle button");
    const insList = document.getElementById("deductInsurance");
    const freeList = document.getElementById("deductFreelance");
    const taxBadge = document.getElementById("taxModeBadge");

    toggleBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        toggleBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");

        const isInsurance = btn.dataset.mode === "insurance";
        state.taxMode = isInsurance ? "insurance" : "freelance";

        insList.classList.toggle("hidden", !isInsurance);
        freeList.classList.toggle("hidden", isInsurance);
        taxBadge.textContent = isInsurance ? "4대보험 적용" : "3.3% 원천징수";

        recalcAll();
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

  // 상단 근무·급여 설정 변경(시급 · 배수 · 휴게 · 소득세 직접입력) 감지
  window.addEventListener("settingsUpdated", () => {
    recalcAll();
  });

  // 초기 페이지 로드 시 탭 연결 및 최초 1회 계산 실행
  document.addEventListener("DOMContentLoaded", () => {
    bindTaxToggle();
    syncTargetMonthFromDom();
    recalcAll();
  });

  // 외부(콘솔 디버깅 또는 추후 기능 확장)에서 호출할 수 있도록 노출
  App.logic = {
    recalcAll,
    calcDayWork,
    calcDayPay,
    calcMonthlyEarnings,
    calcInsuranceDeduction,
    calcFreelanceDeduction,
  };
})((window.PayrollApp = window.PayrollApp || {}));
