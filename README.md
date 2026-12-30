# 출퇴근 연동 월급 계산기 (TimePayCheck)

## [👉 출퇴근 월급 계산기 바로가기 (timepaycheck.com)](https://timepaycheck.com/)

<img width="1605" height="3532" alt="screencapture-timepaycheck-2026-12-30-20_39_13" src="https://github.com/user-attachments/assets/57544b5e-6f2d-4243-b440-4213fc406943" />




달력에 일별 출퇴근(주간·야간·특근·연차·휴무·결근)을 기록하면 근로시간, 각종 가산수당, 주휴·만근수당, 2026년 4대보험 및 3.3% 원천징수 공제액과 예상 실수령액을 자동 계산해 주는 웹 애플리케이션입니다.

## 주요 기능

- **월별 근무 · 급여 기준 설정:** 기본 시급(천 단위 콤마, 기본값 10,320원), 시간 인정 단위(`1분 / 10분 / 30분`), 정규 출근 기준, 점심(야식)·저녁(조식) 휴게시간, 석식 종료(잔업 시작), 연장·특근·야간 배수, 비과세 수당, 부양가족 수, 만근수당(일급 8h), 소득세 직접 수정 지원
  - 설정값은 **달력 월(`YYYY-MM`)별로 저장**되며, 수정하지 않은 다음 달은 직전 달 기준을 자동 상속합니다.
- **달력형 출퇴근 기록 & 일괄 채우기:**
  - 근무 구분: `정상근무`(주간/야간 교대 토글 · 특근 체크), `휴무`(공휴일은 유급 8h 자동 인정, 일반 휴무는 주휴 유지), `연차`(유급 8h 인정), `결근`(주휴 제외)
  - 대한민국 법정 공휴일 자동 표시(양력 고정 및 2026~2027년 음력·대체공휴일·선거일) 및 날짜별 예상 일당 표시
  - **일괄 채우기 설정 모달:** 적용 기간, 요일, 주·야간 교대, 출퇴근 시간, 공휴일 유급 휴무 자동 처리, 덮어쓰기 여부 선택 가능
- **급여 명세서 & 주차별 주휴수당 판정:**
  - 일요일(주휴일) 귀속 기준 월~금 40시간 판정, 월 경계 이월 처리, PC 텍스트 배지 / 모바일 신호등 표시
  - **2026년 4대보험**(국민연금 4.75%, 건강보험 3.595%, 장기요양보험 건보료의 13.14%, 고용보험 0.9%) + 간이세액 자동 추정 및 **3.3% 원천징수**(사업소득세 3.0% + 지방소득세 0.3%) 모드 전환
- **비로그인 즉시 사용 & 클라우드 동기화:**
  - 비로그인 상태에서는 `localStorage`에 임시 저장되어 가입 없이 바로 이용 가능
  - 로그인 시 **Supabase**(`profiles`, `work_logs`, `user_settings`)로 PC·모바일 실시간 동기화 및 RLS(행 수준 보안) 적용
- **PWA 및 서비스 정보 페이지:**
  - `manifest.json`, `sw.js` 기반 모바일 홈 화면 추가(앱 설치) 지원
  - 상단 브랜드 로고, 하단 이용 가이드, 서비스 소개(`about.html`), 개인정보처리방침(`privacy.html`) 포함

## 기술 스택

- **Frontend:** HTML5, CSS3 (Dark Mode · PC/태블릿/모바일 반응형), Vanilla JavaScript, PWA
- **Backend / Storage:** Supabase (Auth · PostgreSQL · RLS), `localStorage` (비로그인)
- **Deploy / Domain:** GitHub (`main` 브랜치 자동 배포), Cloudflare (`https://timepaycheck.com`)

## 프로젝트 구조

```text
PayrollCalculator/
├── index.html          # 메인 계산기 화면
├── about.html          # 서비스 소개
├── privacy.html        # 개인정보처리방침
├── manifest.json       # PWA 매니페스트
├── sw.js               # 서비스 워커
├── robots.txt          # 검색 크롤러 허용 규칙
├── sitemap.xml         # 사이트맵
├── pay-css/            # common.css, calendar.css, login.css, subpage.css
├── pay-js/             # holidays.js, storage.js, settings.js, modal.js, calendar.js, logic.js, auth.js
└── pay-img/            # PWA 아이콘 등 이미지 자산
```

## 구현 진행 상황 (TODO)

- [x] 전체 다크모드 레이아웃, 브랜드 로고 및 반응형 UI 구축
- [x] 근무·급여 기준 설정 UI, 천 단위 콤마, 월별 저장 및 자동 상속
- [x] 법정 공휴일 연동 달력 UI 및 출퇴근 입력 모달(주/야간·특근·연차·휴무·결근)
- [x] 일괄 채우기 설정 모달(기간·요일·교대·시간·덮어쓰기) 및 월별 초기화
- [x] `logic.js` 시급제 급여·주휴·만근수당 및 4대보험(2026) / 3.3% 세금 계산 연동
- [x] Supabase 아이디·닉네임 회원가입/로그인 및 클라우드 동기화 연동
- [x] PWA 설정 및 Cloudflare 커스텀 도메인(`timepaycheck.com`) 배포
- [x] 하단 이용 가이드, 푸터, 서비스 소개(`about.html`), 개인정보처리방침(`privacy.html`) 추가
- [ ] Google Search Console · 네이버 서치어드바이저 등록 및 색인 확인
- [ ] Google AdSense 심사 신청 및 광고 코드 연동
- [ ] (선택) 월급제·연봉제 계산 모드 확장

## 안내

본 서비스의 급여·주휴수당·4대보험 및 세금 계산 결과는 입력된 기준에 따른 참고용 예상치이며, 실제 사업장의 급여 규정 및 세무 처리와 차이가 발생할 수 있습니다.

