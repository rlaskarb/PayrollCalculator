/**
 * ============================================================================
 * 출퇴근 월급계산기 - Supabase 아이디 로그인 · 비밀번호 재설정 · 클라우드 동기화 (auth.js)
 * ----------------------------------------------------------------------------
 * - 로그인:       아이디 + 비밀번호 (내부에서 연결된 이메일 조회 후 Supabase 인증)
 * - 회원가입:     아이디(중복확인) + 닉네임(중복확인) + 이메일 + 비밀번호 + 약관 동의
 * - 비밀번호 찾기: 이메일(또는 아이디)로 재설정 링크 발송 -> 링크 클릭 시 새 비밀번호 설정
 * - 화면표시:     로그인 시 상단에 '닉네임님' 표시
 * ============================================================================
 */
(function (App) {
  /* ==========================================================================
   * ★ [필수 확인] 본인의 Project URL과 Publishable Key
   * ========================================================================== */
  const SUPABASE_URL = "https://lgkfuqixwftqnurnrxtu.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY =
    "sb_publishable_Hsv0YyuG3HHnHrm2J-Wldw_U7n_Fjbb";

  const SYNC_OK_LABEL = "로그인중";

  // 아이디: 영문·숫자·밑줄(_) 4~16자 / 닉네임: 한글·영문·숫자·밑줄(_) 2~12자
  const USERNAME_REGEX = /^[a-zA-Z0-9_]{4,16}$/;
  const NICKNAME_REGEX = /^[가-힣a-zA-Z0-9_]{2,12}$/;

  const DEFAULT_GUIDE_TEXT =
    "로그인 없이 바로 계산할 수 있어요. 휴대폰과 PC에서 같이 보거나 기록이 지워지지 않게 보관하려면 로그인하세요.";

  let client = null;
  let activeUserId = null;
  let activeUsername = "";
  let activeUserEmail = "";
  let activeNickname = "";
  let authMode = "login"; // "login" | "signup" | "forgot" | "reset"
  let isExplicitLogin = false;
  let verifiedUsername = "";
  let verifiedNickname = "";
  let els = {};

  function isConfigured() {
    return (
      SUPABASE_URL.startsWith("https://") &&
      !SUPABASE_URL.includes("여기에_") &&
      SUPABASE_PUBLISHABLE_KEY.length > 20 &&
      !SUPABASE_PUBLISHABLE_KEY.includes("여기에_")
    );
  }

  function maskEmail(email) {
    const [local, domain] = String(email || "").split("@");
    if (!local || !domain) return "";
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}***@${domain}`;
  }

  function toKoreanError(err) {
    const msg = String(err?.message || err || "");
    if (msg.includes("Invalid login credentials")) {
      return "아이디 또는 비밀번호가 올바르지 않아요.";
    }
    if (msg.includes("User already registered")) {
      return "이미 가입된 이메일이에요. 기존 아이디로 로그인해 주세요.";
    }
    if (msg.includes("Password should be at least")) {
      return "비밀번호는 최소 6자 이상으로 입력해 주세요.";
    }
    if (msg.includes("New password should be different")) {
      return "이전 비밀번호와 다른 새 비밀번호를 입력해 주세요.";
    }
    if (
      msg.includes("Unable to validate email") ||
      msg.includes("Invalid email")
    ) {
      return "올바른 이메일 형식으로 입력해 주세요.";
    }
    if (msg.includes("Email not confirmed")) {
      return "이메일 인증이 완료되지 않았어요. 메일함의 인증 링크를 먼저 눌러주세요.";
    }
    if (
      msg.includes("rate limit") ||
      msg.includes("For security purposes, you can only request this")
    ) {
      return "보안을 위해 메일 발송이 잠시 제한되었어요. 1분 뒤 다시 시도해 주세요.";
    }
    if (msg.includes("Auth session missing")) {
      return "인증 링크가 만료되었어요. 비밀번호 찾기를 다시 진행해 주세요.";
    }
    if (msg.includes("Database error saving new user")) {
      return "이미 사용 중인 아이디 또는 닉네임이에요. 다시 확인해 주세요.";
    }
    return `처리 중 오류가 발생했어요: ${msg}`;
  }

  /* ==========================================================================
   * 1. 상단 UI · 메시지 · 힌트 갱신
   * ========================================================================== */
  function setSyncBadge(text, state = "ok") {
    if (!els.syncBadge) return;
    els.syncBadge.textContent = text;
    els.syncBadge.classList.remove("is-saving", "is-error");
    if (state === "saving") els.syncBadge.classList.add("is-saving");
    if (state === "error") els.syncBadge.classList.add("is-error");
  }

  function updateHeaderAuthUI() {
    if (!els.openAuthBtn || !els.userBox) return;

    if (activeUserId) {
      els.openAuthBtn.classList.add("hidden");
      els.userBox.classList.remove("hidden");
      if (els.openDeleteAccountBtn) {
        els.openDeleteAccountBtn.classList.remove("hidden");
      }
      if (els.userEmailText) {
        const displayName = activeNickname
          ? `${activeNickname}님`
          : activeUsername || activeUserEmail;
        els.userEmailText.textContent = displayName;
        els.userEmailText.title = activeUsername
          ? `${displayName} (ID: ${activeUsername})`
          : activeUserEmail;
      }
      if (els.guestBanner) els.guestBanner.classList.add("hidden");
    } else {
      els.openAuthBtn.classList.remove("hidden");
      els.userBox.classList.add("hidden");
      if (els.openDeleteAccountBtn) {
        els.openDeleteAccountBtn.classList.add("hidden");
      }
      if (els.guestBanner) els.guestBanner.classList.remove("hidden");
    }
  }

  function showAuthMessage(text, isError = true) {
    if (!els.authMessage) return;
    if (!text) {
      els.authMessage.classList.add("hidden");
      els.authMessage.textContent = "";
      return;
    }
    els.authMessage.textContent = text;
    els.authMessage.classList.remove("hidden", "is-error", "is-ok");
    els.authMessage.classList.add(isError ? "is-error" : "is-ok");
  }

  function showHint(el, text, isOk = false) {
    if (!el) return;
    if (!text) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    el.textContent = text;
    el.classList.remove("hidden", "is-ok", "is-error");
    el.classList.add(isOk ? "is-ok" : "is-error");
  }

  function updatePasswordConfirmHint() {
    if (!els.pwConfirmHint || !els.pwInput || !els.pwConfirmInput) return;

    if (authMode !== "signup" && authMode !== "reset") {
      showHint(els.pwConfirmHint, "");
      return;
    }

    const pw = els.pwInput.value;
    const pwConfirm = els.pwConfirmInput.value;

    // 비밀번호 확인 칸이 비어 있을 때는 문구 숨김
    if (!pwConfirm) {
      showHint(els.pwConfirmHint, "");
      return;
    }

    if (pw !== pwConfirm) {
      showHint(els.pwConfirmHint, "일치하지 않아요", false);
      return;
    }

    if (pw.length < 6) {
      showHint(els.pwConfirmHint, "6자 이상 입력해 주세요", false);
      return;
    }

    showHint(els.pwConfirmHint, "비밀번호가 일치해요", true);
  }

  /* ==========================================================================
   * 2. 아이디 / 닉네임 형식 검증 및 DB 중복 확인
   * ========================================================================== */
  function validateUsernameFormat(username) {
    if (!username) return "아이디를 입력해 주세요.";
    if (!USERNAME_REGEX.test(username)) {
      return "아이디는 공백 없이 영문·숫자·_ 4~16자로 입력해 주세요.";
    }
    return "";
  }

  function validateNicknameFormat(nickname) {
    if (!nickname) return "닉네임을 입력해 주세요.";
    if (!NICKNAME_REGEX.test(nickname)) {
      return "닉네임은 공백 없이 한글·영문·숫자·_ 2~12자로 입력해 주세요.";
    }
    return "";
  }

  async function checkUsernameAvailability() {
    if (!client || !els.usernameInput) return false;

    const username = els.usernameInput.value.trim().toLowerCase();
    els.usernameInput.value = username;

    const formatError = validateUsernameFormat(username);
    if (formatError) {
      verifiedUsername = "";
      showHint(els.usernameCheckHint, formatError, false);
      return false;
    }

    if (els.checkUsernameBtn) els.checkUsernameBtn.disabled = true;
    showHint(els.usernameCheckHint, "아이디 중복을 확인하고 있어요...", true);

    try {
      const { data, error } = await client.rpc("is_username_available", {
        p_username: username,
      });

      if (error) {
        console.error("아이디 중복 확인 오류:", error);
        verifiedUsername = "";
        showHint(
          els.usernameCheckHint,
          "중복 확인 중 오류가 발생했어요. SQL 설정을 확인해 주세요.",
          false,
        );
        return false;
      }

      if (data === true) {
        verifiedUsername = username;
        showHint(els.usernameCheckHint, "사용 가능한 아이디예요.", true);
        return true;
      }

      verifiedUsername = "";
      showHint(
        els.usernameCheckHint,
        "이미 사용 중인 아이디예요. 다른 아이디를 입력해 주세요.",
        false,
      );
      return false;
    } finally {
      if (els.checkUsernameBtn) els.checkUsernameBtn.disabled = false;
    }
  }

  async function checkNicknameAvailability() {
    if (!client || !els.nicknameInput) return false;

    const nickname = els.nicknameInput.value.trim();
    els.nicknameInput.value = nickname;

    const formatError = validateNicknameFormat(nickname);
    if (formatError) {
      verifiedNickname = "";
      showHint(els.nicknameCheckHint, formatError, false);
      return false;
    }

    if (els.checkNicknameBtn) els.checkNicknameBtn.disabled = true;
    showHint(els.nicknameCheckHint, "닉네임 중복을 확인하고 있어요...", true);

    try {
      const { data, error } = await client.rpc("is_nickname_available", {
        p_nickname: nickname,
      });

      if (error) {
        console.error("닉네임 중복 확인 오류:", error);
        verifiedNickname = "";
        showHint(
          els.nicknameCheckHint,
          "중복 확인 중 오류가 발생했어요. SQL 설정을 확인해 주세요.",
          false,
        );
        return false;
      }

      if (data === true) {
        verifiedNickname = nickname;
        showHint(els.nicknameCheckHint, "사용 가능한 닉네임이에요.", true);
        return true;
      }

      verifiedNickname = "";
      showHint(
        els.nicknameCheckHint,
        "이미 사용 중인 닉네임이에요. 다른 닉네임을 입력해 주세요.",
        false,
      );
      return false;
    } finally {
      if (els.checkNicknameBtn) els.checkNicknameBtn.disabled = false;
    }
  }

  /* ==========================================================================
   * 3. Supabase DB 읽기 / 쓰기 (profiles, work_logs, user_settings)
   * ========================================================================== */
  function toDbRow(userId, dateStr, log) {
    return {
      user_id: userId,
      work_date: dateStr,
      type: log.type,
      shift: log.shift || "",
      is_special: Boolean(log.isSpecial),
      start_time: log.start || "",
      end_time: log.end || "",
      updated_at: new Date().toISOString(),
    };
  }

  async function fetchCloudData(userId) {
    const [profileRes, logsRes, settingsRes] = await Promise.all([
      client
        .from("profiles")
        .select("username, nickname")
        .eq("user_id", userId)
        .maybeSingle(),
      client.from("work_logs").select("*").eq("user_id", userId),
      client
        .from("user_settings")
        .select("settings")
        .eq("user_id", userId)
        .maybeSingle(),
    ]);

    if (logsRes.error) throw logsRes.error;
    if (settingsRes.error) throw settingsRes.error;

    const logsMap = {};
    (logsRes.data || []).forEach((row) => {
      const normalized = App.storage.normalizeLog({
        type: row.type,
        shift: row.shift,
        isSpecial: row.is_special,
        start: row.start_time,
        end: row.end_time,
      });
      if (normalized) {
        logsMap[row.work_date] = normalized;
      }
    });

    const settingsObj = settingsRes.data?.settings || null;
    const username = profileRes.error ? "" : profileRes.data?.username || "";
    const nickname = profileRes.error ? "" : profileRes.data?.nickname || "";
    return { username, nickname, logsMap, settingsObj };
  }

  async function upsertLogsToDb(userId, entries) {
    if (!client || !userId || !entries.length) return;
    setSyncBadge("저장 중...", "saving");
    const rows = entries.map(({ dateStr, log }) =>
      toDbRow(userId, dateStr, log),
    );

    const { error } = await client
      .from("work_logs")
      .upsert(rows, { onConflict: "user_id,work_date" });

    if (error) {
      console.error("출퇴근 기록 클라우드 저장 실패:", error);
      setSyncBadge("동기화 오류", "error");
      return;
    }
    setSyncBadge(SYNC_OK_LABEL, "ok");
  }

  async function deleteLogsFromDb(userId, dateList) {
    if (!client || !userId || !dateList.length) return;
    setSyncBadge("저장 중...", "saving");

    const { error } = await client
      .from("work_logs")
      .delete()
      .eq("user_id", userId)
      .in("work_date", dateList);

    if (error) {
      console.error("출퇴근 기록 클라우드 삭제 실패:", error);
      setSyncBadge("동기화 오류", "error");
      return;
    }
    setSyncBadge(SYNC_OK_LABEL, "ok");
  }

  async function saveSettingsToDb(userId, settingsObj) {
    if (!client || !userId) return;
    setSyncBadge("저장 중...", "saving");

    const { error } = await client.from("user_settings").upsert(
      {
        user_id: userId,
        settings: settingsObj,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );

    if (error) {
      console.error("설정 클라우드 저장 실패:", error);
      setSyncBadge("동기화 오류", "error");
      return;
    }
    setSyncBadge(SYNC_OK_LABEL, "ok");
  }

  function registerCloudAdapter() {
    App.storage.setCloudAdapter({
      upsertLogs: (entries) => upsertLogsToDb(activeUserId, entries),
      deleteLogs: (dateList) => deleteLogsFromDb(activeUserId, dateList),
      saveSettings: (settingsObj) =>
        saveSettingsToDb(activeUserId, settingsObj),
    });
  }

  /* ==========================================================================
   * 4. 로그인 세션 변경 및 이메일 비밀번호 재설정 링크 복귀 감지
   * ========================================================================== */
  async function handleSessionChange(event, session) {
    // 이메일의 재설정 링크를 눌러 접속한 경우: 즉시 [새 비밀번호 설정] 모달 열기
    if (event === "PASSWORD_RECOVERY") {
      openAuthModal("reset");
    }

    if (event === "TOKEN_REFRESHED" && session?.user?.id === activeUserId) {
      return;
    }

    if (session && session.user) {
      if (activeUserId === session.user.id) return;

      activeUserId = session.user.id;
      activeUserEmail = session.user.email || "";
      activeUsername = session.user.user_metadata?.username || "";
      activeNickname = session.user.user_metadata?.nickname || "";
      isExplicitLogin = false;

      updateHeaderAuthUI();
      setSyncBadge("불러오는 중...", "saving");

      try {
        const { username, nickname, logsMap, settingsObj } =
          await fetchCloudData(activeUserId);

        if (username) activeUsername = username;
        if (nickname) activeNickname = nickname;
        updateHeaderAuthUI();

        let effectiveSettings = settingsObj;

        // 계정에 저장된 설정이 아직 없고 기기에 로컬 설정이 있으면 팝업 없이 자동 백업
        if (!effectiveSettings && App.storage.getLocalSettings) {
          const localSettings = App.storage.getLocalSettings();
          if (localSettings && Object.keys(localSettings).length > 0) {
            effectiveSettings = localSettings;
            await saveSettingsToDb(activeUserId, effectiveSettings);
          }
        }

        App.storage.enableCloudMode(logsMap, effectiveSettings);
        if (App.settings && App.settings.reload) App.settings.reload();
        if (App.calendar && App.calendar.render) App.calendar.render();
        setSyncBadge(SYNC_OK_LABEL, "ok");
      } catch (err) {
        console.error("클라우드 데이터 불러오기 실패:", err);
        setSyncBadge("불러오기 실패", "error");
      }
      return;
    }

    const wasLoggedIn = Boolean(activeUserId);
    activeUserId = null;
    activeUsername = "";
    activeUserEmail = "";
    activeNickname = "";
    isExplicitLogin = false;

    App.storage.disableCloudMode();
    updateHeaderAuthUI();

    if (wasLoggedIn) {
      if (App.settings && App.settings.reload) App.settings.reload();
      if (App.calendar && App.calendar.render) App.calendar.render();
    }
  }

  /* ==========================================================================
   * 5. 로그인 / 회원가입 / 비밀번호 찾기 / 새 비밀번호 설정 모달 제어
   * ========================================================================== */
  function setAuthMode(nextMode) {
    const allowed = ["login", "signup", "forgot", "reset"];
    authMode = allowed.includes(nextMode) ? nextMode : "login";
    verifiedUsername = "";
    verifiedNickname = "";

    const isLogin = authMode === "login";
    const isSignup = authMode === "signup";
    const isForgot = authMode === "forgot";
    const isReset = authMode === "reset";

    // 상단 탭(로그인 / 회원가입)은 비밀번호 찾기·재설정 화면에서는 숨김
    if (els.authTabsWrap) {
      els.authTabsWrap.classList.toggle("hidden", isForgot || isReset);
    }
    els.authTabs.forEach((tab) => {
      const isActive = tab.dataset.authTab === authMode;
      tab.classList.toggle("active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
    });

    // 제목 및 안내 문구 전환
    if (els.authModalTitle) {
      if (isForgot) els.authModalTitle.textContent = "비밀번호 찾기";
      else if (isReset) els.authModalTitle.textContent = "새 비밀번호 설정";
      else els.authModalTitle.textContent = "로그인 · 내 기록 보관";
    }
    if (els.authGuideText) {
      if (isForgot) {
        els.authGuideText.textContent =
          "가입 시 등록한 이메일(또는 아이디)을 입력하면 비밀번호 재설정 링크를 메일로 보내드려요.";
      } else if (isReset) {
        els.authGuideText.textContent =
          "이메일 인증이 완료되었어요. 앞으로 사용할 새 비밀번호를 입력해 주세요.";
      } else {
        els.authGuideText.textContent = DEFAULT_GUIDE_TEXT;
      }
    }

    // 모드별 입력칸 표시 및 required 속성 전환
    els.loginIdGroup.classList.toggle("hidden", !isLogin);
    els.loginIdInput.required = isLogin;

    els.resetIdGroup.classList.toggle("hidden", !isForgot);
    els.resetIdInput.required = isForgot;

    els.usernameGroup.classList.toggle("hidden", !isSignup);
    els.usernameInput.required = isSignup;

    els.nicknameGroup.classList.toggle("hidden", !isSignup);
    els.nicknameInput.required = isSignup;

    els.emailGroup.classList.toggle("hidden", !isSignup);
    els.emailInput.required = isSignup;

    const showPassword = isLogin || isSignup || isReset;
    els.pwGroup.classList.toggle("hidden", !showPassword);
    els.pwInput.required = showPassword;
    els.pwInput.autocomplete = isLogin ? "current-password" : "new-password";
    if (els.pwLabel) {
      els.pwLabel.textContent = isReset
        ? "새 비밀번호 (6자 이상)"
        : "비밀번호 (6자 이상)";
    }
    els.pwInput.placeholder = isReset ? "새 비밀번호 입력" : "비밀번호 입력";

    const showPwConfirm = isSignup || isReset;
    els.pwConfirmGroup.classList.toggle("hidden", !showPwConfirm);
    els.pwConfirmInput.required = showPwConfirm;
    if (els.pwConfirmLabel) {
      els.pwConfirmLabel.textContent = isReset
        ? "새 비밀번호 확인"
        : "비밀번호 확인";
    }
    els.pwConfirmInput.placeholder = isReset
      ? "새 비밀번호 한 번 더 입력"
      : "비밀번호 한 번 더 입력";

    els.consentGroup.classList.toggle("hidden", !isSignup);

    if (els.authForgotRow) {
      els.authForgotRow.classList.toggle("hidden", !isLogin);
    }
    if (els.authBackLoginRow) {
      els.authBackLoginRow.classList.toggle("hidden", !isForgot);
    }

    // 제출 버튼 문구
    if (isSignup) els.authSubmitBtn.textContent = "가입하고 바로 시작";
    else if (isForgot) els.authSubmitBtn.textContent = "재설정 메일 보내기";
    else if (isReset) els.authSubmitBtn.textContent = "비밀번호 변경하기";
    else els.authSubmitBtn.textContent = "로그인";

    showHint(els.usernameCheckHint, "");
    showHint(els.nicknameCheckHint, "");
    showHint(els.pwConfirmHint, "");
    showAuthMessage("");
  }

  function openAuthModal(defaultMode = "login") {
    if (!client) {
      alert(
        "Supabase 연결 키가 아직 입력되지 않았어요.\npay-js/auth.js 상단에 Project URL과 Publishable Key를 입력해 주세요.",
      );
      return;
    }
    els.authForm.reset();
    // 펼쳐져 있던 약관 상세 닫기 및 버튼 문구 초기화
    document.querySelectorAll(".consent-detail").forEach((box) => {
      box.classList.add("hidden");
    });
    document.querySelectorAll("[data-consent-toggle]").forEach((btn) => {
      btn.textContent = "보기";
    });

    setAuthMode(defaultMode);
    els.authModal.classList.remove("hidden");

    setTimeout(() => {
      if (defaultMode === "signup") els.usernameInput?.focus();
      else if (defaultMode === "forgot") els.resetIdInput?.focus();
      else if (defaultMode === "reset") els.pwInput?.focus();
      else els.loginIdInput?.focus();
    }, 50);
  }

  function closeAuthModal() {
    els.authModal.classList.add("hidden");
    showHint(els.usernameCheckHint, "");
    showHint(els.nicknameCheckHint, "");
    showAuthMessage("");
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    if (!client) return;

    /* -------------------- A. 비밀번호 재설정 메일 발송 -------------------- */
    if (authMode === "forgot") {
      const inputVal = els.resetIdInput.value.trim();
      if (!inputVal) {
        showAuthMessage("가입한 이메일 또는 아이디를 입력해 주세요.");
        els.resetIdInput.focus();
        return;
      }

      els.authSubmitBtn.disabled = true;
      showAuthMessage("비밀번호 재설정 메일을 보내고 있어요...", false);

      try {
        let targetEmail = inputVal;

        // '@'가 없으면 아이디로 간주하고 DB에서 연결된 이메일 조회
        if (!inputVal.includes("@")) {
          const { data: resolvedEmail, error: lookupError } = await client.rpc(
            "get_email_by_username",
            { p_username: inputVal.toLowerCase() },
          );

          if (lookupError || !resolvedEmail) {
            showAuthMessage(
              "입력하신 아이디로 가입된 계정을 찾지 못했어요. 아이디 또는 이메일을 다시 확인해 주세요.",
              true,
            );
            return;
          }
          targetEmail = resolvedEmail;
        }

        const redirectUrl = `${window.location.origin}${window.location.pathname}`;
        const { error } = await client.auth.resetPasswordForEmail(targetEmail, {
          redirectTo: redirectUrl,
        });

        if (error) {
          showAuthMessage(toKoreanError(error), true);
          return;
        }

        const masked = maskEmail(targetEmail);
        showAuthMessage(
          `${masked ? `${masked} 주소로 ` : ""}비밀번호 재설정 메일을 보냈어요! 메일함(스팸함 포함)에서 링크를 눌러 새 비밀번호를 설정해 주세요.`,
          false,
        );
      } catch (err) {
        showAuthMessage(toKoreanError(err), true);
      } finally {
        els.authSubmitBtn.disabled = false;
      }
      return;
    }

    const password = els.pwInput.value;

    /* -------------------- B. 이메일 링크 복귀 후 새 비밀번호 저장 -------------------- */
    if (authMode === "reset") {
      if (password.length < 6) {
        showAuthMessage("새 비밀번호는 6자 이상으로 입력해 주세요.");
        els.pwInput.focus();
        return;
      }

      if (password !== els.pwConfirmInput.value) {
        showAuthMessage("새 비밀번호 확인이 일치하지 않아요.");
        els.pwConfirmInput.focus();
        return;
      }

      els.authSubmitBtn.disabled = true;
      showAuthMessage("비밀번호를 변경하고 있어요...", false);

      try {
        const { error } = await client.auth.updateUser({ password });
        if (error) {
          showAuthMessage(toKoreanError(error), true);
          return;
        }

        // 주소창에 남은 인증 토큰 해시/쿼리 정리
        if (window.location.hash || window.location.search) {
          window.history.replaceState(null, "", window.location.pathname);
        }

        showAuthMessage(
          "비밀번호가 성공적으로 변경되었어요! 바로 이어서 이용하실 수 있어요.",
          false,
        );
        setTimeout(() => {
          closeAuthModal();
        }, 1200);
      } catch (err) {
        showAuthMessage(toKoreanError(err), true);
      } finally {
        els.authSubmitBtn.disabled = false;
      }
      return;
    }

    /* -------------------- C. 아이디 로그인 처리 -------------------- */
    if (authMode === "login") {
      const loginId = els.loginIdInput.value.trim();
      if (!loginId || !password) {
        showAuthMessage("아이디와 비밀번호를 모두 입력해 주세요.");
        return;
      }

      els.authSubmitBtn.disabled = true;
      showAuthMessage("로그인 중이에요...", false);
      isExplicitLogin = true;

      try {
        let loginEmail = loginId;

        // '@'가 없으면 아이디로 간주하고 DB에서 연결된 이메일 조회
        if (!loginId.includes("@")) {
          const { data: resolvedEmail, error: lookupError } = await client.rpc(
            "get_email_by_username",
            { p_username: loginId.toLowerCase() },
          );

          if (lookupError || !resolvedEmail) {
            isExplicitLogin = false;
            showAuthMessage("아이디 또는 비밀번호가 올바르지 않아요.", true);
            return;
          }
          loginEmail = resolvedEmail;
        }

        const { error } = await client.auth.signInWithPassword({
          email: loginEmail,
          password,
        });

        if (error) {
          isExplicitLogin = false;
          showAuthMessage(toKoreanError(error), true);
          return;
        }

        closeAuthModal();
      } catch (err) {
        isExplicitLogin = false;
        showAuthMessage(toKoreanError(err), true);
      } finally {
        els.authSubmitBtn.disabled = false;
      }
      return;
    }

    /* -------------------- D. 회원가입 처리 -------------------- */
    const username = els.usernameInput.value.trim().toLowerCase();
    const nickname = els.nicknameInput.value.trim();
    const email = els.emailInput.value.trim();

    const userErr = validateUsernameFormat(username);
    if (userErr) {
      showHint(els.usernameCheckHint, userErr, false);
      els.usernameInput.focus();
      return;
    }

    const nickErr = validateNicknameFormat(nickname);
    if (nickErr) {
      showHint(els.nicknameCheckHint, nickErr, false);
      els.nicknameInput.focus();
      return;
    }

    if (!email) {
      showAuthMessage("인증 및 비밀번호 찾기용 이메일을 입력해 주세요.");
      els.emailInput.focus();
      return;
    }

    if (password.length < 6) {
      showAuthMessage("비밀번호는 6자 이상으로 입력해 주세요.");
      els.pwInput.focus();
      return;
    }

    if (password !== els.pwConfirmInput.value) {
      showAuthMessage("비밀번호 확인이 일치하지 않아요.");
      els.pwConfirmInput.focus();
      return;
    }

    // 필수 약관 동의 확인
    if (!els.agreeTermsInput.checked || !els.agreePrivacyInput.checked) {
      showAuthMessage("필수 이용약관과 개인정보 수집·이용에 동의해 주세요.");
      return;
    }

    // 중복 확인을 안 눌렀거나 입력값을 바꿨다면 가입 직전 자동 확인
    if (verifiedUsername !== username) {
      const ok = await checkUsernameAvailability();
      if (!ok) {
        els.usernameInput.focus();
        return;
      }
    }

    if (verifiedNickname !== nickname) {
      const ok = await checkNicknameAvailability();
      if (!ok) {
        els.nicknameInput.focus();
        return;
      }
    }

    els.authSubmitBtn.disabled = true;
    showAuthMessage("계정을 생성하고 있어요...", false);
    isExplicitLogin = true;

    try {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: {
          data: {
            username,
            nickname,
            agreed_terms: true,
          },
        },
      });

      if (error) {
        isExplicitLogin = false;
        showAuthMessage(toKoreanError(error), true);
        return;
      }

      // 추후 Confirm email(이메일 인증)을 켰을 때의 안내
      if (!data.session) {
        isExplicitLogin = false;
        showAuthMessage(
          "가입이 완료되었어요! 입력하신 이메일함에서 인증 링크를 누른 뒤 아이디로 로그인해 주세요.",
          false,
        );
        return;
      }

      closeAuthModal();
    } catch (err) {
      isExplicitLogin = false;
      showAuthMessage(toKoreanError(err), true);
    } finally {
      els.authSubmitBtn.disabled = false;
    }
  }

  async function handleLogout() {
    if (!client) return;
    const ok = confirm(
      "로그아웃할까요?\n저장된 데이터는 계정에 안전하게 보관되며, 화면은 비로그인 모드로 전환됩니다.",
    );
    if (!ok) return;

    const { error } = await client.auth.signOut();
    if (error) {
      alert(toKoreanError(error));
    }
  }

  function showDeleteMessage(text, isError = true) {
    if (!els.deleteAccountMessage) return;
    if (!text) {
      els.deleteAccountMessage.classList.add("hidden");
      els.deleteAccountMessage.textContent = "";
      return;
    }
    els.deleteAccountMessage.textContent = text;
    els.deleteAccountMessage.classList.remove("hidden", "is-error", "is-ok");
    els.deleteAccountMessage.classList.add(isError ? "is-error" : "is-ok");
  }

  function openDeleteModal() {
    if (!client || !activeUserId) {
      alert("로그인 상태에서만 회원탈퇴를 진행할 수 있어요.");
      return;
    }
    if (els.deleteAccountForm) els.deleteAccountForm.reset();
    showDeleteMessage("");
    els.deleteAccountModal.classList.remove("hidden");
    setTimeout(() => els.deleteConfirmPwInput?.focus(), 50);
  }

  function closeDeleteModal() {
    if (!els.deleteAccountModal) return;
    els.deleteAccountModal.classList.add("hidden");
    showDeleteMessage("");
  }

  async function handleDeleteAccount(e) {
    e.preventDefault();
    if (!client || !activeUserId || !activeUserEmail) return;

    const password = els.deleteConfirmPwInput.value;
    if (!password) {
      showDeleteMessage("본인 확인을 위해 현재 비밀번호를 입력해 주세요.");
      els.deleteConfirmPwInput.focus();
      return;
    }

    const ok = confirm(
      "정말로 탈퇴하시겠습니까?\n계정과 모든 클라우드 기록이 즉시 삭제되며 복구할 수 없습니다.",
    );
    if (!ok) return;

    els.confirmDeleteAccountBtn.disabled = true;
    showDeleteMessage("비밀번호를 확인하고 있어요...", false);

    try {
      // 1) 현재 비밀번호 재검증
      const { error: verifyErr } = await client.auth.signInWithPassword({
        email: activeUserEmail,
        password,
      });

      if (verifyErr) {
        showDeleteMessage("비밀번호가 올바르지 않아요.", true);
        els.deleteConfirmPwInput.focus();
        return;
      }

      // 2) Supabase RPC로 데이터 및 계정 영구 삭제
      showDeleteMessage("계정과 데이터를 삭제하고 있어요...", false);
      const { error: deleteErr } = await client.rpc("delete_own_account");

      if (deleteErr) {
        console.error("회원탈퇴 오류:", deleteErr);
        showDeleteMessage(
          "탈퇴 처리 중 오류가 발생했어요. SQL 함수 설정을 확인해 주세요.",
          true,
        );
        return;
      }

      // 3) 브라우저 로컬 세션 정리
      try {
        await client.auth.signOut({ scope: "local" });
      } catch (_) {
        // 이미 삭제된 계정이므로 로컬 정리 중 오류는 무시
      }

      // 4) 비로그인 모드로 화면 전환
      activeUserId = null;
      activeUsername = "";
      activeUserEmail = "";
      activeNickname = "";
      App.storage.disableCloudMode();
      updateHeaderAuthUI();
      if (App.settings && App.settings.reload) App.settings.reload();
      if (App.calendar && App.calendar.render) App.calendar.render();

      closeDeleteModal();
      alert("회원탈퇴가 완료되었어요. 그동안 이용해 주셔서 감사합니다.");
    } catch (err) {
      showDeleteMessage(toKoreanError(err), true);
    } finally {
      els.confirmDeleteAccountBtn.disabled = false;
    }
  }

  /* ==========================================================================
   * 6. DOM 바인딩 및 초기화
   * ========================================================================== */
  function bindConsentEvents() {
    const syncAgreeAll = () => {
      if (!els.agreeAllInput) return;
      els.agreeAllInput.checked =
        els.agreeTermsInput.checked && els.agreePrivacyInput.checked;
    };

    if (els.agreeAllInput) {
      els.agreeAllInput.addEventListener("change", () => {
        const checked = els.agreeAllInput.checked;
        els.agreeTermsInput.checked = checked;
        els.agreePrivacyInput.checked = checked;
      });
    }

    if (els.agreeTermsInput) {
      els.agreeTermsInput.addEventListener("change", syncAgreeAll);
    }
    if (els.agreePrivacyInput) {
      els.agreePrivacyInput.addEventListener("change", syncAgreeAll);
    }

    // [보기] 버튼 클릭 시 약관 전문 펼치기 / 접기
    document.querySelectorAll("[data-consent-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = document.getElementById(btn.dataset.consentToggle);
        if (!target) return;
        const isHidden = target.classList.toggle("hidden");
        btn.textContent = isHidden ? "보기" : "접기";
      });
    });
  }

  function bindAuthDOM() {
    els = {
      openAuthBtn: document.getElementById("openAuthBtn"),
      bannerLoginBtn: document.getElementById("bannerLoginBtn"),
      guestBanner: document.getElementById("guestSyncBanner"),
      userBox: document.getElementById("authUserBox"),
      userEmailText: document.getElementById("authUserEmail"),
      syncBadge: document.getElementById("syncStatusBadge"),
      logoutBtn: document.getElementById("logoutBtn"),
      authModal: document.getElementById("authModal"),
      authModalTitle: document.getElementById("authModalTitle"),
      authGuideText: document.getElementById("authGuideText"),
      closeAuthModalBtn: document.getElementById("closeAuthModalBtn"),
      authTabsWrap: document.getElementById("authTabsWrap"),
      authTabs: document.querySelectorAll("[data-auth-tab]"),
      authForm: document.getElementById("authForm"),
      loginIdGroup: document.getElementById("authLoginIdGroup"),
      loginIdInput: document.getElementById("authLoginIdInput"),
      resetIdGroup: document.getElementById("authResetIdGroup"),
      resetIdInput: document.getElementById("authResetIdInput"),
      usernameGroup: document.getElementById("authUsernameGroup"),
      usernameInput: document.getElementById("authUsernameInput"),
      checkUsernameBtn: document.getElementById("checkUsernameBtn"),
      usernameCheckHint: document.getElementById("usernameCheckHint"),
      nicknameGroup: document.getElementById("authNicknameGroup"),
      nicknameInput: document.getElementById("authNicknameInput"),
      checkNicknameBtn: document.getElementById("checkNicknameBtn"),
      nicknameCheckHint: document.getElementById("nicknameCheckHint"),
      emailGroup: document.getElementById("authEmailGroup"),
      emailInput: document.getElementById("authEmailInput"),
      pwGroup: document.getElementById("authPasswordGroup"),
      pwLabel: document.getElementById("authPasswordLabel"),
      pwInput: document.getElementById("authPasswordInput"),
      pwConfirmGroup: document.getElementById("authPasswordConfirmGroup"),
      pwConfirmLabel: document.getElementById("authPasswordConfirmLabel"),
      pwConfirmInput: document.getElementById("authPasswordConfirmInput"),
      pwConfirmHint: document.getElementById("pwConfirmHint"),
      consentGroup: document.getElementById("authConsentGroup"),
      agreeAllInput: document.getElementById("agreeAllInput"),
      agreeTermsInput: document.getElementById("agreeTermsInput"),
      agreePrivacyInput: document.getElementById("agreePrivacyInput"),
      authMessage: document.getElementById("authMessage"),
      authSubmitBtn: document.getElementById("authSubmitBtn"),
      authForgotRow: document.getElementById("authForgotRow"),
      openForgotPwBtn: document.getElementById("openForgotPwBtn"),
      authBackLoginRow: document.getElementById("authBackLoginRow"),
      backToLoginBtn: document.getElementById("backToLoginBtn"),
      openDeleteAccountBtn: document.getElementById("openDeleteAccountBtn"),
      deleteAccountModal: document.getElementById("deleteAccountModal"),
      closeDeleteModalBtn: document.getElementById("closeDeleteModalBtn"),
      cancelDeleteAccountBtn: document.getElementById("cancelDeleteAccountBtn"),
      deleteAccountForm: document.getElementById("deleteAccountForm"),
      deleteConfirmPwInput: document.getElementById("deleteConfirmPwInput"),
      deleteAccountMessage: document.getElementById("deleteAccountMessage"),
      confirmDeleteAccountBtn: document.getElementById(
        "confirmDeleteAccountBtn",
      ),
    };

    if (els.openAuthBtn) {
      els.openAuthBtn.addEventListener("click", () => openAuthModal("login"));
    }
    if (els.bannerLoginBtn) {
      els.bannerLoginBtn.addEventListener("click", () =>
        openAuthModal("login"),
      );
    }
    if (els.logoutBtn) {
      els.logoutBtn.addEventListener("click", handleLogout);
    }
    if (els.closeAuthModalBtn) {
      els.closeAuthModalBtn.addEventListener("click", closeAuthModal);
    }
    if (els.authModal) {
      els.authModal.addEventListener("click", (e) => {
        if (e.target === els.authModal) closeAuthModal();
      });
    }
    els.authTabs.forEach((tab) => {
      tab.addEventListener("click", () => setAuthMode(tab.dataset.authTab));
    });

    // bindAuthDOM() 아래쪽 이벤트 바인딩 영역에 추가
    if (els.openDeleteAccountBtn) {
      els.openDeleteAccountBtn.addEventListener("click", openDeleteModal);
    }
    if (els.closeDeleteModalBtn) {
      els.closeDeleteModalBtn.addEventListener("click", closeDeleteModal);
    }
    if (els.cancelDeleteAccountBtn) {
      els.cancelDeleteAccountBtn.addEventListener("click", closeDeleteModal);
    }
    if (els.deleteAccountModal) {
      els.deleteAccountModal.addEventListener("click", (e) => {
        if (e.target === els.deleteAccountModal) closeDeleteModal();
      });
    }
    if (els.deleteAccountForm) {
      els.deleteAccountForm.addEventListener("submit", handleDeleteAccount);
    }

    // 로그인 -> 비밀번호 찾기 전환 (로그인 칸에 적은 아이디 자동 이어받기)
    if (els.openForgotPwBtn) {
      els.openForgotPwBtn.addEventListener("click", () => {
        const typedId = els.loginIdInput?.value.trim() || "";
        setAuthMode("forgot");
        if (typedId && els.resetIdInput) {
          els.resetIdInput.value = typedId;
        }
        els.resetIdInput?.focus();
      });
    }

    // 비밀번호 찾기 -> 로그인 돌아가기
    if (els.backToLoginBtn) {
      els.backToLoginBtn.addEventListener("click", () => {
        setAuthMode("login");
        els.loginIdInput?.focus();
      });
    }

    if (els.checkUsernameBtn) {
      els.checkUsernameBtn.addEventListener("click", checkUsernameAvailability);
    }
    if (els.checkNicknameBtn) {
      els.checkNicknameBtn.addEventListener("click", checkNicknameAvailability);
    }

    // 중복 확인 후 입력값을 수정하면 확인 상태 초기화
    if (els.usernameInput) {
      els.usernameInput.addEventListener("input", () => {
        if (
          verifiedUsername &&
          els.usernameInput.value.trim().toLowerCase() !== verifiedUsername
        ) {
          verifiedUsername = "";
          showHint(els.usernameCheckHint, "");
        }
      });
    }
    if (els.nicknameInput) {
      els.nicknameInput.addEventListener("input", () => {
        if (
          verifiedNickname &&
          els.nicknameInput.value.trim() !== verifiedNickname
        ) {
          verifiedNickname = "";
          showHint(els.nicknameCheckHint, "");
        }
      });
    }

    if (els.pwInput) {
      els.pwInput.addEventListener("input", updatePasswordConfirmHint);
    }
    if (els.pwConfirmInput) {
      els.pwConfirmInput.addEventListener("input", updatePasswordConfirmHint);
    }

    bindConsentEvents();

    if (els.authForm) {
      els.authForm.addEventListener("submit", handleAuthSubmit);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindAuthDOM();
    registerCloudAdapter();

    if (!window.supabase || !isConfigured()) {
      updateHeaderAuthUI();
      return;
    }

    client = window.supabase.createClient(
      SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY,
    );

    client.auth.onAuthStateChange((event, session) => {
      setTimeout(() => {
        handleSessionChange(event, session);
      }, 0);
    });
  });

  App.auth = {
    openModal: openAuthModal,
    closeModal: closeAuthModal,
    getUser: () =>
      activeUserId
        ? {
            id: activeUserId,
            username: activeUsername,
            email: activeUserEmail,
            nickname: activeNickname,
          }
        : null,
  };
})((window.PayrollApp = window.PayrollApp || {}));
