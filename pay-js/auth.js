/**
 * ============================================================================
 * 출퇴근 월급계산기 - Supabase 아이디 로그인 · 닉네임 · 클라우드 동기화 (auth.js)
 * ----------------------------------------------------------------------------
 * - 로그인:   아이디 + 비밀번호 (내부에서 연결된 이메일 조회 후 Supabase 인증)
 * - 회원가입: 아이디(중복확인) + 닉네임(중복확인) + 이메일 + 비밀번호 + 약관 동의
 * - 화면표시: 로그인 시 상단에 '닉네임님' 표시
 * ============================================================================
 */
(function (App) {
  /* ==========================================================================
   * ★ [필수 확인] 본인의 Project URL과 Publishable Key를 그대로 넣어주세요
   * ========================================================================== */
  const SUPABASE_URL = "https://lgkfuqixwftqnurnrxtu.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY =
    "sb_publishable_Hsv0YyuG3HHnHrm2J-Wldw_U7n_Fjbb";

  // 아이디: 영문·숫자·밑줄(_) 4~16자 / 닉네임: 한글·영문·숫자·밑줄(_) 2~12자
  const USERNAME_REGEX = /^[a-zA-Z0-9_]{4,16}$/;
  const NICKNAME_REGEX = /^[가-힣a-zA-Z0-9_]{2,12}$/;

  let client = null;
  let activeUserId = null;
  let activeUsername = "";
  let activeUserEmail = "";
  let activeNickname = "";
  let authMode = "login"; // "login" | "signup"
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
    if (
      msg.includes("Unable to validate email") ||
      msg.includes("Invalid email")
    ) {
      return "올바른 이메일 형식으로 입력해 주세요.";
    }
    if (msg.includes("Email not confirmed")) {
      return "이메일 인증이 완료되지 않았어요. 메일함의 인증 링크를 먼저 눌러주세요.";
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
    setSyncBadge("로그인중", "ok");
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
    setSyncBadge("로그인중", "ok");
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
    setSyncBadge("로그인중", "ok");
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
   * 4. 로그인 세션 변경 처리 (비로그인 기록 병합 팝업 없이 계정 데이터 즉시 로드)
   * ========================================================================== */
  async function handleSessionChange(event, session) {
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
        setSyncBadge("로그인중", "ok");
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
   * 5. 로그인 / 회원가입 모달 및 약관 동의 제어
   * ========================================================================== */
  function setAuthMode(nextMode) {
    authMode = nextMode === "signup" ? "signup" : "login";
    verifiedUsername = "";
    verifiedNickname = "";

    els.authTabs.forEach((tab) => {
      const isActive = tab.dataset.authTab === authMode;
      tab.classList.toggle("active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
    });

    const isSignup = authMode === "signup";

    // 로그인 전용 vs 회원가입 전용 필드 전환 (숨긴 입력칸은 required 해제 필수)
    els.loginIdGroup.classList.toggle("hidden", isSignup);
    els.loginIdInput.required = !isSignup;

    els.usernameGroup.classList.toggle("hidden", !isSignup);
    els.usernameInput.required = isSignup;

    els.nicknameGroup.classList.toggle("hidden", !isSignup);
    els.nicknameInput.required = isSignup;

    els.emailGroup.classList.toggle("hidden", !isSignup);
    els.emailInput.required = isSignup;

    els.pwConfirmGroup.classList.toggle("hidden", !isSignup);
    els.pwConfirmInput.required = isSignup;

    els.consentGroup.classList.toggle("hidden", !isSignup);

    els.pwInput.autocomplete = isSignup ? "new-password" : "current-password";
    els.authSubmitBtn.textContent = isSignup ? "가입하고 바로 시작" : "로그인";

    showHint(els.usernameCheckHint, "");
    showHint(els.nicknameCheckHint, "");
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
    // ★ 이 3줄만 추가
    document.querySelectorAll("[data-consent-toggle]").forEach((btn) => {
      btn.textContent = "보기";
    });
    // ★ 아래 두 줄은 그대로 유지!
    setAuthMode(defaultMode);
    els.authModal.classList.remove("hidden");

    setTimeout(() => {
      const target =
        defaultMode === "signup" ? els.usernameInput : els.loginIdInput;
      target?.focus();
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

    const password = els.pwInput.value;

    /* -------------------- A. 아이디 로그인 처리 -------------------- */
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

    /* -------------------- B. 회원가입 처리 -------------------- */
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
      closeAuthModalBtn: document.getElementById("closeAuthModalBtn"),
      authTabs: document.querySelectorAll("[data-auth-tab]"),
      authForm: document.getElementById("authForm"),
      loginIdGroup: document.getElementById("authLoginIdGroup"),
      loginIdInput: document.getElementById("authLoginIdInput"),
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
      pwInput: document.getElementById("authPasswordInput"),
      pwConfirmGroup: document.getElementById("authPasswordConfirmGroup"),
      pwConfirmInput: document.getElementById("authPasswordConfirmInput"),
      consentGroup: document.getElementById("authConsentGroup"),
      agreeAllInput: document.getElementById("agreeAllInput"),
      agreeTermsInput: document.getElementById("agreeTermsInput"),
      agreePrivacyInput: document.getElementById("agreePrivacyInput"),
      authMessage: document.getElementById("authMessage"),
      authSubmitBtn: document.getElementById("authSubmitBtn"),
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
