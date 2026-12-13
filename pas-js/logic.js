// 2026년 기준 요율 상수 (연도 변경 시 여기만 수정)
const RATES_2026 = {
  nps: 0.0475, // 국민연금 근로자 4.75%
  npsMin: 410000, // 기준소득월액 하한
  npsMax: 6590000, // 기준소득월액 상한
  nhis: 0.03595, // 건강보험 근로자 3.595%
  ltciOfNhis: 0.1314, // 장기요양보험 (건강보험료의 13.14%)
  ei: 0.009, // 고용보험 근로자 0.9%
  freelanceIncome: 0.03,
  freelanceLocal: 0.003,
};

const floor10 = (v) => Math.floor(v / 10) * 10;

// 4대보험 공제 계산 함수 뼈대
function calcInsuranceDeduction(grossPay, nonTaxable = 0, incomeTax = 0) {
  const taxable = Math.max(0, grossPay - nonTaxable);
  const npsBase = Math.min(
    Math.max(taxable, RATES_2026.npsMin),
    RATES_2026.npsMax,
  );
  const nps = taxable > 0 ? floor10(npsBase * RATES_2026.nps) : 0;
  const nhis = floor10(taxable * RATES_2026.nhis);
  const ltci = floor10(nhis * RATES_2026.ltciOfNhis);
  const ei = floor10(taxable * RATES_2026.ei);
  const localTax = floor10(incomeTax * 0.1);
  return {
    nps,
    nhis,
    ltci,
    ei,
    incomeTotal: incomeTax + localTax,
    total: nps + nhis + ltci + ei + incomeTax + localTax,
  };
}

// 3.3% 공제 계산 함수 뼈대
function calcFreelanceDeduction(grossPay) {
  const bizIncome = floor10(grossPay * RATES_2026.freelanceIncome);
  const bizLocal = floor10(grossPay * RATES_2026.freelanceLocal);
  return { bizIncome, bizLocal, total: bizIncome + bizLocal };
}

// 상단 4대보험 <-> 3.3% 탭 전환
const toggleBtns = document.querySelectorAll(".tax-toggle button");
const insList = document.getElementById("deductInsurance");
const freeList = document.getElementById("deductFreelance");
const taxBadge = document.getElementById("taxModeBadge");

toggleBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    toggleBtns.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    const isInsurance = btn.dataset.mode === "insurance";
    insList.classList.toggle("hidden", !isInsurance);
    freeList.classList.toggle("hidden", isInsurance);
    taxBadge.textContent = isInsurance ? "4대보험 적용" : "3.3% 원천징수";

    // TODO: recalcAll() 호출 연결
  });
});
