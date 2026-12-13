# 출퇴근 연동 월급 계산기 (PayrollCalculator)

## [![출퇴근 월급 계산기 바로가기](https://img.shields.io/badge/LIVE_DEMO-출퇴근_월급_계산기_바로가기-0284c7?style=for-the-badge&logo=googlechrome&logoColor=white)](https://rlaskarb20.mycafe24.com/payrollcalculator/)
<img width="2560" height="2041" alt="image" src="https://github.com/user-attachments/assets/8e81b222-61fc-469d-82da-9b35600deb6d" />

달력에 일별 출퇴근(주간·야간·연차·휴무)을 기록하면 근무시간과 가산수당, 주휴수당, 4대보험 및 3.3% 공제액을 자동 계산해 주는 웹 애플리케이션입니다.

## 주요 기능 및 설계 기준
- **근무 · 급여 기준 설정:** 기본 시급(천 단위 콤마), 정규 출근 기준, 점심·석식 휴게시간, 연장·특근 가산율, 비과세 수당 설정 (`localStorage` 자동 저장)
- **달력형 출퇴근 기록:** 날짜 클릭 모달을 통한 근무 구분(주간근무, 야간근무, 연차, 휴무) 및 출퇴근 시간 입력
- **급여 명세서 산출:** 30분 단위 절사, 주 40시간 기준 주차별 주휴수당 판정, 2026년 4대보험 요율 및 3.3% 원천징수 모드 전환

## 기술 스택
- HTML5, CSS3 (Dark Mode & Mobile/Tablet 반응형)
- Vanilla JavaScript (`localStorage` 기반 데이터 관리)

## 구현 진행 상황 (TODO)
- [x] 전체 다크모드 레이아웃 및 월급명세서 뼈대 구축
- [x] 근무·급여 기준 설정 UI 및 천 단위 콤마 포맷팅
- [x] 달력 UI 렌더링 및 날짜별 근무 입력 모달(`localStorage` 저장)
- [ ] 달력 상단 `평일 일괄 채우기` / `초기화` 버튼 기능 연결
- [ ] `logic.js` 시급제·월급제·연봉제 급여 및 세금 자동 계산 연동
- [ ] Supabase 로그인 및 DB 연동



