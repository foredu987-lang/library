/**
 * 飛沙國中「圖書館搬書大作戰」— 雙模式互動系統（驗證版 ＋ 聲光遊戲版 ＋ 浮動密碼 ＋ 通關英雄榜）
 */
(function () {
  "use strict";

  const CFG = window.GAME_CONFIG || {};

  // =========================================================
  // 1. 角色與貨物資料定義（與學習單完全一致）
  // =========================================================
  const PEOPLE = [
    { id: "xia",  name: "阿霞", short: "霞", weight: 45, img: "assets/char_xia.jpg" },
    { id: "bi",   name: "小碧", short: "碧", weight: 50, img: "assets/char_bi.jpg" },
    { id: "an",   name: "安安", short: "安", weight: 55, img: "assets/char_an.jpg" },
    { id: "ming", name: "小明", short: "明", weight: 75, img: "assets/char_ming.jpg" },
    { id: "quan", name: "阿權", short: "權", weight: 85, img: "assets/char_quan.jpg" }
  ];

  const CARGO_ITEMS = [
    { id: "cart", name: "推車", fullName: "手推車", weight: 10, img: "assets/item_cart.jpg" },
    { id: "boxA", name: "A箱",  fullName: "A箱",    weight: 15, img: "assets/item_boxA.jpg" },
    { id: "boxB", name: "B箱",  fullName: "B箱",    weight: 20, img: "assets/item_boxB.jpg" }
  ];

  const ALL_ENTITIES = [
    ...PEOPLE.map((p) => ({ ...p, isCargo: false })),
    ...CARGO_ITEMS.map((c) => ({ ...c, isCargo: true }))
  ];

  const MAX_WEIGHT = 120;
  const MAX_AN_RIDES = 2;
  const OPTIMAL_TRIPS = 9;
  const INITIAL_PLAN_ROWS = 9;
  const MAX_PLAN_ROWS = 15;

  const STORAGE_KEYS = {
    BOARD: "feisha_library_elevator_board_v2",
    ATTEMPTS: "feisha_library_elevator_attempts_v2",
    SOUND: "feisha_library_elevator_sound_v1"
  };

  // =========================================================
  // 2. Web Audio API 聲光音效引擎（零外部音檔、離線可用）
  // =========================================================
  const SoundFX = {
    ctx: null,
    enabled: localStorage.getItem(STORAGE_KEYS.SOUND) !== "off",

    ensureCtx() {
      if (!this.enabled) return null;
      try {
        if (!this.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) this.ctx = new AC();
        }
        if (this.ctx && this.ctx.state === "suspended") {
          this.ctx.resume();
        }
        return this.ctx;
      } catch (_) {
        return null;
      }
    },

    tone(freq, startOffset, duration, type = "sine", gainVal = 0.16, freqEnd = null) {
      const ctx = this.ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime + startOffset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (freqEnd !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainVal, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    },

    playBoard() {
      this.tone(520, 0, 0.09, "triangle", 0.14, 720);
    },

    playUnboard() {
      this.tone(440, 0, 0.08, "triangle", 0.12, 300);
    },

    playUnlock() {
      this.tone(523.25, 0, 0.12, "triangle", 0.15);
      this.tone(659.25, 0.09, 0.14, "triangle", 0.15);
      this.tone(783.99, 0.18, 0.22, "sine", 0.16);
    },

    playDoorClose() {
      this.tone(190, 0, 0.16, "sawtooth", 0.05, 130);
    },

    playMove(isUp) {
      this.tone(isUp ? 220 : 340, 0, 0.48, "sine", 0.07, isUp ? 360 : 210);
    },

    playDingDong() {
      // 經典無障礙電梯抵達「叮～咚！」雙音鐘聲
      this.tone(659.25, 0, 0.32, "sine", 0.18);
      this.tone(1318.5, 0, 0.22, "sine", 0.05);
      this.tone(523.25, 0.22, 0.45, "sine", 0.20);
      this.tone(1046.5, 0.22, 0.30, "sine", 0.05);
    },

    playPerfectLoad() {
      this.tone(783.99, 0.05, 0.18, "triangle", 0.12);
      this.tone(1046.5, 0.15, 0.28, "sine", 0.14);
    },

    playError() {
      this.tone(220, 0, 0.15, "square", 0.11, 180);
      this.tone(175, 0.17, 0.24, "square", 0.12, 140);
    },

    playVictory() {
      const notes = [
        [523.25, 0.00, 0.14],
        [659.25, 0.13, 0.14],
        [783.99, 0.26, 0.14],
        [1046.5, 0.40, 0.28],
        [783.99, 0.58, 0.12],
        [1046.5, 0.72, 0.50]
      ];
      notes.forEach(([f, t, d]) => this.tone(f, t, d, "triangle", 0.17));
    }
  };

  // =========================================================
  // 3. 浮動密碼演算法（與外層 teacher-key.html 100% 同步）
  // =========================================================
  function computeDynamicCode(secret, mode, slotIndex, separateByMode) {
    const modeTag = separateByMode ? mode : "shared";
    const raw = `${secret}|${modeTag}|slot:${slotIndex}|FEISHA_V2`;
    let h = 2166136261 >>> 0;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= h >>> 16;
    h = Math.imul(h, 2246822507) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 3266489909) >>> 0;
    h ^= h >>> 16;
    return String((h >>> 0) % 10000).padStart(4, "0");
  }

  function isPasswordRequiredForMode(mode) {
    const dyn = CFG.DYNAMIC_PASSWORD || {};
    if (dyn.ENABLED) return true;
    const statics = (CFG.STATIC_PASSWORDS && CFG.STATIC_PASSWORDS[mode]) || [];
    return statics.length > 0;
  }

  function validateClassroomPassword(mode, rawInput) {
    const input = String(rawInput || "").trim().toLowerCase();
    if (!isPasswordRequiredForMode(mode)) return true;
    if (!input) return false;

    // 1. 檢查靜態備用密碼
    const statics = (CFG.STATIC_PASSWORDS && CFG.STATIC_PASSWORDS[mode]) || [];
    if (statics.some((p) => String(p).trim().toLowerCase() === input)) {
      return true;
    }

    // 2. 檢查時間浮動密碼（含跨時段寬限期）
    const dyn = CFG.DYNAMIC_PASSWORD || {};
    if (dyn.ENABLED) {
      const secret = String(dyn.SECRET || "FEISHA-MATH-2026").trim();
      const rotateMin = Math.max(1, Number(dyn.ROTATE_MINUTES) || 60);
      const graceMin = Math.max(0, Number(dyn.GRACE_MINUTES) || 0);
      const separate = dyn.SEPARATE_BY_MODE !== false;
      const periodMs = rotateMin * 60 * 1000;

      const now = new Date();
      const localMs = now.getTime() - now.getTimezoneOffset() * 60000;
      const slot = Math.floor(localMs / periodMs);
      const elapsedMs = localMs % periodMs;

      const curCode = computeDynamicCode(secret, mode, slot, separate);
      if (input === curCode) return true;

      // 換碼後寬限期內仍接受上一時段密碼
      if (graceMin > 0 && elapsedMs <= graceMin * 60 * 1000) {
        const prevCode = computeDynamicCode(secret, mode, slot - 1, separate);
        if (input === prevCode) return true;
      }
    }

    return false;
  }

  // =========================================================
  // 4. 應用程式狀態
  // =========================================================
  let activeMode = null; // "verify" | "game"
  let currentStudent = null; // { className, seat, name, key }
  let lastVictoryData = null;
  let leaderboardCache = [];

  // 驗證版狀態
  let planRows = [];
  let selectedSlotIdx = 0;
  let activeDragPayload = null;
  let isSimulating = false;
  let simAbortFlag = false;

  // 遊戲版狀態
  let playState = null;
  let playHistory = [];
  let playLogs = [];
  let playBusy = false;
  let playRunCount = 1;
  let playWon = false;

  // =========================================================
  // 5. DOM 元素快取
  // =========================================================
  const $ = (id) => document.getElementById(id);

  const el = {
    navBtns: document.querySelectorAll(".nav-btn[data-tab]"),
    panels: {
      home: $("panelHome"),
      leaderboard: $("panelLeaderboard"),
      rules: $("panelRules")
    },
    navBoardCount: $("navBoardCount"),
    soundToggleBtn: $("soundToggleBtn"),
    soundToggleIcon: $("soundToggleIcon"),
    soundToggleText: $("soundToggleText"),

    // 首頁雙入口
    homeHub: $("homeHub"),
    chooseVerifyBtn: $("chooseVerifyBtn"),
    chooseGameBtn: $("chooseGameBtn"),

    // 登入閘門
    loginGate: $("loginGate"),
    backToHomeFromGateBtn: $("backToHomeFromGateBtn"),
    gateModePill: $("gateModePill"),
    gateModeBadge: $("gateModeBadge"),
    gateTitle: $("gateTitle"),
    pwRotateNote: $("pwRotateNote"),
    loginForm: $("loginForm"),
    inputClass: $("inputClass"),
    inputSeat: $("inputSeat"),
    inputName: $("inputName"),
    inputPassword: $("inputPassword"),
    passwordFieldWrap: $("passwordFieldWrap"),
    passwordHintText: $("passwordHintText"),
    togglePwBtn: $("togglePwBtn"),
    loginError: $("loginError"),
    classPresetList: $("classPresetList"),

    // 驗證版
    verifyWorkspace: $("verifyWorkspace"),
    displayStudentInfo: $("displayStudentInfo"),
    displayAttempts: $("displayAttempts"),
    displayBestBadge: $("displayBestBadge"),
    displayBestTrips: $("displayBestTrips"),
    backHomeFromVerifyBtn: $("backHomeFromVerifyBtn"),
    switchStudentBtn: $("switchStudentBtn"),
    simStepBadge: $("simStepBadge"),
    meterWeightText: $("meterWeightText"),
    meterWeightFill: $("meterWeightFill"),
    meterAnText: $("meterAnText"),
    anDots: $("anDots"),
    buildingStage: $("buildingStage"),
    zoneFloor3: $("zoneFloor3"),
    zoneFloor1: $("zoneFloor1"),
    floor3Count: $("floor3Count"),
    floor1Count: $("floor1Count"),
    trayFloor3: $("trayFloor3"),
    trayFloor1: $("trayFloor1"),
    elevatorCabin: $("elevatorCabin"),
    cabinDirBadge: $("cabinDirBadge"),
    trayElevator: $("trayElevator"),
    cabinWeightTag: $("cabinWeightTag"),
    simMessageBox: $("simMessageBox"),
    stateLogBody: $("stateLogBody"),
    openResultModalBtn: $("openResultModalBtn"),
    dragPalette: $("dragPalette"),
    palettePeople: $("palettePeople"),
    paletteCargo: $("paletteCargo"),
    tripList: $("tripList"),
    simSpeedSelect: $("simSpeedSelect"),
    addTripBtn: $("addTripBtn"),
    removeTripBtn: $("removeTripBtn"),
    clearPlanBtn: $("clearPlanBtn"),
    runVerifyBtn: $("runVerifyBtn"),
    stopVerifyBtn: $("stopVerifyBtn"),

    // 遊戲版
    playWorkspace: $("playWorkspace"),
    playStudentInfo: $("playStudentInfo"),
    playTripCount: $("playTripCount"),
    playResetCount: $("playResetCount"),
    playUndoBtn: $("playUndoBtn"),
    playRestartBtn: $("playRestartBtn"),
    backHomeFromPlayBtn: $("backHomeFromPlayBtn"),
    playSwitchStudentBtn: $("playSwitchStudentBtn"),
    playLedPanel: $("playLedPanel"),
    playLedText: $("playLedText"),
    playWeightText: $("playWeightText"),
    playWeightFill: $("playWeightFill"),
    playAnText: $("playAnText"),
    playAnDots: $("playAnDots"),
    playStepsText: $("playStepsText"),
    playBuildingStage: $("playBuildingStage"),
    playAlarmOverlay: $("playAlarmOverlay"),
    playSparkleOverlay: $("playSparkleOverlay"),
    playZoneFloor3: $("playZoneFloor3"),
    playZoneFloor1: $("playZoneFloor1"),
    playHint3F: $("playHint3F"),
    playHint1F: $("playHint1F"),
    playFloor3Count: $("playFloor3Count"),
    playFloor1Count: $("playFloor1Count"),
    playTrayFloor3: $("playTrayFloor3"),
    playTrayFloor1: $("playTrayFloor1"),
    playShaft: $("playShaft"),
    playLightBeam: $("playLightBeam"),
    playElevatorCabin: $("playElevatorCabin"),
    playCabinDoors: $("playCabinDoors"),
    playCabinDirBadge: $("playCabinDirBadge"),
    playTrayElevator: $("playTrayElevator"),
    playCabinWeightTag: $("playCabinWeightTag"),
    playScreenFloor: $("playScreenFloor"),
    playScreenArrow: $("playScreenArrow"),
    playGoBtn: $("playGoBtn"),
    playGoBtnText: $("playGoBtnText"),
    playUnloadBtn: $("playUnloadBtn"),
    playMessageBox: $("playMessageBox"),
    playLogBody: $("playLogBody"),
    playOpenResultModalBtn: $("playOpenResultModalBtn"),

    // 英雄榜
    syncModeBadge: $("syncModeBadge"),
    refreshBoardBtn: $("refreshBoardBtn"),
    exportCsvBtn: $("exportCsvBtn"),
    boardModeFilter: $("boardModeFilter"),
    boardClassFilter: $("boardClassFilter"),
    boardSearchInput: $("boardSearchInput"),
    boardStatsText: $("boardStatsText"),
    podiumGrid: $("podiumGrid"),
    leaderboardBody: $("leaderboardBody"),

    // 通關彈窗
    victoryModal: $("victoryModal"),
    closeVictoryBtn: $("closeVictoryBtn"),
    victoryMedal: $("victoryMedal"),
    victoryTitle: $("victoryTitle"),
    victorySubtitle: $("victorySubtitle"),
    vStudentName: $("vStudentName"),
    vTotalTrips: $("vTotalTrips"),
    vGradeText: $("vGradeText"),
    vAttemptsText: $("vAttemptsText"),
    vAnCount: $("vAnCount"),
    vSyncStatus: $("vSyncStatus"),
    victoryDuplicateAlert: $("victoryDuplicateAlert"),
    victoryDuplicateDesc: $("victoryDuplicateDesc"),
    downloadCertBtn: $("downloadCertBtn"),
    gotoBoardBtn: $("gotoBoardBtn"),
    tryAgainBtn: $("tryAgainBtn"),
    confettiCanvas: $("confettiCanvas")
  };

  // =========================================================
  // 6. 初始化與事件綁定
  // =========================================================
  function init() {
    setupConfigUI();
    updateSoundToggleUI();
    renderDragPalette();
    initPlanRows(INITIAL_PLAN_ROWS);
    bindEvents();
    resetVerifyStageToInitial();
    loadLeaderboard();
    showHomeHub();
  }

  function setupConfigUI() {
    const presets = Array.isArray(CFG.CLASS_PRESETS) ? CFG.CLASS_PRESETS : [];
    el.classPresetList.innerHTML = presets.map((c) => `<option value="${escapeHtml(c)}"></option>`).join("");

    if (isCloudEnabled()) {
      el.syncModeBadge.textContent = "☁️ 雲端全班即時同步";
      el.syncModeBadge.classList.add("cloud");
    } else {
      el.syncModeBadge.textContent = "💻 單機模式（本機瀏覽器）";
      el.syncModeBadge.classList.remove("cloud");
    }
  }

  function isCloudEnabled() {
    return typeof CFG.GOOGLE_SHEET_API_URL === "string" && CFG.GOOGLE_SHEET_API_URL.trim().startsWith("http");
  }

  function updateSoundToggleUI() {
    el.soundToggleBtn.classList.toggle("muted", !SoundFX.enabled);
    el.soundToggleIcon.textContent = SoundFX.enabled ? "🔊" : "🔇";
    el.soundToggleText.textContent = SoundFX.enabled ? "音效開" : "已靜音";
  }

  function bindEvents() {
    // 導覽切換
    el.navBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.tab;
        if (tab === "home") {
          if (isSimulating || playBusy) return;
          showHomeHub();
        } else {
          switchTab(tab);
        }
      });
    });

    // 音效開關
    el.soundToggleBtn.addEventListener("click", () => {
      SoundFX.enabled = !SoundFX.enabled;
      localStorage.setItem(STORAGE_KEYS.SOUND, SoundFX.enabled ? "on" : "off");
      updateSoundToggleUI();
      if (SoundFX.enabled) SoundFX.playBoard();
    });

    // 首頁雙入口
    el.chooseVerifyBtn.addEventListener("click", () => openLoginGate("verify"));
    el.chooseGameBtn.addEventListener("click", () => openLoginGate("game"));

    // 返回首頁
    el.backToHomeFromGateBtn.addEventListener("click", showHomeHub);
    el.backHomeFromVerifyBtn.addEventListener("click", () => {
      if (isSimulating) return;
      showHomeHub();
    });
    el.backHomeFromPlayBtn.addEventListener("click", () => {
      if (playBusy) return;
      showHomeHub();
    });

    // 密碼顯隱 & 登入表單
    el.togglePwBtn.addEventListener("click", () => {
      const isPw = el.inputPassword.type === "password";
      el.inputPassword.type = isPw ? "text" : "password";
      el.togglePwBtn.textContent = isPw ? "🙈" : "👁️";
    });
    el.loginForm.addEventListener("submit", handleLoginSubmit);

    // 切換學生
    const doSwitchStudent = () => {
      if (isSimulating || playBusy) return;
      currentStudent = null;
      lastVictoryData = null;
      openLoginGate(activeMode || "verify");
    };
    el.switchStudentBtn.addEventListener("click", doSwitchStudent);
    el.playSwitchStudentBtn.addEventListener("click", doSwitchStudent);

    // 驗證版工具按鈕
    el.addTripBtn.addEventListener("click", () => {
      if (isSimulating) return;
      if (planRows.length >= MAX_PLAN_ROWS) {
        setSimMessage("info", `最多可規劃 ${MAX_PLAN_ROWS} 趟（全員與貨物最少 9 趟內即可完成！）。`);
        return;
      }
      planRows.push({ riders: [], cargoItems: [] });
      selectedSlotIdx = planRows.length - 1;
      renderPlanList();
    });

    el.removeTripBtn.addEventListener("click", () => {
      if (isSimulating || planRows.length <= 1) return;
      planRows.pop();
      if (selectedSlotIdx >= planRows.length) selectedSlotIdx = planRows.length - 1;
      renderPlanList();
    });

    el.clearPlanBtn.addEventListener("click", () => {
      if (isSimulating) return;
      if (!confirm("確定要清空目前排入的所有趟次計畫嗎？")) return;
      initPlanRows(INITIAL_PLAN_ROWS);
      resetVerifyStageToInitial();
      setSimMessage("info", "已清空搬運計畫，請重新拖拉卡片排定後再驗證。");
    });

    el.runVerifyBtn.addEventListener("click", runBatchVerification);
    el.stopVerifyBtn.addEventListener("click", () => {
      simAbortFlag = true;
    });

    // 遊戲版操作按鈕
    el.playGoBtn.addEventListener("click", handlePlayLaunch);
    el.playUnloadBtn.addEventListener("click", handlePlayUnloadAll);
    el.playUndoBtn.addEventListener("click", handlePlayUndo);
    el.playRestartBtn.addEventListener("click", () => {
      if (playBusy) return;
      if (playLogs.length > 0 && !confirm("確定要重新開始這局遊戲挑戰嗎？")) return;
      playRunCount++;
      initPlayGame();
      SoundFX.playUnboard();
    });

    // 遊戲版電梯井道支援拖放登梯
    el.playShaft.addEventListener("dragover", (e) => {
      if (playBusy || playWon) return;
      e.preventDefault();
      el.playShaft.classList.add("drop-target");
    });
    el.playShaft.addEventListener("dragleave", (e) => {
      if (!el.playShaft.contains(e.relatedTarget)) {
        el.playShaft.classList.remove("drop-target");
      }
    });
    el.playShaft.addEventListener("drop", (e) => {
      e.preventDefault();
      el.playShaft.classList.remove("drop-target");
      if (playBusy || playWon) return;
      const itemId = e.dataTransfer ? e.dataTransfer.getData("text/play-item") : "";
      if (itemId) handlePlayToggleItem(itemId, "board");
    });

    // 英雄榜篩選與匯出
    el.refreshBoardBtn.addEventListener("click", () => loadLeaderboard(true));
    el.boardModeFilter.addEventListener("change", renderLeaderboard);
    el.boardClassFilter.addEventListener("change", renderLeaderboard);
    el.boardSearchInput.addEventListener("input", renderLeaderboard);
    el.exportCsvBtn.addEventListener("click", exportLeaderboardCsv);

    // 過關彈窗
    const openModalIfReady = () => {
      if (lastVictoryData) el.victoryModal.classList.remove("hidden");
    };
    el.openResultModalBtn.addEventListener("click", openModalIfReady);
    el.playOpenResultModalBtn.addEventListener("click", openModalIfReady);
    el.closeVictoryBtn.addEventListener("click", () => el.victoryModal.classList.add("hidden"));
    el.tryAgainBtn.addEventListener("click", () => el.victoryModal.classList.add("hidden"));
    el.gotoBoardBtn.addEventListener("click", () => {
      el.victoryModal.classList.add("hidden");
      switchTab("leaderboard");
    });
    el.downloadCertBtn.addEventListener("click", downloadCertificatePng);
  }

  function switchTab(tabName) {
    el.navBtns.forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    Object.keys(el.panels).forEach((k) => {
      el.panels[k].classList.toggle("active", k === tabName);
    });
    if (tabName === "leaderboard") {
      loadLeaderboard();
    }
  }

  // =========================================================
  // 7. 首頁與浮動密碼閘門切換
  // =========================================================
  function showHomeHub() {
    switchTab("home");
    el.homeHub.classList.remove("hidden");
    el.loginGate.classList.add("hidden");
    el.verifyWorkspace.classList.add("hidden");
    el.playWorkspace.classList.add("hidden");
  }

  function openLoginGate(mode) {
    activeMode = mode;
    const isGame = mode === "game";

    el.homeHub.classList.add("hidden");
    el.verifyWorkspace.classList.add("hidden");
    el.playWorkspace.classList.add("hidden");
    el.loginGate.classList.remove("hidden");

    el.gateModePill.textContent = isGame ? "🎮 遊戲版（無紙本聲光互動挑戰）" : "📋 驗證版（紙本驗證模式）";
    el.gateModePill.classList.toggle("is-play", isGame);
    el.gateModeBadge.textContent = isGame ? "無紙本直接探索 × 聲光互動挑戰" : "紙本推演 → 網頁動畫驗證";
    el.gateTitle.textContent = isGame ? "進入「遊戲版」— 填寫基本資料" : "進入「驗證版」— 填寫基本資料";
    el.passwordHintText.textContent = isGame
      ? CFG.PASSWORD_HINT_GAME || "請向老師領取本節課「遊戲版」浮動密碼即可開始！"
      : CFG.PASSWORD_HINT_VERIFY || "請先完成紙本狀態轉移表，舉手給老師確認後領取本節課「驗證版」浮動密碼！";

    const dyn = CFG.DYNAMIC_PASSWORD || {};
    if (dyn.ENABLED) {
      const mins = Number(dyn.ROTATE_MINUTES) || 60;
      el.pwRotateNote.textContent = `（每 ${mins} 分鐘隨時間自動更換）`;
    } else {
      el.pwRotateNote.textContent = "";
    }

    el.passwordFieldWrap.classList.toggle("hidden", !isPasswordRequiredForMode(mode));
    el.inputPassword.value = "";
    el.loginError.textContent = "";
  }

  function handleLoginSubmit(e) {
    e.preventDefault();
    const mode = activeMode || "verify";
    const className = el.inputClass.value.trim();
    const seat = el.inputSeat.value.trim();
    const name = el.inputName.value.trim();
    const pw = el.inputPassword.value.trim();

    if (!className) {
      el.loginError.textContent = "⚠️ 請填寫「班級」（例如 701）。";
      el.inputClass.focus();
      return;
    }
    if (!seat) {
      el.loginError.textContent = "⚠️ 請填寫「座號」。";
      el.inputSeat.focus();
      return;
    }
    if (!name) {
      el.loginError.textContent = "⚠️ 請填寫「姓名」。";
      el.inputName.focus();
      return;
    }

    if (!validateClassroomPassword(mode, pw)) {
      SoundFX.playError();
      const modeName = mode === "game" ? "遊戲版" : "驗證版";
      el.loginError.textContent = `❌ 本時段「${modeName}」浮動密碼不正確或已過期！請向老師確認最新密碼。`;
      el.inputPassword.focus();
      el.inputPassword.select();
      return;
    }

    el.loginError.textContent = "";
    SoundFX.playUnlock();

    const normalizedSeat = seat.padStart(2, "0");
    currentStudent = {
      className,
      seat: normalizedSeat,
      name,
      key: `${mode}|${className}|${normalizedSeat}|${name}`
    };

    el.loginGate.classList.add("hidden");
    if (mode === "game") {
      enterPlayWorkspace();
    } else {
      enterVerifyWorkspace();
    }
  }

  function getAttemptsMap() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEYS.ATTEMPTS) || "{}");
    } catch (_) {
      return {};
    }
  }

  function getStudentAttempts(studentKey) {
    return Number(getAttemptsMap()[studentKey] || 0);
  }

  function incrementStudentAttempts(studentKey) {
    const map = getAttemptsMap();
    const next = Number(map[studentKey] || 0) + 1;
    map[studentKey] = next;
    localStorage.setItem(STORAGE_KEYS.ATTEMPTS, JSON.stringify(map));
    return next;
  }

  // =========================================================
  // 8. 模式一：驗證版（拖拉排程 ＋ 批次動畫模擬）
  // =========================================================
  function enterVerifyWorkspace() {
    el.verifyWorkspace.classList.remove("hidden");
    el.playWorkspace.classList.add("hidden");
    el.displayStudentInfo.textContent = `${currentStudent.className} 班 ${currentStudent.seat} 號 ${currentStudent.name}`;
    el.openResultModalBtn.classList.add("hidden");
    updateVerifyBarStats();
    resetVerifyStageToInitial();
  }

  function updateVerifyBarStats() {
    if (!currentStudent) return;
    el.displayAttempts.textContent = String(getStudentAttempts(currentStudent.key));
    const best = leaderboardCache.find(
      (r) => makeRecordKey(r) === currentStudent.key
    );
    if (best) {
      el.displayBestBadge.classList.remove("hidden");
      el.displayBestTrips.textContent = String(best.trips);
    } else {
      el.displayBestBadge.classList.add("hidden");
    }
  }

  function renderDragPalette() {
    el.palettePeople.innerHTML = PEOPLE.map(
      (p) => `
      <div class="drag-card" draggable="true" data-id="${p.id}" data-kind="person" title="拖拉 ${p.name} 進下方趟次">
        <img src="${p.img}" alt="${p.name}" draggable="false" />
        <span class="drag-card-name">${p.name}</span>
        <span class="drag-card-wt">${p.weight}kg</span>
      </div>
    `
    ).join("");

    el.paletteCargo.innerHTML = CARGO_ITEMS.map(
      (c) => `
      <div class="drag-card cargo-card" draggable="true" data-id="${c.id}" data-kind="cargo" title="拖拉 ${c.fullName} 進下方趟次">
        <img src="${c.img}" alt="${c.fullName}" draggable="false" />
        <span class="drag-card-name">${c.fullName}</span>
        <span class="drag-card-wt">${c.weight}kg</span>
      </div>
    `
    ).join("");

    el.dragPalette.querySelectorAll(".drag-card").forEach((card) => {
      const id = card.dataset.id;
      const kind = card.dataset.kind;

      card.addEventListener("dragstart", (e) => {
        if (isSimulating) {
          e.preventDefault();
          return;
        }
        activeDragPayload = { id, kind, fromRow: null };
        card.classList.add("dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "copy";
          e.dataTransfer.setData("text/plain", JSON.stringify(activeDragPayload));
        }
      });

      card.addEventListener("dragend", () => {
        card.classList.remove("dragging");
        activeDragPayload = null;
        clearDragOverStyles();
      });

      card.addEventListener("click", () => {
        if (isSimulating) return;
        const targetIdx = Math.max(0, Math.min(selectedSlotIdx, planRows.length - 1));
        toggleItemInRow(targetIdx, id, kind);
      });

      attachTouchDrag(card, { id, kind, fromRow: null });
    });
  }

  function attachTouchDrag(sourceEl, payload) {
    let ghost = null;
    let startX = 0;
    let startY = 0;
    let moved = false;

    sourceEl.addEventListener("pointerdown", (e) => {
      if (isSimulating || e.pointerType === "mouse") return;
      startX = e.clientX;
      startY = e.clientY;
      moved = false;

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && Math.hypot(dx, dy) > 8) {
          moved = true;
          ghost = sourceEl.cloneNode(true);
          ghost.classList.add("drag-ghost");
          document.body.appendChild(ghost);
        }
        if (moved && ghost) {
          ev.preventDefault();
          ghost.style.left = `${ev.clientX}px`;
          ghost.style.top = `${ev.clientY}px`;
          clearDragOverStyles();
          const row = findTripRowAtPoint(ev.clientX, ev.clientY);
          if (row) row.classList.add("drag-over");
        }
      };

      const onUp = (ev) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (ghost) {
          ghost.remove();
          ghost = null;
        }
        clearDragOverStyles();
        if (moved) {
          const row = findTripRowAtPoint(ev.clientX, ev.clientY);
          if (row) applyDropToRow(Number(row.dataset.row), payload);
        }
      };

      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  }

  function findTripRowAtPoint(x, y) {
    const elem = document.elementFromPoint(x, y);
    return elem ? elem.closest(".trip-row") : null;
  }

  function clearDragOverStyles() {
    el.tripList.querySelectorAll(".trip-row.drag-over").forEach((r) => r.classList.remove("drag-over"));
  }

  function addItemToRow(rowIdx, id, kind) {
    const row = planRows[rowIdx];
    if (!row) return;
    const arr = kind === "person" ? row.riders : row.cargoItems;
    if (!arr.includes(id)) {
      arr.push(id);
      SoundFX.playBoard();
    }
    selectedSlotIdx = rowIdx;
  }

  function removeItemFromRow(rowIdx, id, kind) {
    const row = planRows[rowIdx];
    if (!row) return;
    const arr = kind === "person" ? row.riders : row.cargoItems;
    const pos = arr.indexOf(id);
    if (pos >= 0) {
      arr.splice(pos, 1);
      SoundFX.playUnboard();
    }
  }

  function toggleItemInRow(rowIdx, id, kind) {
    const row = planRows[rowIdx];
    if (!row) return;
    const arr = kind === "person" ? row.riders : row.cargoItems;
    const pos = arr.indexOf(id);
    if (pos >= 0) {
      arr.splice(pos, 1);
      SoundFX.playUnboard();
    } else {
      arr.push(id);
      SoundFX.playBoard();
    }
    selectedSlotIdx = rowIdx;
    renderPlanList();
  }

  function applyDropToRow(targetIdx, payload) {
    if (!payload || isSimulating) return;
    if (payload.fromRow !== null && payload.fromRow !== targetIdx) {
      removeItemFromRow(payload.fromRow, payload.id, payload.kind);
    }
    addItemToRow(targetIdx, payload.id, payload.kind);
    renderPlanList();
  }

  function initPlanRows(count) {
    planRows = [];
    for (let i = 0; i < count; i++) {
      planRows.push({ riders: [], cargoItems: [] });
    }
    selectedSlotIdx = 0;
    renderPlanList();
  }

  function formatRowSummaryTag(row) {
    const total = row.riders.length + row.cargoItems.length;
    if (total === 0) return "空槽";
    const parts = [];
    if (row.riders.length > 0) parts.push(`${row.riders.length}人`);
    if (row.cargoItems.length > 0) parts.push(`${row.cargoItems.length}物`);
    return parts.join(" ");
  }

  function renderPlanList() {
    el.tripList.innerHTML = planRows
      .map((row, idx) => {
        const tripNo = idx + 1;
        const isUp = tripNo % 2 === 1;
        const dirText = isUp ? "1F → 3F" : "3F → 1F";
        const dirClass = isUp ? "dir-up" : "dir-down";
        const isSelected = idx === selectedSlotIdx ? "selected-slot" : "";

        const orderedPpl = PEOPLE.filter((p) => row.riders.includes(p.id));
        const orderedCargo = CARGO_ITEMS.filter((c) => row.cargoItems.includes(c.id));

        const tokensHtml = [
          ...orderedPpl.map(
            (p) => `
            <span class="slot-token" draggable="true" data-row="${idx}" data-id="${p.id}" data-kind="person" title="點一下移出，或拖拉到其他趟次">
              <img src="${p.img}" alt="${p.name}" draggable="false" />
              <span>${p.name}</span>
              <span class="slot-token-x">✕</span>
            </span>
          `
          ),
          ...orderedCargo.map(
            (c) => `
            <span class="slot-token cargo" draggable="true" data-row="${idx}" data-id="${c.id}" data-kind="cargo" title="點一下移出，或拖拉到其他趟次">
              <img src="${c.img}" alt="${c.name}" draggable="false" />
              <span>${c.name}</span>
              <span class="slot-token-x">✕</span>
            </span>
          `
          )
        ].join("");

        const hasItems = orderedPpl.length > 0 || orderedCargo.length > 0;

        return `
          <div class="trip-row ${isSelected}" id="tripRow_${idx}" data-row="${idx}">
            <div class="trip-meta">
              <span class="trip-title">第 ${tripNo} 趟</span>
              <span class="dir-pill ${dirClass}">${dirText}</span>
            </div>
            <div class="trip-dropzone" data-row="${idx}">
              ${tokensHtml || `<span class="dropzone-placeholder">拖拉同學或貨物到此趟...</span>`}
            </div>
            <div class="trip-side-actions">
              <span class="trip-status-tag" id="tripTag_${idx}">${formatRowSummaryTag(row)}</span>
              ${
                hasItems
                  ? `<button type="button" class="slot-clear-btn" data-row="${idx}" ${isSimulating ? "disabled" : ""} title="清空此趟">清空</button>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("");

    el.tripList.querySelectorAll(".trip-row").forEach((rowEl) => {
      const rIdx = Number(rowEl.dataset.row);
      rowEl.addEventListener("click", (e) => {
        if (isSimulating) return;
        if (e.target.closest(".slot-token") || e.target.closest(".slot-clear-btn")) return;
        selectedSlotIdx = rIdx;
        el.tripList.querySelectorAll(".trip-row").forEach((r, i) => {
          r.classList.toggle("selected-slot", i === selectedSlotIdx);
        });
      });

      rowEl.addEventListener("dragover", (e) => {
        if (isSimulating) return;
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = activeDragPayload && activeDragPayload.fromRow !== null ? "move" : "copy";
        }
        rowEl.classList.add("drag-over");
      });

      rowEl.addEventListener("dragleave", (e) => {
        if (!rowEl.contains(e.relatedTarget)) rowEl.classList.remove("drag-over");
      });

      rowEl.addEventListener("drop", (e) => {
        e.preventDefault();
        rowEl.classList.remove("drag-over");
        if (isSimulating) return;
        let payload = activeDragPayload;
        if (!payload && e.dataTransfer) {
          try {
            payload = JSON.parse(e.dataTransfer.getData("text/plain"));
          } catch (_) {
            payload = null;
          }
        }
        applyDropToRow(rIdx, payload);
      });
    });

    el.tripList.querySelectorAll(".slot-token").forEach((tok) => {
      const rIdx = Number(tok.dataset.row);
      const id = tok.dataset.id;
      const kind = tok.dataset.kind;

      tok.addEventListener("click", (e) => {
        e.stopPropagation();
        if (isSimulating) return;
        removeItemFromRow(rIdx, id, kind);
        selectedSlotIdx = rIdx;
        renderPlanList();
      });

      tok.addEventListener("dragstart", (e) => {
        if (isSimulating) {
          e.preventDefault();
          return;
        }
        activeDragPayload = { id, kind, fromRow: rIdx };
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", JSON.stringify(activeDragPayload));
        }
      });

      tok.addEventListener("dragend", () => {
        activeDragPayload = null;
        clearDragOverStyles();
      });
    });

    el.tripList.querySelectorAll(".slot-clear-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (isSimulating) return;
        const rIdx = Number(btn.dataset.row);
        planRows[rIdx] = { riders: [], cargoItems: [] };
        selectedSlotIdx = rIdx;
        SoundFX.playUnboard();
        renderPlanList();
      });
    });
  }

  function createInitialState() {
    return {
      loc: { xia: 1, bi: 1, an: 1, ming: 1, quan: 1, cart: 1, boxA: 1, boxB: 1 },
      elevatorFloor: 1,
      inElevator: [],
      anRides: 0
    };
  }

  function resetVerifyStageToInitial() {
    const st = createInitialState();
    renderVerifyStage(st, 0, "停在 1F", null);
    setSimBadge("idle", "待機中（初始狀態）");
    resetLogTable(el.stateLogBody);
    clearRowHighlights();
  }

  function renderVerifyStage(state, currentWeight, cabinLabel, conflictFloor) {
    const f3Tokens = [];
    const f1Tokens = [];
    const elevTokens = [];

    ALL_ENTITIES.forEach((item) => {
      if (state.inElevator.includes(item.id)) elevTokens.push(item);
      else if (state.loc[item.id] === 3) f3Tokens.push(item);
      else f1Tokens.push(item);
    });

    const isConflictItem = (floor, id) => conflictFloor === floor && (id === "ming" || id === "quan");

    el.trayFloor3.innerHTML = f3Tokens.length
      ? f3Tokens.map((t) => renderStaticTokenHtml(t, isConflictItem(3, t.id))).join("")
      : `<span class="cabin-empty-hint">目前空無一人與貨物</span>`;
    el.trayFloor1.innerHTML = f1Tokens.length
      ? f1Tokens.map((t) => renderStaticTokenHtml(t, isConflictItem(1, t.id))).join("")
      : `<span class="cabin-empty-hint">已全數搬離 1 樓！</span>`;
    el.trayElevator.innerHTML = elevTokens.length
      ? elevTokens.map((t) => renderStaticTokenHtml(t, false)).join("")
      : `<span class="cabin-empty-hint">電梯空廂</span>`;

    el.floor3Count.textContent = `${f3Tokens.filter((t) => !t.isCargo).length} 人 / ${f3Tokens.filter((t) => t.isCargo).length} 貨物`;
    el.floor1Count.textContent = `${f1Tokens.filter((t) => !t.isCargo).length} 人 / ${f1Tokens.filter((t) => t.isCargo).length} 貨物`;

    el.zoneFloor3.classList.toggle("conflict-alert", conflictFloor === 3);
    el.zoneFloor1.classList.toggle("conflict-alert", conflictFloor === 1);

    el.elevatorCabin.classList.toggle("at-1f", state.elevatorFloor === 1);
    el.elevatorCabin.classList.toggle("at-3f", state.elevatorFloor === 3);
    el.elevatorCabin.classList.toggle("fast-move", el.simSpeedSelect.value === "fast");
    el.elevatorCabin.classList.toggle("cabin-error", currentWeight > MAX_WEIGHT);
    el.cabinDirBadge.textContent = cabinLabel || `停在 ${state.elevatorFloor}F`;
    el.cabinWeightTag.textContent = `${currentWeight} kg`;

    updateTelemetryUI(el.meterWeightText, el.meterWeightFill, el.meterAnText, el.anDots, currentWeight, state.anRides);
  }

  function updateTelemetryUI(wText, wFill, anText, anDotsWrap, weight, anRides) {
    wText.textContent = `${weight} / ${MAX_WEIGHT} kg`;
    const pct = Math.min(100, Math.round((weight / MAX_WEIGHT) * 100));
    wFill.style.width = `${pct}%`;
    wFill.classList.remove("warn", "over");
    if (weight > MAX_WEIGHT) wFill.classList.add("over");
    else if (weight >= 100) wFill.classList.add("warn");

    anText.textContent = `${anRides} / ${MAX_AN_RIDES} 次`;
    anDotsWrap.querySelectorAll(".an-dot").forEach((d, idx) => {
      d.classList.remove("used", "over");
      if (anRides > MAX_AN_RIDES) d.classList.add("over");
      else if (idx < anRides) d.classList.add("used");
    });
  }

  function renderStaticTokenHtml(item, isAlert) {
    return `
      <div class="token-card ${item.isCargo ? "cargo" : ""} ${isAlert ? "alert-token" : ""}">
        <img src="${item.img}" alt="${item.name}" />
        <div class="token-name">${item.name}</div>
        <div class="token-wt">${item.weight}kg</div>
      </div>
    `;
  }

  function setSimBadge(mode, text) {
    el.simStepBadge.className = "sim-step-badge";
    if (mode !== "idle") el.simStepBadge.classList.add(mode);
    el.simStepBadge.textContent = text;
  }

  function setSimMessage(type, text) {
    el.simMessageBox.className = `sim-banner ${type}`;
    el.simMessageBox.textContent = text;
  }

  function clearRowHighlights() {
    planRows.forEach((row, idx) => {
      const rowEl = $(`tripRow_${idx}`);
      const tagEl = $(`tripTag_${idx}`);
      if (rowEl) rowEl.classList.remove("active-sim", "passed-sim", "failed-sim");
      if (tagEl) tagEl.textContent = formatRowSummaryTag(row);
    });
  }

  function resetLogTable(tbody) {
    tbody.innerHTML = `
      <tr class="row-init">
        <td>初始</td>
        <td>—</td>
        <td>—</td>
        <td>—</td>
        <td>—</td>
        <td>0 次</td>
        <td>霞、碧、安、明、權<br/><small>(推車、A箱、B箱)</small></td>
        <td>（空）</td>
      </tr>
    `;
  }

  function appendLogRow(tbody, logItem, extraClass) {
    const tr = document.createElement("tr");
    if (extraClass) tr.className = extraClass;
    tr.innerHTML = `
      <td>第 ${logItem.tripNo} 趟</td>
      <td>${logItem.dir}</td>
      <td>${escapeHtml(logItem.ridersText)}</td>
      <td>${escapeHtml(logItem.cargoText)}</td>
      <td>${logItem.weight} kg</td>
      <td>${logItem.anRides} 次</td>
      <td>${logItem.f1Html}</td>
      <td>${logItem.f3Html}</td>
    `;
    tbody.appendChild(tr);
  }

  function formatCargoLabel(cargoIds) {
    if (!cargoIds || cargoIds.length === 0) return "無貨物";
    const hasCart = cargoIds.includes("cart");
    const hasA = cargoIds.includes("boxA");
    const hasB = cargoIds.includes("boxB");
    if (hasCart && !hasA && !hasB) return "空推車";
    if (hasCart && hasA && !hasB) return "推車 + A箱";
    if (hasCart && hasB && !hasA) return "推車 + B箱";
    return CARGO_ITEMS.filter((c) => cargoIds.includes(c.id)).map((c) => c.name).join(" + ");
  }

  function formatFloorSummaryHtml(loc, floor) {
    const ppl = PEOPLE.filter((p) => loc[p.id] === floor).map((p) => p.short);
    const car = CARGO_ITEMS.filter((c) => loc[c.id] === floor).map((c) => c.name);
    if (ppl.length === 0 && car.length === 0) return "（空）";
    const pplStr = ppl.length ? ppl.join("、") : "無人員";
    const carStr = car.length ? `<br/><small>(${car.join("、")})</small>` : "";
    return `${pplStr}${carStr}`;
  }

  function formatFloorSummaryPlain(loc, floor) {
    const ppl = PEOPLE.filter((p) => loc[p.id] === floor).map((p) => p.short);
    const car = CARGO_ITEMS.filter((c) => loc[c.id] === floor).map((c) => c.name);
    if (ppl.length === 0 && car.length === 0) return "（空）";
    const pplStr = ppl.length ? ppl.join("、") : "無人員";
    const carStr = car.length ? ` (${car.join("、")})` : "";
    return `${pplStr}${carStr}`;
  }

  function checkFloorConflict(loc) {
    for (const fl of [1, 3]) {
      const pplOnFloor = PEOPLE.filter((p) => loc[p.id] === fl).map((p) => p.id);
      if (pplOnFloor.length === 2 && pplOnFloor.includes("ming") && pplOnFloor.includes("quan")) {
        return fl;
      }
    }
    return null;
  }

  function validateTripDeparture(tripNo, orderedRiders, orderedCargo, currentAnRides) {
    const orderedCargoIds = orderedCargo.map((c) => c.id);
    const totalWeight =
      orderedRiders.reduce((s, p) => s + p.weight, 0) +
      orderedCargo.reduce((s, c) => s + c.weight, 0);

    if (orderedRiders.length === 0) {
      return { ok: false, weight: totalWeight, msg: `第 ${tripNo} 趟違規：每次電梯移動至少要有 1 位同學操作電梯！` };
    }
    if (orderedRiders.length > 2) {
      return { ok: false, weight: totalWeight, msg: `第 ${tripNo} 趟違規：電梯最多只能搭乘 2 位同學（您放入了 ${orderedRiders.length} 位）！` };
    }

    const hasCart = orderedCargoIds.includes("cart");
    const hasA = orderedCargoIds.includes("boxA");
    const hasB = orderedCargoIds.includes("boxB");
    if ((hasA || hasB) && !hasCart) {
      return { ok: false, weight: totalWeight, msg: `第 ${tripNo} 趟違規：搬運書箱必須使用「手推車」（不可徒手抱書箱進電梯）！` };
    }
    if (hasA && hasB) {
      return { ok: false, weight: totalWeight, msg: `第 ${tripNo} 趟違規：手推車每次最多只能載 1 箱書，不能同時載運 A 箱與 B 箱！` };
    }
    if (orderedRiders.length === 1 && orderedRiders[0].id === "bi") {
      return { ok: false, weight: totalWeight, msg: `第 ${tripNo} 趟違規：小碧不敢單獨搭電梯，搭乘時必須有另一位同學陪同！` };
    }
    if (totalWeight > MAX_WEIGHT) {
      return { ok: false, weight: totalWeight, msg: `第 ${tripNo} 趟超重違規：本趟電梯總重 ${totalWeight} kg，超過安全載重上限 ${MAX_WEIGHT} kg！` };
    }

    const includesAn = orderedRiders.some((p) => p.id === "an");
    const nextAnRides = currentAnRides + (includesAn ? 1 : 0);
    if (nextAnRides > MAX_AN_RIDES) {
      return {
        ok: false,
        weight: totalWeight,
        nextAnRides,
        msg: `第 ${tripNo} 趟違規：安安容易頭暈，整趟搬運任務最多只能搭乘 ${MAX_AN_RIDES} 次電梯（本趟將達第 ${nextAnRides} 次）！`
      };
    }

    return { ok: true, weight: totalWeight, nextAnRides };
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function runBatchVerification() {
    if (isSimulating || !currentStudent) return;

    let lastFilledIdx = -1;
    for (let i = planRows.length - 1; i >= 0; i--) {
      if (planRows[i].riders.length > 0 || planRows[i].cargoItems.length > 0) {
        lastFilledIdx = i;
        break;
      }
    }

    if (lastFilledIdx < 0) {
      SoundFX.playError();
      setSimMessage("error", "⚠️ 您尚未排入任何搬運趟次！請先將同學與貨物卡片拖拉到第 1 趟起的電梯槽。");
      return;
    }

    const activeTrips = planRows.slice(0, lastFilledIdx + 1);
    for (let i = 0; i < activeTrips.length; i++) {
      if (activeTrips[i].riders.length === 0 && activeTrips[i].cargoItems.length === 0) {
        SoundFX.playError();
        setSimMessage("error", `⚠️ 第 ${i + 1} 趟尚未排入內容！請補齊中間空白的趟次再進行驗證。`);
        return;
      }
    }

    const attemptNo = incrementStudentAttempts(currentStudent.key);
    updateVerifyBarStats();

    isSimulating = true;
    simAbortFlag = false;
    el.openResultModalBtn.classList.add("hidden");
    el.runVerifyBtn.classList.add("hidden");
    el.stopVerifyBtn.classList.remove("hidden");
    renderPlanList();
    resetVerifyStageToInitial();

    const fast = el.simSpeedSelect.value === "fast";
    const tBoard = fast ? 300 : 580;
    const tMove = fast ? 360 : 680;
    const tExit = fast ? 260 : 480;

    const state = createInitialState();
    const completedLogs = [];

    setSimBadge("running", `驗證中（共 ${activeTrips.length} 趟）`);
    setSimMessage("running", `🚀 第 ${attemptNo} 次驗證開始！正在依序模擬您的搬運計畫...`);

    const triggerFail = (rowIdx, errorMsg, conflictFloor, weightNow) => {
      SoundFX.playError();
      const rowEl = $(`tripRow_${rowIdx}`);
      const tagEl = $(`tripTag_${rowIdx}`);
      if (rowEl) {
        rowEl.classList.remove("active-sim");
        rowEl.classList.add("failed-sim");
        rowEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      if (tagEl) tagEl.textContent = "❌ 違規";

      renderVerifyStage(state, weightNow, `第 ${rowIdx + 1} 趟違規`, conflictFloor);
      el.buildingStage.classList.remove("shake");
      void el.buildingStage.offsetWidth;
      el.buildingStage.classList.add("shake");

      setSimBadge("error", `第 ${rowIdx + 1} 趟違規中斷`);
      setSimMessage("error", `❌ ${errorMsg} 請回到紙本檢視並修正計畫後再重新驗證！`);
    };

    try {
      for (let i = 0; i < activeTrips.length; i++) {
        if (simAbortFlag) {
          setSimBadge("idle", "已手動停止");
          setSimMessage("info", "已停止模擬驗證，您可以修改計畫後重新測試。");
          break;
        }

        const tripNo = i + 1;
        const fromFloor = state.elevatorFloor;
        const toFloor = fromFloor === 1 ? 3 : 1;
        const dirText = fromFloor === 1 ? "1F → 3F" : "3F → 1F";
        const trip = activeTrips[i];
        const orderedRiders = PEOPLE.filter((p) => trip.riders.includes(p.id));
        const orderedCargo = CARGO_ITEMS.filter((c) => trip.cargoItems.includes(c.id));
        const orderedCargoIds = orderedCargo.map((c) => c.id);

        const rowEl = $(`tripRow_${i}`);
        const tagEl = $(`tripTag_${i}`);
        if (rowEl) {
          rowEl.classList.add("active-sim");
          rowEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        if (tagEl) tagEl.textContent = "⏳ 模擬中...";
        setSimBadge("running", `執行第 ${tripNo} 趟（${dirText}）`);

        // 檢查所有人員與貨物是否在出發樓層
        for (const p of orderedRiders) {
          if (state.loc[p.id] !== fromFloor) {
            triggerFail(i, `第 ${tripNo} 趟違規：「${p.name}」目前在 ${state.loc[p.id]} 樓，不在 ${fromFloor} 樓，無法搭乘這趟電梯！`, null, 0);
            finishVerifySim();
            return;
          }
        }
        for (const c of orderedCargo) {
          if (state.loc[c.id] !== fromFloor) {
            triggerFail(i, `第 ${tripNo} 趟違規：「${c.fullName}」目前在 ${state.loc[c.id]} 樓，不在 ${fromFloor} 樓，無法帶進電梯！`, null, 0);
            finishVerifySim();
            return;
          }
        }

        // 登梯動畫
        const check = validateTripDeparture(tripNo, orderedRiders, orderedCargo, state.anRides);
        state.inElevator = [...orderedRiders.map((p) => p.id), ...orderedCargoIds];
        renderVerifyStage(state, check.weight, `準備 ${dirText}`, null);
        await sleep(tBoard);
        if (simAbortFlag) break;

        if (!check.ok) {
          if (check.nextAnRides) state.anRides = check.nextAnRides;
          triggerFail(i, check.msg, null, check.weight);
          finishVerifySim();
          return;
        }

        state.anRides = check.nextAnRides;
        state.elevatorFloor = toFloor;
        SoundFX.playMove(toFloor === 3);
        renderVerifyStage(state, check.weight, `移動中 ${dirText}`, null);
        await sleep(tMove);
        if (simAbortFlag) break;

        state.inElevator.forEach((id) => {
          state.loc[id] = toFloor;
        });
        state.inElevator = [];
        SoundFX.playDingDong();
        renderVerifyStage(state, 0, `抵達 ${toFloor}F`, null);

        const logEntry = {
          tripNo,
          dir: dirText,
          ridersText: orderedRiders.map((p) => p.name).join("、"),
          cargoText: formatCargoLabel(orderedCargoIds),
          weight: check.weight,
          anRides: state.anRides,
          f1Html: formatFloorSummaryHtml(state.loc, 1),
          f3Html: formatFloorSummaryHtml(state.loc, 3),
          f1Plain: formatFloorSummaryPlain(state.loc, 1),
          f3Plain: formatFloorSummaryPlain(state.loc, 3)
        };

        const conflictFloor = checkFloorConflict(state.loc);
        if (conflictFloor !== null) {
          appendLogRow(el.stateLogBody, logEntry, "row-error");
          triggerFail(i, `第 ${tripNo} 趟結束後違規：${conflictFloor} 樓單獨只剩下「阿權與小明」兩人，違反「避免單獨爭執」條件！`, conflictFloor, 0);
          finishVerifySim();
          return;
        }

        const allAt3F = Object.values(state.loc).every((fl) => fl === 3);
        completedLogs.push(logEntry);
        appendLogRow(el.stateLogBody, logEntry, allAt3F ? "row-goal" : "");

        if (rowEl) {
          rowEl.classList.remove("active-sim");
          rowEl.classList.add("passed-sim");
        }
        if (tagEl) tagEl.textContent = `✅ ${check.weight} kg`;

        await sleep(tExit);
        if (simAbortFlag) break;

        if (allAt3F) {
          setSimBadge("success", `🎉 第 ${tripNo} 趟完成任務！`);
          const isOptimal = tripNo === OPTIMAL_TRIPS;
          setSimMessage(
            "success",
            isOptimal
              ? `🏆 太棒了！全員、手推車與 A、B 兩箱書僅用最少 ${tripNo} 趟全數安全抵達 3F 圖書館，獲得滿分！`
              : `✅ 恭喜合法通關！全員與書箱共花 ${tripNo} 趟安全抵達 3F 圖書館（獲得基本分，也可繼續挑戰最少趟數！）。`
          );

          lastVictoryData = {
            mode: "verify",
            student: { ...currentStudent },
            trips: tripNo,
            attempts: attemptNo,
            anRides: state.anRides,
            logs: completedLogs,
            timestamp: Date.now(),
            timeStr: formatDateTime(new Date())
          };

          el.openResultModalBtn.classList.remove("hidden");
          finishVerifySim();
          handleVictory(lastVictoryData);
          return;
        }
      }

      if (!simAbortFlag) {
        SoundFX.playError();
        setSimBadge("error", "尚未全部抵達 3F");
        setSimMessage("error", `⚠️ 您的 ${activeTrips.length} 趟計畫都合法，但目前還有同學或貨物留在 1 樓！請補充後續趟次後再驗證。`);
      }
    } finally {
      finishVerifySim();
    }
  }

  function finishVerifySim() {
    isSimulating = false;
    el.runVerifyBtn.classList.remove("hidden");
    el.stopVerifyBtn.classList.add("hidden");
    el.tripList.querySelectorAll("button").forEach((b) => (b.disabled = false));
  }

  // =========================================================
  // 9. 模式二：遊戲版（無紙本聲光互動無障礙電梯挑戰）
  // =========================================================
  function enterPlayWorkspace() {
    el.verifyWorkspace.classList.add("hidden");
    el.playWorkspace.classList.remove("hidden");
    el.playStudentInfo.textContent = `${currentStudent.className} 班 ${currentStudent.seat} 號 ${currentStudent.name}`;
    playRunCount = Math.max(1, getStudentAttempts(currentStudent.key) + 1);
    initPlayGame();
  }

  function initPlayGame() {
    playState = createInitialState();
    playHistory = [];
    playLogs = [];
    playBusy = false;
    playWon = false;
    el.playOpenResultModalBtn.classList.add("hidden");
    el.playResetCount.textContent = String(playRunCount);
    resetLogTable(el.playLogBody);
    setPlayLed("idle", "1F 待命中");
    setPlayMessage("info", "👆 電梯停在 1F 穿堂！請點擊（或拖拉）1～2 位同學與貨物進電梯，再按「關門啟動前往 3F」。");
    renderPlayStage(null);
  }

  function getPlayCabinWeight() {
    return playState.inElevator.reduce((sum, id) => {
      const item = ALL_ENTITIES.find((e) => e.id === id);
      return sum + (item ? item.weight : 0);
    }, 0);
  }

  function renderPlayStage(conflictFloor) {
    const fl = playState.elevatorFloor;
    const f3Tokens = [];
    const f1Tokens = [];
    const elevTokens = [];

    ALL_ENTITIES.forEach((item) => {
      if (playState.inElevator.includes(item.id)) elevTokens.push(item);
      else if (playState.loc[item.id] === 3) f3Tokens.push(item);
      else f1Tokens.push(item);
    });

    const isConflictItem = (floor, id) => conflictFloor === floor && (id === "ming" || id === "quan");

    const buildFloorToken = (item, floor) => {
      const active = fl === floor && !playBusy && !playWon;
      const cls = active ? "can-board" : "locked-floor";
      const alertCls = isConflictItem(floor, item.id) ? "alert-token" : "";
      return `
        <div class="token-card play-token ${item.isCargo ? "cargo" : ""} ${cls} ${alertCls}"
             data-play-id="${item.id}" data-action="board" draggable="${active ? "true" : "false"}"
             title="${active ? `點擊或拖拉 ${item.name} 進電梯` : "電梯目前不在此樓層"}">
          <img src="${item.img}" alt="${item.name}" draggable="false" />
          <div class="token-name">${item.name}</div>
          <div class="token-wt">${item.weight}kg</div>
        </div>
      `;
    };

    const buildCabinToken = (item) => `
      <div class="token-card play-token in-cabin ${item.isCargo ? "cargo" : ""}"
           data-play-id="${item.id}" data-action="unboard" title="點擊讓 ${item.name} 離開電梯">
        <img src="${item.img}" alt="${item.name}" draggable="false" />
        <div class="token-name">${item.name}</div>
        <div class="token-wt">${item.weight}kg</div>
      </div>
    `;

    el.playTrayFloor3.innerHTML = f3Tokens.length
      ? f3Tokens.map((t) => buildFloorToken(t, 3)).join("")
      : `<span class="cabin-empty-hint">目前空無一人與貨物</span>`;

    el.playTrayFloor1.innerHTML = f1Tokens.length
      ? f1Tokens.map((t) => buildFloorToken(t, 1)).join("")
      : `<span class="cabin-empty-hint">已全數搬離 1 樓！</span>`;

    el.playTrayElevator.innerHTML = elevTokens.length
      ? elevTokens.map(buildCabinToken).join("")
      : `<span class="cabin-empty-hint">點擊或拖拉角色進電梯</span>`;

    // 綁定卡片點擊與拖曳
    [el.playTrayFloor1, el.playTrayFloor3, el.playTrayElevator].forEach((tray) => {
      tray.querySelectorAll(".play-token").forEach((card) => {
        const id = card.dataset.playId;
        const action = card.dataset.action;

        card.addEventListener("click", () => {
          if (playBusy || playWon) return;
          handlePlayToggleItem(id, action);
        });

        if (action === "board" && card.draggable) {
          card.addEventListener("dragstart", (e) => {
            if (e.dataTransfer) {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/play-item", id);
            }
          });
        }
      });
    });

    // 樓層狀態與高亮
    el.playFloor3Count.textContent = `${f3Tokens.filter((t) => !t.isCargo).length} 人 / ${f3Tokens.filter((t) => t.isCargo).length} 貨物`;
    el.playFloor1Count.textContent = `${f1Tokens.filter((t) => !t.isCargo).length} 人 / ${f1Tokens.filter((t) => t.isCargo).length} 貨物`;

    el.playZoneFloor3.classList.toggle("active-floor", fl === 3 && !playBusy && !playWon);
    el.playZoneFloor1.classList.toggle("active-floor", fl === 1 && !playBusy && !playWon);
    el.playZoneFloor3.classList.toggle("conflict-alert", conflictFloor === 3);
    el.playZoneFloor1.classList.toggle("conflict-alert", conflictFloor === 1);

    el.playHint3F.textContent = fl === 3 ? "👆 點擊或拖拉卡片進電梯" : "等待電梯抵達...";
    el.playHint1F.textContent = fl === 1 ? "👆 點擊或拖拉卡片進電梯" : "等待電梯抵達...";

    // 電梯位置與載重光效
    const weight = getPlayCabinWeight();
    el.playElevatorCabin.classList.toggle("at-1f", fl === 1);
    el.playElevatorCabin.classList.toggle("at-3f", fl === 3);
    el.playElevatorCabin.classList.toggle("cabin-error", weight > MAX_WEIGHT);
    el.playElevatorCabin.classList.toggle("full-load-glow", weight === MAX_WEIGHT);

    el.playCabinDirBadge.textContent = `停在 ${fl}F`;
    el.playCabinWeightTag.textContent = `${weight} / ${MAX_WEIGHT} kg`;

    // 主控面板顯示
    const targetFl = fl === 1 ? 3 : 1;
    el.playScreenFloor.textContent = `${fl}F`;
    el.playScreenArrow.textContent = fl === 1 ? "▲ 準備前往 3F" : "▼ 準備前往 1F";
    el.playGoBtnText.textContent = `關門啟動前往 ${targetFl}F ${fl === 1 ? "▲" : "▼"}`;
    el.playGoBtn.disabled = playBusy || playWon;
    el.playUnloadBtn.disabled = playBusy || playWon || playState.inElevator.length === 0;
    el.playUndoBtn.disabled = playBusy || playHistory.length === 0;

    // 儀表與步數
    el.playTripCount.textContent = String(playLogs.length);
    el.playStepsText.textContent = `${playLogs.length} 趟`;
    updateTelemetryUI(el.playWeightText, el.playWeightFill, el.playAnText, el.playAnDots, weight, playState.anRides);
  }

  function handlePlayToggleItem(id, action) {
    if (action === "board") {
      if (playState.loc[id] !== playState.elevatorFloor) return;
      if (playState.inElevator.includes(id)) return;
      playState.inElevator.push(id);
      SoundFX.playBoard();
    } else if (action === "unboard") {
      const idx = playState.inElevator.indexOf(id);
      if (idx >= 0) {
        playState.inElevator.splice(idx, 1);
        SoundFX.playUnboard();
      }
    }
    const weight = getPlayCabinWeight();
    if (weight > MAX_WEIGHT) {
      SoundFX.playError();
      triggerPlayAlarmFlash();
      setPlayLed("alarm", `超重警告 ${weight}kg!`);
      setPlayMessage("error", `⚠️ 目前電梯內已達 ${weight} kg（超過上限 120 kg）！請點選電梯內卡片移出部分人員或貨物。`);
    } else if (weight === MAX_WEIGHT) {
      SoundFX.playPerfectLoad();
      setPlayLed("idle", "✨ 120kg 滿載！");
      setPlayMessage("info", "✨ 剛好 120 kg 滿載！確認符合規則後即可按下啟動按鈕。");
    } else {
      setPlayLed("idle", `${playState.elevatorFloor}F 待命中`);
    }
    renderPlayStage(null);
  }

  function handlePlayUnloadAll() {
    if (playBusy || playWon || playState.inElevator.length === 0) return;
    playState.inElevator = [];
    SoundFX.playUnboard();
    setPlayLed("idle", `${playState.elevatorFloor}F 待命中`);
    renderPlayStage(null);
  }

  function handlePlayUndo() {
    if (playBusy || playHistory.length === 0) return;
    const prev = playHistory.pop();
    playState = prev.state;
    playLogs = prev.logs;
    playWon = false;
    el.playOpenResultModalBtn.classList.add("hidden");
    SoundFX.playUnboard();

    // 重繪歷程紀錄表
    resetLogTable(el.playLogBody);
    playLogs.forEach((l) => appendLogRow(el.playLogBody, l, ""));
    setPlayLed("idle", `已退回 ${playState.elevatorFloor}F`);
    setPlayMessage("info", `↩️ 已悔棋退回上一步（目前累計 ${playLogs.length} 趟）。`);
    renderPlayStage(null);
  }

  function triggerPlayAlarmFlash() {
    el.playAlarmOverlay.classList.remove("flash");
    void el.playAlarmOverlay.offsetWidth;
    el.playAlarmOverlay.classList.add("flash");

    el.playBuildingStage.classList.remove("shake");
    void el.playBuildingStage.offsetWidth;
    el.playBuildingStage.classList.add("shake");
  }

  function triggerPlaySparkleFlash() {
    el.playSparkleOverlay.classList.remove("flash");
    void el.playSparkleOverlay.offsetWidth;
    el.playSparkleOverlay.classList.add("flash");
  }

  function setPlayLed(mode, text) {
    el.playLedPanel.className = "play-led-panel";
    if (mode !== "idle") el.playLedPanel.classList.add(mode);
    el.playLedText.textContent = text;
  }

  function setPlayMessage(type, text) {
    el.playMessageBox.className = `sim-banner ${type}`;
    el.playMessageBox.textContent = text;
  }

  async function handlePlayLaunch() {
    if (playBusy || playWon || !currentStudent) return;

    const tripNo = playLogs.length + 1;
    const orderedRiders = PEOPLE.filter((p) => playState.inElevator.includes(p.id));
    const orderedCargo = CARGO_ITEMS.filter((c) => playState.inElevator.includes(c.id));
    const orderedCargoIds = orderedCargo.map((c) => c.id);

    // 1. 出發前規則檢查
    const check = validateTripDeparture(tripNo, orderedRiders, orderedCargo, playState.anRides);
    if (!check.ok) {
      SoundFX.playError();
      triggerPlayAlarmFlash();
      setPlayLed("alarm", "違規無法啟動！");
      setPlayMessage("error", `🚨 ${check.msg}`);
      return;
    }

    // 保存快照以供悔棋或爭執自動退回
    const snapshotState = {
      loc: { ...playState.loc },
      elevatorFloor: playState.elevatorFloor,
      inElevator: [...playState.inElevator],
      anRides: playState.anRides
    };
    const snapshotLogs = [...playLogs];

    playBusy = true;
    const fromFl = playState.elevatorFloor;
    const toFl = fromFl === 1 ? 3 : 1;
    const dirText = fromFl === 1 ? "1F → 3F" : "3F → 1F";

    // 2. 聲光關門動畫
    setPlayLed("moving", `關門移動 ${dirText}`);
    setPlayMessage("running", `🚪 電梯關門！正在執行第 ${tripNo} 趟（${dirText}，總重 ${check.weight} kg）...`);
    SoundFX.playDoorClose();
    el.playCabinDoors.classList.add("closed");
    renderPlayStage(null);
    await sleep(320);

    // 3. 井道光束＋移動音效＋升降動畫
    playState.anRides = check.nextAnRides;
    playState.elevatorFloor = toFl;
    el.playLightBeam.classList.add(toFl === 3 ? "glow-up" : "glow-down");
    SoundFX.playMove(toFl === 3);
    renderPlayStage(null);
    await sleep(680);

    // 4. 抵達開門＋叮咚音效＋乘客下車
    el.playLightBeam.classList.remove("glow-up", "glow-down");
    el.playCabinDoors.classList.remove("closed");
    SoundFX.playDingDong();

    playState.inElevator.forEach((id) => {
      playState.loc[id] = toFl;
    });
    playState.inElevator = [];
    renderPlayStage(null);
    await sleep(260);

    // 5. 檢查上下車後的爭執規則（阿權與小明不可單獨同層）
    const conflictFloor = checkFloorConflict(playState.loc);
    if (conflictFloor !== null) {
      SoundFX.playError();
      triggerPlayAlarmFlash();
      setPlayLed("alarm", `${conflictFloor}F 爭執警報！`);
      setPlayMessage(
        "error",
        `🚨 第 ${tripNo} 趟抵達後違規：${conflictFloor} 樓單獨只剩下「阿權與小明」兩人！1 秒後自動退回發車前狀態，請重新調整策略！`
      );
      renderPlayStage(conflictFloor);
      await sleep(1250);

      // 自動退回發車前狀態
      playState = snapshotState;
      playBusy = false;
      setPlayLed("idle", `已退回 ${playState.elevatorFloor}F`);
      renderPlayStage(null);
      return;
    }

    // 6. 本趟合法完成！紀錄歷程
    playHistory.push({ state: snapshotState, logs: snapshotLogs });

    const logEntry = {
      tripNo,
      dir: dirText,
      ridersText: orderedRiders.map((p) => p.name).join("、"),
      cargoText: formatCargoLabel(orderedCargoIds),
      weight: check.weight,
      anRides: playState.anRides,
      f1Html: formatFloorSummaryHtml(playState.loc, 1),
      f3Html: formatFloorSummaryHtml(playState.loc, 3),
      f1Plain: formatFloorSummaryPlain(playState.loc, 1),
      f3Plain: formatFloorSummaryPlain(playState.loc, 3)
    };
    playLogs.push(logEntry);

    const allAt3F = Object.values(playState.loc).every((fl) => fl === 3);
    appendLogRow(el.playLogBody, logEntry, allAt3F ? "row-goal" : "");

    if (check.weight === MAX_WEIGHT || allAt3F) {
      triggerPlaySparkleFlash();
      if (!allAt3F) SoundFX.playPerfectLoad();
    }

    playBusy = false;

    if (allAt3F) {
      playWon = true;
      const recordedRuns = incrementStudentAttempts(currentStudent.key);
      const isOptimal = tripNo === OPTIMAL_TRIPS;
      setPlayLed("idle", `🏆 ${tripNo} 趟通關！`);
      setPlayMessage(
        "success",
        isOptimal
          ? `🏆 太強了！無紙本輔助僅用最少 ${tripNo} 趟破關成功，獲得滿分！`
          : `🎉 恭喜成功將全員與書箱送到 3F 圖書館（共 ${tripNo} 趟，獲得基本分）！`
      );
      renderPlayStage(null);

      lastVictoryData = {
        mode: "game",
        student: { ...currentStudent },
        trips: tripNo,
        attempts: Math.max(playRunCount, recordedRuns),
        anRides: playState.anRides,
        logs: [...playLogs],
        timestamp: Date.now(),
        timeStr: formatDateTime(new Date())
      };
      el.playOpenResultModalBtn.classList.remove("hidden");
      handleVictory(lastVictoryData);
      return;
    }

    setPlayLed("idle", `已抵達 ${toFl}F`);
    setPlayMessage(
      "info",
      `✅ 第 ${tripNo} 趟安全抵達 ${toFl}F（載重 ${check.weight} kg）！請從 ${toFl}F 選擇下一趟搭乘的人員與貨物。`
    );
    renderPlayStage(null);
  }

  // =========================================================
  // 10. 通關慶祝、先答先贏路線查重、聲光彩帶與登錄英雄榜
  // =========================================================
  function isUniqueSolutionOnly() {
    return CFG.UNIQUE_SOLUTION_ONLY !== false;
  }

  function normalizePlanSummary(summary) {
    return String(summary || "").replace(/\s+/g, " ").trim();
  }

  function computeRouteCode(summary) {
    const norm = normalizePlanSummary(summary);
    if (!norm) return "—";
    let h = 2166136261 >>> 0;
    for (let i = 0; i < norm.length; i++) {
      h ^= norm.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return "R-" + ((h >>> 0) % 65536).toString(16).toUpperCase().padStart(4, "0");
  }

  function isSameStudent(a, b) {
    if (!a || !b) return false;
    const clsA = String(a.className || "").trim();
    const clsB = String(b.className || "").trim();
    const seatA = String(a.seat || "").trim().padStart(2, "0");
    const seatB = String(b.seat || "").trim().padStart(2, "0");
    const nameA = String(a.name || "").trim();
    const nameB = String(b.name || "").trim();
    return clsA === clsB && seatA === seatB && nameA === nameB;
  }

  async function handleVictory(data) {
    const isOptimal = data.trips === OPTIMAL_TRIPS;
    const modeLabel = data.mode === "game" ? "🎮 遊戲版" : "📋 驗證版";
    const planSummary = data.logs.map((l) => `${l.tripNo}:${l.ridersText}(${l.cargoText})`).join(" | ");
    const routeCode = computeRouteCode(planSummary);

    data.planSummary = planSummary;
    data.routeCode = routeCode;
    data.duplicateOwner = null;

    el.victoryDuplicateAlert.classList.add("hidden");
    el.victoryDuplicateDesc.textContent = "";

    el.victoryMedal.textContent = isOptimal ? "🏆" : "🎉";
    el.victoryTitle.textContent = isOptimal
      ? "滿分通關！找到最佳最少趟數解法！"
      : "合法通關！全員與書箱安全抵達 3F！";
    el.victorySubtitle.textContent = isOptimal
      ? `太厲害了！你在【${modeLabel}】只用 ${data.trips} 趟就完美破解無障礙電梯謎題！（路線碼 ${routeCode}）`
      : `你在【${modeLabel}】以 ${data.trips} 趟合法完成搬運！（路線碼 ${routeCode}）`;

    el.vStudentName.textContent = `${modeLabel}｜${data.student.className} 班 ${data.student.seat} 號 ${data.student.name}`;
    el.vTotalTrips.textContent = `${data.trips} 趟`;
    el.vGradeText.textContent = isOptimal ? "🌟 滿分（最佳策略）" : "✅ 基本分（合法通關）";
    el.vAttemptsText.textContent = data.mode === "game" ? `第 ${data.attempts} 局通關` : `第 ${data.attempts} 次驗證通關`;
    el.vAnCount.textContent = String(data.anRides);
    el.vSyncStatus.textContent = "⏳ 正在比對先答先贏路線並登錄英雄榜...";

    el.victoryModal.classList.remove("hidden");

    const record = {
      mode: data.mode,
      className: data.student.className,
      seat: data.student.seat,
      name: data.student.name,
      trips: data.trips,
      attempts: data.attempts,
      anRides: data.anRides,
      grade: isOptimal ? "滿分" : "基本分",
      timestamp: data.timestamp,
      timeStr: data.timeStr,
      planSummary,
      routeCode
    };

    const syncResult = await saveScoreToLeaderboard(record);

    if (syncResult.duplicate) {
      SoundFX.playError();
      const owner = syncResult.owner || {};
      const ownerText = `${owner.className || ""} 班 ${String(owner.seat || "").padStart(2, "0")} 號 ${owner.name || "其他同學"}`;
      const ownerTime = owner.timeStr ? `於 ${owner.timeStr} ` : "";

      data.duplicateOwner = owner;
      el.victoryMedal.textContent = "⚠️";
      el.victoryTitle.textContent = "解法合法，但此路線已被搶先登錄！";
      el.victorySubtitle.textContent = `你的搬運步驟完全符合規則，但依「先答先贏」機制，本次無法進入通關英雄榜。`;
      el.vSyncStatus.textContent = `🚫 路線 ${routeCode} 重複，未登錄英雄榜`;
      el.victoryDuplicateDesc.textContent =
        `這條搬運路線（代碼 ${routeCode}）已由【${ownerText}】${ownerTime}搶先完成並登錄英雄榜！本題 9 趟共有 86 種不同合法路線，請挑戰找出另一條獨一無二的路線吧！`;
      el.victoryDuplicateAlert.classList.remove("hidden");
    } else if (syncResult.alreadyOwned) {
      SoundFX.playVictory();
      launchConfetti();
      el.vSyncStatus.textContent = `✅ 您本人先前已用路線 ${routeCode} 登錄英雄榜（保留最佳紀錄）`;
    } else if (syncResult.cloud) {
      SoundFX.playVictory();
      launchConfetti();
      el.vSyncStatus.textContent = `☁️ 獨家路線（${routeCode}）已搶先登錄全班英雄榜！`;
    } else if (syncResult.cloudError) {
      SoundFX.playVictory();
      launchConfetti();
      el.vSyncStatus.textContent = "⚠️ 雲端暫時無法連線，已先存於本機英雄榜";
    } else {
      SoundFX.playVictory();
      launchConfetti();
      el.vSyncStatus.textContent = `✅ 獨家路線（${routeCode}）已搶先登錄本機英雄榜！`;
    }

    if (data.mode === "verify") updateVerifyBarStats();
  }

  function launchConfetti() {
    const canvas = el.confettiCanvas;
    const ctx = canvas.getContext("2d");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ["#e66c2c", "#1f4868", "#2b7a78", "#f1c40f", "#2ecc71", "#e74c3c", "#9b59b6"];
    const particles = Array.from({ length: 130 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 160,
      w: 7 + Math.random() * 6,
      h: 10 + Math.random() * 8,
      vx: (Math.random() - 0.5) * 5,
      vy: 3 + Math.random() * 4.8,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.22,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    let frame = 0;
    function tick() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      particles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        p.vy += 0.06;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      frame++;
      if (frame < 145) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    tick();
  }

  // =========================================================
  // 11. 通關英雄榜（支援雙模式分類 ＋ Google 試算表同步）
  // =========================================================
  function makeRecordKey(rec) {
    const mode = rec.mode === "game" ? "game" : "verify";
    const cls = String(rec.className || "").trim();
    const seat = String(rec.seat || "").trim().padStart(2, "0");
    const name = String(rec.name || "").trim();
    return `${mode}|${cls}|${seat}|${name}`;
  }

  function isBetterRecord(candidate, existing) {
    if (Number(candidate.trips) !== Number(existing.trips)) return Number(candidate.trips) < Number(existing.trips);
    if (Number(candidate.attempts) !== Number(existing.attempts)) return Number(candidate.attempts) < Number(existing.attempts);
    return Number(candidate.timestamp) < Number(existing.timestamp);
  }

  function normalizeRecord(raw) {
    const planSummary = normalizePlanSummary(raw.planSummary || "");
    return {
      mode: raw.mode === "game" || raw.mode === "遊戲版" ? "game" : "verify",
      className: String(raw.className || "").trim(),
      seat: String(raw.seat || "").trim().padStart(2, "0"),
      name: String(raw.name || "").trim(),
      trips: Number(raw.trips),
      attempts: Number(raw.attempts || 1),
      anRides: Number(raw.anRides || 1),
      grade: raw.grade || (Number(raw.trips) === OPTIMAL_TRIPS ? "滿分" : "基本分"),
      timestamp: Number(raw.timestamp || Date.now()),
      timeStr: raw.timeStr || formatDateTime(new Date(Number(raw.timestamp || Date.now()))),
      planSummary,
      routeCode: raw.routeCode || computeRouteCode(planSummary)
    };
  }

  function mergeAndRankRecords(records) {
    const normalized = records
      .filter((raw) => raw && raw.name && raw.trips)
      .map(normalizeRecord);

    // 依完成時間由早到晚排序，落實「先答先贏」路線歸屬權
    normalized.sort((a, b) => a.timestamp - b.timestamp);

    const routeOwnerMap = new Map();
    const eligible = [];

    normalized.forEach((rec) => {
      if (isUniqueSolutionOnly() && rec.planSummary) {
        const owner = routeOwnerMap.get(rec.planSummary);
        if (owner && !isSameStudent(owner, rec)) {
          // 已被其他同學搶先完成相同路線 -> 不納入英雄榜
          return;
        }
        if (!owner) {
          routeOwnerMap.set(rec.planSummary, rec);
        }
      }
      eligible.push(rec);
    });

    const bestMap = new Map();
    eligible.forEach((rec) => {
      const key = makeRecordKey(rec);
      const prev = bestMap.get(key);
      if (!prev || isBetterRecord(rec, prev)) bestMap.set(key, rec);
    });

    return Array.from(bestMap.values()).sort((a, b) => {
      if (a.trips !== b.trips) return a.trips - b.trips;
      if (a.attempts !== b.attempts) return a.attempts - b.attempts;
      return a.timestamp - b.timestamp;
    });
  }

  function findRouteOwner(records, planSummary) {
    const target = normalizePlanSummary(planSummary);
    if (!target) return null;
    const matched = records
      .filter((r) => r && normalizePlanSummary(r.planSummary) === target)
      .map(normalizeRecord)
      .sort((a, b) => a.timestamp - b.timestamp);
    return matched.length > 0 ? matched[0] : null;
  }

  function readLocalBoard() {
    try {
      const arr = JSON.parse(localStorage.getItem(STORAGE_KEYS.BOARD) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function writeLocalBoard(records) {
    localStorage.setItem(STORAGE_KEYS.BOARD, JSON.stringify(records));
  }

  async function fetchCloudRecordsRaw() {
    const url = CFG.GOOGLE_SHEET_API_URL.trim();
    const sep = url.includes("?") ? "&" : "?";
    const resp = await fetch(`${url}${sep}action=list&t=${Date.now()}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    if (!json || !Array.isArray(json.records)) throw new Error("格式錯誤");
    return json.records;
  }

  async function loadLeaderboard(showSpinner = false) {
    if (showSpinner) {
      el.refreshBoardBtn.disabled = true;
      el.refreshBoardBtn.textContent = "⏳ 讀取中...";
    }

    let combined = readLocalBoard();

    if (isCloudEnabled()) {
      try {
        combined = await fetchCloudRecordsRaw();
        writeLocalBoard(combined);
      } catch (err) {
        console.warn("讀取雲端英雄榜失敗，暫時顯示本機資料：", err);
      }
    }

    leaderboardCache = mergeAndRankRecords(combined);
    el.navBoardCount.textContent = String(leaderboardCache.length);
    rebuildClassFilterOptions();
    renderLeaderboard();
    updateVerifyBarStats();

    if (showSpinner) {
      el.refreshBoardBtn.disabled = false;
      el.refreshBoardBtn.textContent = "🔄 重新整理";
    }
  }

  async function saveScoreToLeaderboard(record) {
    // 1. 先取得目前最新名單（有雲端先拉雲端，避免時間差漏檢）
    let currentPool = readLocalBoard();
    if (isCloudEnabled()) {
      try {
        currentPool = await fetchCloudRecordsRaw();
        writeLocalBoard(currentPool);
      } catch (err) {
        console.warn("送出前讀取最新雲端英雄榜失敗，改以快取比對：", err);
      }
    }

    // 2. 前端「先答先贏」路線唯一性檢查
    if (isUniqueSolutionOnly() && record.planSummary) {
      const owner = findRouteOwner(currentPool, record.planSummary);
      if (owner) {
        leaderboardCache = mergeAndRankRecords(currentPool);
        el.navBoardCount.textContent = String(leaderboardCache.length);
        rebuildClassFilterOptions();
        renderLeaderboard();
        if (!isSameStudent(owner, record)) {
          return { duplicate: true, owner, cloud: false, cloudError: false };
        }
        return { alreadyOwned: true, owner, cloud: isCloudEnabled(), cloudError: false };
      }
    }

    // 3. 若已啟用雲端試算表，先送後端（後端 LockService 原子檢查防併發撞線）
    if (isCloudEnabled()) {
      try {
        const resp = await fetch(CFG.GOOGLE_SHEET_API_URL.trim(), {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(record)
        });
        if (resp.ok) {
          let json = null;
          try {
            json = await resp.json();
          } catch (_) {
            json = null;
          }
          if (json && json.status === "duplicate") {
            await loadLeaderboard();
            return { duplicate: true, owner: json.owner || {}, cloud: true, cloudError: false };
          }
          if (json && json.status === "already_owned") {
            await loadLeaderboard();
            return { alreadyOwned: true, owner: json.owner || record, cloud: true, cloudError: false };
          }
          await loadLeaderboard();
          return { cloud: true, cloudError: false };
        }
        // HTTP 失敗時先存本機
        currentPool.push(record);
        const mergedFallback = mergeAndRankRecords(currentPool);
        writeLocalBoard(mergedFallback);
        leaderboardCache = mergedFallback;
        el.navBoardCount.textContent = String(leaderboardCache.length);
        rebuildClassFilterOptions();
        renderLeaderboard();
        return { cloud: false, cloudError: true };
      } catch (err) {
        console.warn("寫入雲端英雄榜失敗：", err);
        currentPool.push(record);
        const mergedFallback = mergeAndRankRecords(currentPool);
        writeLocalBoard(mergedFallback);
        leaderboardCache = mergedFallback;
        el.navBoardCount.textContent = String(leaderboardCache.length);
        rebuildClassFilterOptions();
        renderLeaderboard();
        return { cloud: false, cloudError: true };
      }
    }

    // 4. 單機模式寫入本機
    currentPool.push(record);
    const mergedLocal = mergeAndRankRecords(currentPool);
    writeLocalBoard(mergedLocal);
    leaderboardCache = mergedLocal;
    el.navBoardCount.textContent = String(leaderboardCache.length);
    rebuildClassFilterOptions();
    renderLeaderboard();
    return { cloud: false, cloudError: false };
  }

  function rebuildClassFilterOptions() {
    const prevVal = el.boardClassFilter.value || "ALL";
    const classes = Array.from(new Set(leaderboardCache.map((r) => r.className))).sort();
    el.boardClassFilter.innerHTML =
      `<option value="ALL">全部班級</option>` +
      classes.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)} 班</option>`).join("");
    if (classes.includes(prevVal)) el.boardClassFilter.value = prevVal;
  }

  function renderLeaderboard() {
    const filterMode = el.boardModeFilter.value || "ALL";
    const filterClass = el.boardClassFilter.value || "ALL";
    const keyword = (el.boardSearchInput.value || "").trim().toLowerCase();

    const list = leaderboardCache.filter((r) => {
      if (filterMode !== "ALL" && r.mode !== filterMode) return false;
      if (filterClass !== "ALL" && r.className !== filterClass) return false;
      if (keyword) {
        const hay = `${r.className} ${r.seat} ${r.name}`.toLowerCase();
        if (!hay.includes(keyword)) return false;
      }
      return true;
    });

    el.boardStatsText.textContent = `共 ${list.length} 筆通關紀錄`;

    if (list.length > 0) {
      const top3 = list.slice(0, 3);
      const medals = ["🥇", "🥈", "🥉"];
      el.podiumGrid.classList.remove("hidden");
      el.podiumGrid.innerHTML = top3
        .map((r, i) => {
          const modeTag = r.mode === "game" ? "🎮 遊戲版" : "📋 驗證版";
          return `
            <div class="podium-card rank-${i + 1}">
              <div class="podium-medal">${medals[i]}</div>
              <div class="podium-name">${escapeHtml(r.name)}</div>
              <div class="podium-sub">${modeTag}｜${escapeHtml(r.className)} 班 ${escapeHtml(r.seat)} 號</div>
              <div class="podium-score">${r.trips} 趟｜第 ${r.attempts} 次過關</div>
            </div>
          `;
        })
        .join("");
    } else {
      el.podiumGrid.classList.add("hidden");
      el.podiumGrid.innerHTML = "";
    }

    if (list.length === 0) {
      el.leaderboardBody.innerHTML = `
        <tr>
          <td colspan="10" class="empty-cell">目前尚無符合條件的通關紀錄，快成為第一位通關英雄吧！</td>
        </tr>
      `;
      return;
    }

    el.leaderboardBody.innerHTML = list
      .map((r, i) => {
        const rankBadge = i === 0 ? "🥇 1" : i === 1 ? "🥈 2" : i === 2 ? "🥉 3" : String(i + 1);
        const isPerfect = r.trips === OPTIMAL_TRIPS;
        const modeHtml =
          r.mode === "game"
            ? `<span class="mode-chip chip-play">🎮 遊戲版</span>`
            : `<span class="mode-chip chip-verify">📋 驗證版</span>`;
        const gradeHtml = isPerfect
          ? `<span class="grade-pill grade-perfect">🌟 滿分 (9趟)</span>`
          : `<span class="grade-pill grade-pass">✅ 基本分</span>`;

        return `
          <tr>
            <td><strong>${rankBadge}</strong></td>
            <td>${modeHtml}</td>
            <td>${escapeHtml(r.className)}</td>
            <td>${escapeHtml(r.seat)}</td>
            <td><strong>${escapeHtml(r.name)}</strong></td>
            <td><strong>${r.trips} 趟</strong></td>
            <td><span class="route-code-pill">${escapeHtml(r.routeCode || "—")}</span></td>
            <td>${gradeHtml}</td>
            <td>第 ${r.attempts} 次</td>
            <td>${escapeHtml(r.timeStr)}</td>
          </tr>
        `;
      })
      .join("");
  }

  function exportLeaderboardCsv() {
    if (leaderboardCache.length === 0) {
      alert("目前英雄榜尚無通關資料可匯出。");
      return;
    }
    const headers = ["名次", "模式", "班級", "座號", "姓名", "總趟數", "獨家路線碼", "評級", "嘗試次數", "通關時間"];
    const rows = leaderboardCache.map((r, i) => [
      i + 1,
      r.mode === "game" ? "遊戲版" : "驗證版",
      r.className,
      r.seat,
      r.name,
      r.trips,
      r.routeCode || "—",
      r.trips === OPTIMAL_TRIPS ? "滿分" : "基本分",
      r.attempts,
      r.timeStr
    ]);
    const csv = "\uFEFF" + [headers, ...rows].map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `圖書館搬書大作戰_通關英雄榜_${formatDateCompact(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // =========================================================
  // 12. 過關成績單 PNG 產生器（驗證版 & 遊戲版通用）
  // =========================================================
  function downloadCertificatePng() {
    if (!lastVictoryData) return;

    const d = lastVictoryData;
    const isOptimal = d.trips === OPTIMAL_TRIPS;
    const modeTitle = d.mode === "game" ? "遊戲版（無紙本互動挑戰）" : "驗證版（紙本驗證模式）";
    const rowH = 44;
    const totalRows = d.logs.length + 1;
    const width = 1240;
    const headerH = 260;
    const tableHeadH = 48;
    const footerH = 120;
    const height = headerH + tableHeadH + totalRows * rowH + footerH;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#faf4e8";
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = d.mode === "game" ? "#1d6452" : "#1f4868";
    ctx.lineWidth = 6;
    roundRect(ctx, 22, 22, width - 44, height - 44, 20);
    ctx.stroke();

    ctx.fillStyle = d.mode === "game" ? "#1d6452" : "#1f4868";
    roundRect(ctx, 42, 42, width - 84, 96, 14);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = "900 32px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(`${CFG.SCHOOL_NAME || "飛沙國中 數學邏輯探究"} — ${CFG.GAME_TITLE || "圖書館搬書大作戰"}`, 68, 92);

    ctx.fillStyle = "#d9ecf7";
    ctx.font = "700 18px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
    ctx.fillText(`無障礙電梯搬運謎題｜${modeTitle} 過關成績單`, 68, 124);

    ctx.save();
    ctx.translate(width - 170, 90);
    ctx.rotate(-0.08);
    const isDup = Boolean(d.duplicateOwner);
    ctx.fillStyle = isDup ? "#fdecec" : isOptimal ? "#fff4cc" : "#e3f8ec";
    ctx.strokeStyle = isDup ? "#c93b3b" : isOptimal ? "#d98218" : "#2a8a55";
    ctx.lineWidth = 4;
    roundRect(ctx, -118, -32, 236, 64, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isDup ? "#9e1f1f" : isOptimal ? "#b35800" : "#1c6b40";
    ctx.font = "900 22px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      isDup ? "⚠ 路線重複(未上榜)" : isOptimal ? "★ 滿分通關 9 趟 ★" : `✓ 合法通關 ${d.trips} 趟`,
      0,
      9
    );
    ctx.restore();

    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#d8ccb8";
    ctx.lineWidth = 2;
    roundRect(ctx, 42, 156, width - 84, 82, 12);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = "#1f4868";
    ctx.font = "900 22px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
    ctx.fillText(`班級：${d.student.className} 班`, 68, 192);
    ctx.fillText(`座號：${d.student.seat} 號`, 290, 192);
    ctx.fillText(`姓名：${d.student.name}`, 490, 192);
    ctx.fillStyle = "#e66c2c";
    ctx.fillText(`總趟數：${d.trips} 趟（${isOptimal ? "滿分" : "基本分"}）`, 790, 192);

    ctx.fillStyle = "#5a6b7a";
    ctx.font = "700 17px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
    ctx.fillText(`模式：${modeTitle}　｜　第 ${d.attempts} 次成功　｜　安安累計：${d.anRides} 次　｜　時間：${d.timeStr}`, 68, 224);

    const tableX = 42;
    const tableY = headerH;
    const cols = [
      { title: "趟次", w: 84 },
      { title: "方向", w: 100 },
      { title: "電梯內人員", w: 132 },
      { title: "隨行貨物", w: 120 },
      { title: "總重", w: 84 },
      { title: "安安", w: 66 },
      { title: "1 樓狀態", w: 285 },
      { title: "3 樓狀態", w: 285 }
    ];

    let cx = tableX;
    ctx.fillStyle = "#d7e8f1";
    ctx.fillRect(tableX, tableY, width - 84, tableHeadH);
    ctx.strokeStyle = "#9cb4c4";
    ctx.lineWidth = 1.5;

    cols.forEach((col) => {
      ctx.strokeRect(cx, tableY, col.w, tableHeadH);
      ctx.fillStyle = "#1f4868";
      ctx.font = "900 17px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(col.title, cx + col.w / 2, tableY + 30);
      cx += col.w;
    });

    const tableRows = [
      ["初始", "—", "—", "—", "—", "0次", "霞、碧、安、明、權 (推車、A箱、B箱)", "（空）"],
      ...d.logs.map((l) => [`第 ${l.tripNo} 趟`, l.dir, l.ridersText, l.cargoText, `${l.weight} kg`, `${l.anRides}次`, l.f1Plain, l.f3Plain])
    ];

    tableRows.forEach((rowVals, rIdx) => {
      const ry = tableY + tableHeadH + rIdx * rowH;
      const isLast = rIdx === tableRows.length - 1;
      ctx.fillStyle = isLast ? "#e8f8ef" : rIdx % 2 === 0 ? "#ffffff" : "#fbf8f1";
      ctx.fillRect(tableX, ry, width - 84, rowH);

      let rx = tableX;
      rowVals.forEach((val, cIdx) => {
        const w = cols[cIdx].w;
        ctx.strokeStyle = "#cbbda6";
        ctx.strokeRect(rx, ry, w, rowH);
        ctx.fillStyle = isLast ? "#185d37" : "#24313c";
        ctx.font = (cIdx === 0 || isLast ? "700 " : "500 ") + "14px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
        ctx.textAlign = "center";
        drawFittedText(ctx, String(val), rx + w / 2, ry + 27, w - 10);
        rx += w;
      });
    });

    const footY = tableY + tableHeadH + totalRows * rowH + 22;
    ctx.fillStyle = "#eaf8f0";
    ctx.strokeStyle = "#8ed3aa";
    ctx.lineWidth = 2;
    roundRect(ctx, 42, footY, width - 84, 62, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#195f37";
    ctx.font = "700 16px 'Noto Sans TC', 'Microsoft JhengHei', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      "✔ 載重全程 ≤ 120 kg　✔ 安安搭乘 ≤ 2 次　✔ 小碧未單獨搭乘　✔ 阿權小明未單獨同層　✔ 推車運載合規　✔ 全員與書箱抵達 3F",
      width / 2,
      footY + 37
    );

    const modeTag = d.mode === "game" ? "遊戲版" : "驗證版";
    const link = document.createElement("a");
    link.download = `圖書館搬書成績單_${modeTag}_${d.student.className}_${d.student.seat}_${d.student.name}_${d.trips}趟.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawFittedText(ctx, text, x, y, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) {
      ctx.fillText(text, x, y);
      return;
    }
    ctx.save();
    ctx.font = ctx.font.replace(/\d+px/, "12px");
    ctx.fillText(text, x, y, maxWidth);
    ctx.restore();
  }

  // =========================================================
  // 13. 工具函式
  // =========================================================
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatDateTime(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function formatDateCompact(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  }

  document.addEventListener("DOMContentLoaded", init);
})();
