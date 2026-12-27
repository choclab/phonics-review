(() => {
  "use strict";

  /*
    Mr Patton's Daily Review
    ------------------------------------------------------------
    Change paths here if you place the data or UI assets elsewhere.
    The JSON loader supports UTF-8 and UTF-16LE (including FileMaker
    exports with a UTF-16 BOM).
  */
  const CONFIG = {
    data: {
      graphemes: "data/graphemes.json",
      words: "data/words.json",
      sentences: "data/sentences.json"
    },
    uiAssets: {
      background: ["assets/background.png", "background.png"],
      settings: ["assets/settings.png", "settings.png"],
      speaker: ["assets/speaker.png", "speaker.png"],
      next: ["assets/next.png", "next.png"],
      back: ["assets/back.png", "back.png"]
    },
    characterCandidates: buildCharacterCandidates(),
    storageKey: "mrPattonDailyReview.settings.v1",
    characterLastKey: "mrPattonDailyReview.character.last.v2"
  };

  const $ = id => document.getElementById(id);
  const failed = new Map();
  const memory = new Map();
  const storage = {
    getItem(key) {
      if (memory.has(key)) return memory.get(key);
      try { return window.localStorage.getItem(key); } catch { return null; }
    },
    setItem(key, value) {
      memory.set(key, value);
      try { window.localStorage.setItem(key, value); }
      catch { showToast("Storage unavailable. Changes last until you reload."); }
    }
  };

  const state = {
    data: {
      graphemes: [],
      words: [],
      sentences: []
    },
    currentPanel: "graphemes",
    settings: null,
    decks: {
      graphemes: null,
      words: null,
      sentences: null
    },
    current: {
      graphemes: null,
      words: null,
      sentences: null
    },
    wordReveal: [],
    labelReveal: [],
    wordImageHidden: false,
    visibleWords: 0,
    activeAudio: null,
    toastTimer: null,
    resizeTimer: null
  };

  const el = {
    app: document.getElementById("app"),
    panel: document.getElementById("reviewPanel"),
    content: document.getElementById("panelContent"),
    tabs: [...document.querySelectorAll(".tab")],
    settingsButton: document.getElementById("settingsButton"),
    backButton: document.getElementById("backButton"),
    nextButton: document.getElementById("nextButton"),
    itemStatus: document.getElementById("itemStatus"),
    settingsModal: document.getElementById("settingsModal"),
    settingsTitle: document.getElementById("settingsTitle"),
    settingsBody: document.getElementById("settingsBody"),
    closeSettingsButton: document.getElementById("closeSettingsButton"),
    saveSettingsButton: document.getElementById("saveSettingsButton"),
    resetSettingsButton: document.getElementById("resetSettingsButton"),
    characterImage: document.getElementById("characterImage"),
    characterFallback: document.getElementById("characterFallback"),
    toast: document.getElementById("toast"),
    speakerTemplate: document.getElementById("speakerButtonTemplate")
  };

  class ReviewDeck {
    constructor(makeSequence) {
      this.makeSequence = makeSequence;
      this.sequence = [];
      this.position = -1;
      this.history = [];
      this.historyPosition = -1;
    }

    reset() {
      this.sequence = this.makeSequence() || [];
      this.position = -1;
      this.history = [];
      this.historyPosition = -1;
    }

    next() {
      if (this.historyPosition < this.history.length - 1) {
        this.historyPosition += 1;
        return this.history[this.historyPosition];
      }

      if (!this.sequence.length || this.position >= this.sequence.length - 1) {
        const previous = this.history[this.history.length - 1];
        this.sequence = this.makeSequence() || [];
        this.position = -1;

        // Avoid an immediate repeat across deck boundaries when possible.
        if (previous && this.sequence.length > 1 && sameItem(previous, this.sequence[0])) {
          [this.sequence[0], this.sequence[1]] = [this.sequence[1], this.sequence[0]];
        }
      }

      if (!this.sequence.length) return null;

      this.position += 1;
      const item = this.sequence[this.position];
      this.history.push(item);
      this.historyPosition = this.history.length - 1;
      return item;
    }

    back() {
      if (this.historyPosition <= 0) return this.history[0] || null;
      this.historyPosition -= 1;
      return this.history[this.historyPosition];
    }

    get canBack() {
      return this.historyPosition > 0;
    }

    get status() {
      if (!this.sequence.length) return "";
      return `${(this.historyPosition % this.sequence.length) + 1} of ${this.sequence.length}`;
    }
  }

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    wireEvents();
    setupUiAssets();
    setupCharacter();
    renderLoading();

    try {
      await Promise.all(Object.entries(CONFIG.data).map(async ([panel, url]) => {
        try {
          const raw = await fetchJson(url);
          const rows = panel === "words" ? normalizeWords(raw) : raw;
          if (!Array.isArray(rows) || !rows.length || rows.some(row =>
            !row || typeof row !== "object" || !Number.isFinite(Number(row.level ?? row.Level)) ||
            (panel === "words" && (!row.Word || !Array.isArray(row.Graphemes) ||
              !row.Graphemes.length || row.Graphemes.some(g => !g?.Grapheme))) ||
            (panel === "sentences" && typeof row.Sentence !== "string") ||
            (panel === "graphemes" && !row.grapheme))) {
            throw new Error("Check the records in " + url);
          }
          state.data[panel] = rows;
        } catch (error) {
          failed.set(panel, error);
        }
      }));

      state.settings = loadSettings();
      ensureSettingsAreValid();
      rebuildAllDecks();
      switchPanel(state.currentPanel);
    } catch (error) {
      console.error(error);
      renderLoadError(error);
    }
  }

  function wireEvents() {
    wireTools();
    el.tabs.forEach(tab => {
      tab.addEventListener("click", () => switchPanel(tab.dataset.panelTarget));
    });

    el.settingsButton.addEventListener("click", openSettings);
    el.closeSettingsButton.addEventListener("click", closeSettings);
    el.saveSettingsButton.addEventListener("click", saveSettingsFromModal);
    el.resetSettingsButton.addEventListener("click", resetCurrentPanelSettings);

    el.settingsModal.addEventListener("click", event => {
      if (event.target === el.settingsModal) closeSettings();
    });

    el.nextButton.addEventListener("click", () => showNext(state.currentPanel));
    el.backButton.addEventListener("click", () => showBack(state.currentPanel));

    document.addEventListener("keydown", event => {
      if (!el.settingsModal.hidden) {
        if (event.key === "Escape") closeSettings();
        if (event.key === "Tab") {
          const first = el.closeSettingsButton;
          const last = el.saveSettingsButton;
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
        return;
      }

      if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.key.toLowerCase() === "r" && !event.repeat) $("step").click();
      if (event.key.toLowerCase() === "a" && !event.repeat) $("all").click();
      if (event.key === "ArrowRight") {
        event.preventDefault();
        showNext(state.currentPanel);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        el.backButton.click();
      }
    });

    window.addEventListener("resize", () => {
      clearTimeout(state.resizeTimer);
      state.resizeTimer = setTimeout(() => {
        if (state.currentPanel === "sentences") fitSentence();
        if (state.currentPanel === "words") {
          sizeWordBoxes();
          drawSplitDigraphs();
        }
      }, 80);
    });
  }

  async function fetchJson(url) {
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) {
      throw new Error(`Could not load ${url} (${response.status})`);
    }

    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    let encoding = "utf-8";
    let offset = 0;

    // UTF-16 LE BOM: FF FE
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      encoding = "utf-16le";
      offset = 2;
    // UTF-16 BE BOM: FE FF (decode by byte swapping below)
    } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      const swapped = new Uint8Array(bytes.length - 2);
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        swapped[i - 2] = bytes[i + 1];
        swapped[i - 1] = bytes[i];
      }
      const text = new TextDecoder("utf-16le").decode(swapped);
      return JSON.parse(text.replace(/^\uFEFF/, ""));
    // UTF-8 BOM: EF BB BF
    } else if (
      bytes.length >= 3 &&
      bytes[0] === 0xef &&
      bytes[1] === 0xbb &&
      bytes[2] === 0xbf
    ) {
      offset = 3;
    }

    const text = new TextDecoder(encoding).decode(bytes.subarray(offset));
    return JSON.parse(text.replace(/^\uFEFF/, ""));
  }

  function normalizeWords(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && Array.isArray(raw.Words)) return raw.Words;
    return [];
  }

  function buildCharacterCandidates() {
    const out = [];
    const letters = "ABCDEFGHIJK".split("");
    for (const letter of letters) {
      out.push([
        `assets/character${letter}.png`,
        `assets/Character${letter}.png`,
        `character${letter}.png`,
        `Character${letter}.png`
      ]);
    }
    return out;
  }

  function setupUiAssets() {
    tryBackgroundAsset(CONFIG.uiAssets.background);
    setButtonAsset(el.settingsButton, CONFIG.uiAssets.settings);
    setButtonAsset(el.nextButton, CONFIG.uiAssets.next);
    setButtonAsset(el.backButton, CONFIG.uiAssets.back);
  }

  function tryBackgroundAsset(candidates) {
    tryImageCandidates(candidates, src => {
      document.documentElement.style.setProperty("--background-image", `url("${src}")`);
    });
  }

  function setupCharacter() {
    // Pick a fresh character for each page load (a new review session), while
    // avoiding the character used on the previous load when possible.
    const total = CONFIG.characterCandidates.length;
    const previous = Number(storage.getItem(CONFIG.characterLastKey) ?? -1);

    let index = Math.floor(Math.random() * total);
    if (total > 1 && Number.isInteger(previous) && previous >= 0 && previous < total) {
      if (index === previous) index = (index + 1 + Math.floor(Math.random() * (total - 1))) % total;
    }

    const tryCharacterAt = attempts => {
      if (attempts >= total) {
        el.characterImage.hidden = true;
        el.characterFallback.hidden = false;
        return;
      }

      const candidateIndex = (index + attempts) % total;
      const candidates = CONFIG.characterCandidates[candidateIndex];
      tryImageCandidates(
        candidates,
        src => {
          el.characterImage.src = src;
          el.characterImage.hidden = false;
          el.characterFallback.hidden = true;
          storage.setItem(CONFIG.characterLastKey, String(candidateIndex));
        },
        () => tryCharacterAt(attempts + 1)
      );
    };

    tryCharacterAt(0);
  }

  function setButtonAsset(button, candidates) {
    const img = button.querySelector("img");
    const fallback = button.querySelector(".fallback-icon");
    if (!img || !fallback) return;

    tryImageCandidates(
      candidates,
      src => {
        img.src = src;
        img.hidden = false;
        fallback.hidden = true;
      },
      () => {
        img.hidden = true;
        fallback.hidden = false;
      }
    );
  }

  function applySpeakerAsset(button) {
    setButtonAsset(button, CONFIG.uiAssets.speaker);
  }

  function tryImageCandidates(candidates, onSuccess, onFailure = () => {}) {
    let i = 0;
    const test = new Image();

    const next = () => {
      if (i >= candidates.length) {
        onFailure();
        return;
      }
      const candidate = candidates[i++];
      test.onload = () => onSuccess(candidate);
      test.onerror = next;
      test.src = candidate;
    };

    next();
  }

  function defaultSettings() {
    return {
      graphemes: {
        levels: availableLevels("graphemes")
      },
      words: {
        levels: availableLevels("words"),
        minGraphemes: wordCountRange().min,
        maxGraphemes: wordCountRange().max
      },
      sentences: {
        levels: availableLevels("sentences"),
        difficulties: availableDifficulties()
      }
    };
  }

  function loadSettings() {
    const defaults = defaultSettings();

    try {
      const saved = JSON.parse(storage.getItem(CONFIG.storageKey) || "null");
      if (!saved) return defaults;

      return {
        graphemes: {
          ...defaults.graphemes,
          ...(saved.graphemes || {})
        },
        words: {
          ...defaults.words,
          ...(saved.words || {})
        },
        sentences: {
          ...defaults.sentences,
          ...(saved.sentences || {})
        }
      };
    } catch {
      return defaults;
    }
  }

  function persistSettings() {
    const saved = {...state.settings};
    if (failed.size) {
      const previous = loadSettings();
      failed.forEach((error, panel) => { saved[panel] = previous[panel]; });
    }
    storage.setItem(CONFIG.storageKey, JSON.stringify(saved));
  }

  function ensureSettingsAreValid() {
    const defaults = defaultSettings();

    state.settings.graphemes.levels = sanitizeSelection(
      state.settings.graphemes.levels,
      availableLevels("graphemes"),
      defaults.graphemes.levels
    );

    state.settings.words.levels = sanitizeSelection(
      state.settings.words.levels,
      availableLevels("words"),
      defaults.words.levels
    );

    const range = wordCountRange();
    state.settings.words.minGraphemes = clampNumber(
      state.settings.words.minGraphemes,
      range.min,
      range.max,
      range.min
    );
    state.settings.words.maxGraphemes = clampNumber(
      state.settings.words.maxGraphemes,
      range.min,
      range.max,
      range.max
    );
    if (state.settings.words.minGraphemes > state.settings.words.maxGraphemes) {
      state.settings.words.minGraphemes = state.settings.words.maxGraphemes;
    }

    state.settings.sentences.levels = sanitizeSelection(
      state.settings.sentences.levels,
      availableLevels("sentences"),
      defaults.sentences.levels
    );

    state.settings.sentences.difficulties = sanitizeSelection(
      state.settings.sentences.difficulties,
      availableDifficulties(),
      defaults.sentences.difficulties
    );
  }

  function sanitizeSelection(selection, available, fallback) {
    if (!Array.isArray(selection)) return [...fallback];
    const clean = selection.map(Number).filter(value => available.includes(value));
    return clean.length ? [...new Set(clean)].sort((a,b) => a-b) : [...fallback];
  }

  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
  }

  function availableLevels(panel) {
    const source = state.data[panel] || [];
    const key = panel === "graphemes" ? "level" : "Level";
    return [...new Set(source.map(item => Number(item[key])).filter(Number.isFinite))]
      .sort((a,b) => a-b);
  }

  function availableDifficulties() {
    return [...new Set(
      state.data.sentences
        .map(item => Number(item.Difficulty))
        .filter(Number.isFinite)
    )].sort((a,b) => a-b);
  }

  function wordCountRange() {
    const counts = state.data.words.map(item => item.Graphemes.length).filter(Number.isFinite);
    if (!counts.length) return { min: 1, max: 8 };
    return { min: Math.min(...counts), max: Math.max(...counts) };
  }

  function rebuildAllDecks() {
    Object.keys(CONFIG.data).forEach(rebuildDeck);
  }

  function rebuildDeck(panel) {
    const maker = {
      graphemes: makeGraphemeSequence,
      words: makeWordSequence,
      sentences: makeSentenceSequence
    }[panel];

    state.decks[panel] = new ReviewDeck(() => {
      const items = maker();
      const limit = state.settings[panel].limit;
      return limit ? items.slice(0, limit) : items;
    });
    state.decks[panel].reset();
    state.current[panel] = null;
  }

  function makeGraphemeSequence() {
    const selected = new Set(state.settings.graphemes.levels.map(Number));
    const filtered = state.data.graphemes.filter(item => selected.has(Number(item.level)) && matches([item.grapheme], state.settings.graphemes));

    // Group by sound URL, then shuffle the sound groups. Every spelling
    // representation of the selected sound is therefore shown consecutively.
    const groups = new Map();
    for (const item of filtered) {
      const soundKey = String(item.sound_url || "__no_sound__");
      if (!groups.has(soundKey)) groups.set(soundKey, []);
      groups.get(soundKey).push(item);
    }

    const shuffledGroups = shuffle([...groups.values()]);
    return shuffledGroups.flatMap(group => shuffle(group));
  }

  function makeWordSequence() {
    const selected = new Set(state.settings.words.levels.map(Number));
    const min = Number(state.settings.words.minGraphemes);
    const max = Number(state.settings.words.maxGraphemes);

    return shuffle(
      state.data.words.filter(item => {
        const count = item.Graphemes.length;
        return selected.has(Number(item.Level)) && count >= min && count <= max &&
          matches(item.Graphemes.map(g => g.Grapheme), state.settings.words);
      })
    );
  }

  function makeSentenceSequence() {
    const selectedLevels = new Set(state.settings.sentences.levels.map(Number));
    const selectedDifficulties = new Set(state.settings.sentences.difficulties.map(Number));

    return shuffle(
      state.data.sentences.filter(item =>
        selectedLevels.has(Number(item.Level)) &&
        selectedDifficulties.has(Number(item.Difficulty))
      )
    );
  }

  function shuffle(items) {
    const array = [...items];
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  function sameItem(a, b) {
    if (!a || !b) return false;
    return (
      (a.WordID && b.WordID && a.WordID === b.WordID) ||
      (a.SentenceID && b.SentenceID && a.SentenceID === b.SentenceID) ||
      (
        a.grapheme &&
        b.grapheme &&
        a.grapheme === b.grapheme &&
        a.sound_url === b.sound_url &&
        a.word === b.word
      )
    );
  }

  function switchPanel(panel) {
    if (!["graphemes", "words", "sentences"].includes(panel)) return;

    stopAudio();
    state.currentPanel = panel;
    el.app.dataset.panel = panel;

    el.tabs.forEach(tab => {
      const active = tab.dataset.panelTarget === panel;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-pressed", String(active));
    });

    if (!state.settings) return;
    el.settingsButton.disabled = failed.has(panel);
    if (failed.has(panel)) {
      updateNavState();
      renderLoadError(failed.get(panel));
      return;
    }
    if (!state.current[panel]) {
      showNext(panel);
    } else {
      renderPanel(panel, state.current[panel]);
    }
  }

  function showNext(panel) {
    const deck = state.decks[panel];
    if (!deck || failed.has(panel)) return;
    if (atEnd()) deck.reset();
    const item = deck.next();
    state.current[panel] = item;
    resetPerItemState(panel, item);
    renderPanel(panel, item);
  }

  function showBack(panel) {
    const deck = state.decks[panel];
    if (!deck) return;

    const item = deck.back();
    if (!item) return;

    state.current[panel] = item;
    resetPerItemState(panel, item);
    renderPanel(panel, item);
  }

  function resetPerItemState(panel, item) {
    if (panel === "words") {
      const count = item && Array.isArray(item.Graphemes) ? item.Graphemes.length : 0;
      state.wordReveal = Array(count).fill(false);
      state.labelReveal = Array(count).fill(false);
    }

    if (panel === "sentences") {
      state.visibleWords = Infinity;
    }
  }

  function renderPanel(panel, item) {
    stopAudio();
    el.content.innerHTML = "";
    el.content.scrollTop = 0;
    el.content.classList.remove("entering");
    void el.content.offsetWidth;
    el.content.classList.add("entering");

    if (!item) {
      renderEmptyState(panel);
      updateNavState();
      return;
    }

    if (panel === "graphemes") renderGrapheme(item);
    if (panel === "words") renderWord(item);
    if (panel === "sentences") renderSentence(item);

    updateNavState();
  }

  function renderGrapheme(item) {
    const view = document.createElement("div");
    view.className = "grapheme-view";

    const symbol = document.createElement("div");
    symbol.className = "grapheme-symbol";

    const grapheme = String(item.grapheme || "");
    const splitMatch = grapheme.match(/^(.+)_e$/i);

    if (splitMatch) {
      symbol.classList.add("split");
      symbol.setAttribute("role", "img");
      symbol.setAttribute("aria-label", splitMatch[1] + " split e");
      const first = document.createElement("span");
      first.textContent = splitMatch[1];
      const gap = document.createElement("span");
      gap.className = "split-gap";
      const last = document.createElement("span");
      last.textContent = "e";
      symbol.append(first, gap, last);
    } else {
      symbol.textContent = grapheme;
    }

    const word = document.createElement("div");
    word.className = "grapheme-example";
    word.textContent = item.word || "";

    const speaker = createSpeakerButton(item.sound_url, "Play grapheme sound");
    speaker.classList.add("grapheme-speaker");

    const spacer = document.createElement("div");

    view.append(symbol, word, speaker, spacer);
    el.content.append(view);
  }

  function renderWord(item) {
    const graphemes = [...(item.Graphemes || [])].sort(
      (a, b) => Number(a.Position) - Number(b.Position)
    );

    const view = document.createElement("div");
    view.className = "word-view";

    const imageColumn = document.createElement("div");
    imageColumn.className = "word-image-column";

    const imageButton = document.createElement("button");
    imageButton.className = "word-image-button";
    imageButton.type = "button";
    imageButton.setAttribute("aria-label", "Play whole word");

    const image = document.createElement("img");
    image.className = "word-image";
    image.alt = "Picture clue";
    image.draggable = false;

    const imageFallback = document.createElement("div");
    imageFallback.className = "image-fallback";
    imageFallback.textContent = "Picture unavailable";
    imageFallback.hidden = true;

    const imageHiddenCard = document.createElement("div");
    imageHiddenCard.className = "image-hidden-card";
    imageHiddenCard.innerHTML = '<span class="image-hidden-icon" aria-hidden="true">◉</span><span>Picture hidden</span>';
    imageHiddenCard.hidden = true;

    let imageFailed = !item.ImageURL;

    const imageToggle = document.createElement("button");
    imageToggle.type = "button";
    imageToggle.className = "word-image-toggle";

    const updateImageVisibility = () => {
      const concealed = state.wordImageHidden;
      imageHiddenCard.hidden = !concealed;
      image.hidden = concealed || imageFailed;
      imageFallback.hidden = concealed || !imageFailed;
      imageToggle.textContent = concealed ? "Show image" : "Hide image";
      imageToggle.setAttribute("aria-pressed", String(concealed));
      imageButton.setAttribute("aria-label", (concealed ? "Picture hidden. " :
        imageFailed ? "Picture unavailable. " : "") + "Play whole word");
      imageButton.classList.toggle("image-concealed", concealed);
    };

    if (item.ImageURL) {
      image.src = item.ImageURL;
      image.addEventListener("load", () => {
        imageFailed = false;
        updateImageVisibility();
      });
      image.addEventListener("error", () => {
        imageFailed = true;
        updateImageVisibility();
      });
    }

    imageToggle.addEventListener("click", () => {
      state.wordImageHidden = !state.wordImageHidden;
      updateImageVisibility();
    });

    imageButton.addEventListener("click", () => playAudio(item.WordAudioURL));
    imageButton.append(image, imageFallback, imageHiddenCard);
    imageColumn.append(imageButton, imageToggle);
    updateImageVisibility();

    const shell = document.createElement("div");
    shell.className = "boxes-shell";
    shell.id = "boxesShell";

    graphemes.forEach((grapheme, index) => {
      shell.append(createSoundBoxStack(grapheme, index));
    });

    // A split digraph's silent e sits after the following sound box. We size
    // the row with enough spare room for every possible silent e, then only
    // open that gap when the split digraph itself is revealed.
    const splitReserveTargets = new Set();
    graphemes.forEach((grapheme, index) => {
      if (!/_e$/i.test(String(grapheme.Grapheme || ""))) return;
      splitReserveTargets.add(Math.min(index + 1, graphemes.length - 1));
    });
    shell.dataset.splitReserveCount = String(splitReserveTargets.size);

    const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    overlay.classList.add("split-overlay");
    overlay.setAttribute("aria-hidden", "true");
    shell.append(overlay);

    const track = document.createElement("div");
    track.className = "box-track";
    track.append(shell);
    view.append(imageColumn, track);
    el.content.append(view);

    requestAnimationFrame(() => {
      if (!shell.isConnected) return;
      sizeWordBoxes();
      applySplitReserveClasses();
      drawSplitDigraphs();
    });
  }

  function createSoundBoxStack(grapheme, index) {
    const stack = document.createElement("div");
    stack.className = "box-stack";
    stack.dataset.index = String(index);

    const box = document.createElement("button");
    box.type = "button";
    box.className = "sound-box";
    box.dataset.index = String(index);
    box.setAttribute("aria-label", `Reveal grapheme ${index + 1}`);

    const flipper = document.createElement("span");
    flipper.className = "box-flipper";

    const front = document.createElement("span");
    front.className = "box-face box-face-front";

    const back = document.createElement("span");
    back.className = "box-face box-face-back";
    back.textContent = displayGrapheme(grapheme.Grapheme);
    back.style.fontSize = "calc((var(--box-size) - 10px) * " +
      Math.min(.54, 1.05 / back.textContent.length) + ")";

    flipper.append(front, back);
    box.append(flipper);

    function syncBox() {
      const shown = state.wordReveal[index];
      box.classList.toggle("revealed", shown);
      box.setAttribute("aria-pressed", String(shown));
      box.setAttribute("aria-label", shown
        ? displayGrapheme(grapheme.Grapheme) + (/_e$/i.test(grapheme.Grapheme) ? " split e" : "") + ", hide grapheme " + (index + 1)
        : "Reveal grapheme " + (index + 1));
    }
    syncBox();
    box.addEventListener("click", () => {
      state.wordReveal[index] = !state.wordReveal[index];
      syncBox();
      updateTools();
      applySplitReserveClasses();
      requestAnimationFrame(drawSplitDigraphs);
    });

    const labelButton = document.createElement("button");
    labelButton.type = "button";
    labelButton.className = "label-slot";
    labelButton.setAttribute("aria-label", `Show or hide sound label ${index + 1}`);

    function syncLabel() {
      labelButton.setAttribute("aria-pressed", String(state.labelReveal[index]));
      renderLabelSlot(labelButton, grapheme.LabelURL, state.labelReveal[index]);
    }
    syncLabel();
    labelButton.addEventListener("click", () => {
      state.labelReveal[index] = !state.labelReveal[index];
      syncLabel();
    });

    const speaker = createSpeakerButton(grapheme.SoundURL, `Play sound ${index + 1}`);
    speaker.classList.add("box-speaker");

    stack.append(box, labelButton, speaker);
    return stack;
  }

  function renderLabelSlot(button, url, revealed) {
    button.innerHTML = "";

    if (revealed && url) {
      const image = document.createElement("img");
      image.className = "label-image";
      image.alt = "Sound label";
      image.src = url;
      image.draggable = false;
      image.addEventListener("error", () => {
        if (!button.isConnected || !button.contains(image)) return;
        state.labelReveal[button.parentElement.dataset.index] = false;
        button.setAttribute("aria-pressed", "false");
        button.innerHTML = "";
        const placeholder = document.createElement("span");
        placeholder.className = "label-placeholder";
        button.append(placeholder);
        showToast("That sound-label image could not be loaded.");
      });
      button.append(image);
    } else {
      const placeholder = document.createElement("span");
      placeholder.className = "label-placeholder";
      button.append(placeholder);
    }
  }

  function displayGrapheme(grapheme) {
    const text = String(grapheme || "");
    const split = text.match(/^(.+)_e$/i);
    return split ? split[1] : text;
  }

  function sizeWordBoxes() {
    const shell = document.getElementById("boxesShell");
    if (!shell) return;

    const item = state.current.words;
    const count = Math.max(1, item?.Graphemes?.length || 1);
    const gap = parseFloat(getComputedStyle(shell).columnGap);
    const splitReserveCount = Number(shell.dataset.splitReserveCount || 0);
    const splitReserve = Math.min(90, Math.max(62, window.innerWidth * 0.052));
    const horizontalPadding = 28;
    const reserved = splitReserveCount * splitReserve + horizontalPadding;
    const available = shell.parentElement.clientWidth - reserved - gap * (count - 1);
    const byWidth = available / count;
    const byHeight = Math.max(46, (shell.clientHeight - 112) / 1.36);
    const size = Math.floor(Math.max(46, Math.min(170, byWidth, byHeight)));

    shell.style.minWidth = (count * size + reserved + gap * (count - 1)) + "px";
    shell.style.setProperty("--box-size", `${size}px`);
    shell.style.setProperty("--split-reserve", `${splitReserve}px`);
  }

  function applySplitReserveClasses() {
    const shell = document.getElementById("boxesShell");
    const item = state.current.words;
    if (!shell || !item) return;

    shell.querySelectorAll(".box-stack.split-reserve-after").forEach(stack => {
      stack.classList.remove("split-reserve-after");
    });

    const graphemes = [...(item.Graphemes || [])].sort(
      (a, b) => Number(a.Position) - Number(b.Position)
    );

    graphemes.forEach((grapheme, index) => {
      if (!/_e$/i.test(String(grapheme.Grapheme || ""))) return;
      if (!state.wordReveal[index]) return;

      const reserveAfterIndex = Math.min(index + 1, graphemes.length - 1);
      shell
        .querySelector(`.box-stack[data-index="${reserveAfterIndex}"]`)
        ?.classList.add("split-reserve-after");
    });
  }

  function drawSplitDigraphs() {
    const shell = document.getElementById("boxesShell");
    if (!shell) return;

    const item = state.current.words;
    if (!item) return;

    shell.querySelectorAll(".silent-e").forEach(node => node.remove());

    let overlay = shell.querySelector(".split-overlay");
    if (!overlay) {
      overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      overlay.classList.add("split-overlay");
      shell.append(overlay);
    }
    overlay.innerHTML = "";

    const shellRect = shell.getBoundingClientRect();
    overlay.setAttribute("width", String(shell.clientWidth));
    overlay.setAttribute("height", String(shell.clientHeight));
    overlay.setAttribute("viewBox", `0 0 ${shell.clientWidth} ${shell.clientHeight}`);

    const graphemes = [...(item.Graphemes || [])].sort(
      (a, b) => Number(a.Position) - Number(b.Position)
    );

    graphemes.forEach((grapheme, index) => {
      if (!/_e$/i.test(String(grapheme.Grapheme || ""))) return;
      if (!state.wordReveal[index]) return;

      const startBox = shell.querySelector(`.sound-box[data-index="${index}"]`);
      const followingBox =
        shell.querySelector(`.sound-box[data-index="${index + 1}"]`) || startBox;

      if (!startBox || !followingBox) return;

      const startRect = startBox.getBoundingClientRect();
      const followingRect = followingBox.getBoundingClientRect();

      const silentE = document.createElement("div");
      silentE.className = "silent-e";
      silentE.textContent = "E";

      const left = followingRect.right - shellRect.left + Math.max(6, followingRect.width * 0.06);
      const top = followingRect.top - shellRect.top;
      silentE.style.left = `${left}px`;
      silentE.style.top = `${top}px`;
      shell.append(silentE);

      const eRect = silentE.getBoundingClientRect();
      const startX = startRect.left - shellRect.left + startRect.width * 0.53;
      const startY = startRect.bottom - shellRect.top + 3;
      const endX = eRect.left - shellRect.left + eRect.width * 0.52;
      const endY = startY;
      const controlX = (startX + endX) / 2;
      const controlY = startY + Math.min(44, Math.max(24, startRect.width * 0.25));

      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute(
        "d",
        `M ${startX} ${startY} Q ${controlX} ${controlY} ${endX} ${endY}`
      );
      overlay.append(path);
    });
  }

  function fitSentence() {
    const text = el.content.querySelector(".sentence-text");
    if (!text || !text.textContent) return;
    const face = text.parentElement;
    text.style.fontSize = "";
    let size = parseFloat(getComputedStyle(text).fontSize);
    // Retain large print when possible and allow scrolling at the minimum.
    while (size > 22 && face.scrollHeight > face.clientHeight + 1) {
      size = Math.max(22, size - 2);
      text.style.fontSize = size + "px";
    }
    face.scrollTop = state.visibleWords === Infinity ? 0 : face.scrollHeight;
  }

  function renderSentence(item) {
    const view = document.createElement("div");
    view.className = "sentence-view";

    const imageUrl = item.Image_URL || item.ImageURL || "";
    if (imageUrl) {
      const imageWrap = document.createElement("div");
      imageWrap.className = "sentence-image-wrap";

      const image = document.createElement("img");
      image.className = "sentence-image";
      image.alt = "Sentence picture";
      image.src = imageUrl;
      image.draggable = false;

      image.addEventListener("error", () => {
        imageWrap.remove();
        view.classList.add("no-image");
        if (view.isConnected) fitSentence();
      });

      imageWrap.append(image);
      view.append(imageWrap);
    } else {
      view.classList.add("no-image");
    }

    const card = document.createElement("button");
    card.type = "button";
    card.className = "sentence-card";
    card.setAttribute("aria-label", "Show or hide sentence");

    const flipper = document.createElement("div");
    flipper.className = "sentence-flipper";

    const shownFace = document.createElement("div");
    shownFace.className = "sentence-face";

    const sentenceText = document.createElement("div");
    sentenceText.className = "sentence-text";
    // updateTools fills only the visible portion of the sentence.
    shownFace.append(sentenceText);

    const hiddenFace = document.createElement("div");
    hiddenFace.className = "sentence-face sentence-hidden-face";
    hiddenFace.textContent = "Tap to reveal the sentence";

    flipper.append(shownFace, hiddenFace);
    card.append(flipper);

    card.addEventListener("click", () => {
      state.visibleWords = state.visibleWords === 0 ? Infinity : 0;
      updateTools();
    });

    view.append(card);
    el.content.append(view);
  }

  function createSpeakerButton(url, label) {
    const button = el.speakerTemplate.content.firstElementChild.cloneNode(true);
    button.setAttribute("aria-label", label);
    applySpeakerAsset(button);
    button.addEventListener("click", event => {
      event.stopPropagation();
      playAudio(url);
    });
    return button;
  }

  function playAudio(url) {
    if (!url) {
      showToast("No audio file is set for this item.");
      return;
    }

    stopAudio();

    const audio = new Audio(url);
    state.activeAudio = audio;

    audio.addEventListener("ended", () => {
      if (state.activeAudio === audio) state.activeAudio = null;
    });

    audio.addEventListener("error", () => {
      if (state.activeAudio !== audio) return;
      showToast("That audio file could not be loaded.");
      state.activeAudio = null;
    });

    audio.play().catch(() => {
      if (state.activeAudio !== audio) return;
      showToast("The browser blocked or could not play that audio.");
    });
  }

  function stopAudio() {
    if (!state.activeAudio) return;
    state.activeAudio.pause();
    state.activeAudio.currentTime = 0;
    state.activeAudio = null;
  }

  function updateNavState() {
    const deck = state.decks[state.currentPanel];
    updateTools();
    el.nextButton.disabled = !deck?.sequence.length;
    el.nextButton.setAttribute("aria-label", atEnd() ? "Start another review" : "Next item");
    el.backButton.disabled = !deck?.canBack;
    el.backButton.style.opacity = deck?.canBack ? "1" : ".35";
    el.itemStatus.textContent = (deck?.status || "") + (atEnd() ? " · Restart →" : "");
  }

  function renderEmptyState(panel) {
    const labels = {
      graphemes: "graphemes",
      words: "words",
      sentences: "sentences"
    };

    const stateMessage = document.createElement("div");
    stateMessage.className = "state-message";

    const heading = document.createElement("h2");
    heading.textContent = `No ${labels[panel]} match`;

    const text = document.createElement("p");
    text.textContent = "Change the levels or filters in this panel's settings.";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Open settings";
    button.addEventListener("click", openSettings);

    stateMessage.append(heading, text, button);
    el.content.append(stateMessage);
  }

  function renderLoading() {
    el.content.innerHTML = `
      <div class="state-message">
        <h2>Loading daily review…</h2>
        <p>Reading the grapheme, word and sentence data.</p>
      </div>
    `;
  }

  function renderLoadError(error) {
    const safeMessage = String(error?.message || error || "Unknown error");
    el.content.innerHTML = "";

    const stateMessage = document.createElement("div");
    stateMessage.className = "state-message";

    const heading = document.createElement("h2");
    heading.textContent = "The review data could not be loaded";

    const text = document.createElement("p");
    text.textContent =
      "Make sure the data folder is beside index.html and open the page through a web server (not directly as a file). " +
      safeMessage;

    stateMessage.append(heading, text);
    el.content.append(stateMessage);
    el.itemStatus.textContent = "";
  }

  function openSettings() {
    if (!state.settings || failed.has(state.currentPanel)) return;

    stopAudio();
    buildSettingsForm(state.currentPanel);
    el.app.inert = true;
    el.settingsModal.hidden = false;
    setTimeout(() => el.closeSettingsButton.focus(), 0);
  }

  function closeSettings() {
    el.app.inert = false;
    el.settingsModal.hidden = true;
    el.settingsButton.focus();
  }

  function buildSettingsForm(panel) {
    const names = {
      graphemes: "Grapheme settings",
      words: "Word settings",
      sentences: "Sentence settings"
    };
    el.settingsTitle.textContent = names[panel];
    el.settingsBody.innerHTML = "";
    el.settingsBody.scrollTop = 0;
    buildExtras(panel);

    el.settingsBody.append(
      buildLevelGroup(panel, state.settings[panel].levels)
    );

    if (panel === "words") {
      el.settingsBody.append(buildWordCountGroup());
    }

    if (panel === "sentences") {
      el.settingsBody.append(buildDifficultyGroup());
    }
  }

  function buildLevelGroup(panel, selectedLevels) {
    const group = document.createElement("section");
    group.className = "setting-group";

    const title = document.createElement("h3");
    title.textContent = "Levels";

    const help = document.createElement("p");
    help.className = "setting-help";
    help.textContent = "Choose the levels that may appear in this review.";

    const actions = document.createElement("div");
    actions.className = "level-actions";

    const selectAll = document.createElement("button");
    selectAll.type = "button";
    selectAll.className = "tiny-button";
    selectAll.textContent = "Select all";

    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "tiny-button";
    clear.textContent = "Clear";

    const chips = document.createElement("div");
    chips.className = "chip-grid";
    chips.dataset.setting = "levels";

    const levels = availableLevels(panel);
    levels.forEach(level => {
      chips.append(createCheckChip("level", level, selectedLevels.includes(level), `Level ${level}`));
    });

    selectAll.addEventListener("click", () => {
      chips.querySelectorAll("input").forEach(input => { input.checked = true; });
    });

    clear.addEventListener("click", () => {
      chips.querySelectorAll("input").forEach(input => { input.checked = false; });
    });

    actions.append(selectAll, clear);
    group.append(title, help, actions, chips);
    return group;
  }

  function buildWordCountGroup() {
    const range = wordCountRange();
    const currentMin = Number(state.settings.words.minGraphemes);
    const currentMax = Number(state.settings.words.maxGraphemes);

    const group = document.createElement("section");
    group.className = "setting-group";

    const title = document.createElement("h3");
    title.textContent = "Number of graphemes";

    const help = document.createElement("p");
    help.className = "setting-help";
    help.textContent = "Set the shortest and longest words that may appear, measured by grapheme/sound boxes.";

    const pair = document.createElement("div");
    pair.className = "range-pair";

    const minCard = buildRangeCard(
      "Minimum",
      "minGraphemes",
      range.min,
      range.max,
      currentMin
    );

    const separator = document.createElement("div");
    separator.className = "range-separator";
    separator.textContent = "to";

    const maxCard = buildRangeCard(
      "Maximum",
      "maxGraphemes",
      range.min,
      range.max,
      currentMax
    );

    pair.append(minCard, separator, maxCard);
    group.append(title, help, pair);
    return group;
  }

  function buildRangeCard(labelText, setting, min, max, value) {
    const card = document.createElement("div");
    card.className = "range-card";

    const label = document.createElement("label");
    const text = document.createElement("span");
    text.textContent = labelText;

    const output = document.createElement("output");
    output.textContent = String(value);

    const input = document.createElement("input");
    input.type = "range";
    label.htmlFor = input.id = setting;
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    input.value = String(value);
    input.dataset.setting = setting;

    input.addEventListener("input", () => {
      output.textContent = input.value;

      const minInput = el.settingsBody.querySelector('[data-setting="minGraphemes"]');
      const maxInput = el.settingsBody.querySelector('[data-setting="maxGraphemes"]');

      if (minInput && maxInput) {
        if (setting === "minGraphemes" && Number(minInput.value) > Number(maxInput.value)) {
          maxInput.value = minInput.value;
          maxInput.closest(".range-card").querySelector("output").textContent = maxInput.value;
        }
        if (setting === "maxGraphemes" && Number(maxInput.value) < Number(minInput.value)) {
          minInput.value = maxInput.value;
          minInput.closest(".range-card").querySelector("output").textContent = minInput.value;
        }
      }
    });

    label.append(text, output);
    card.append(label, input);
    return card;
  }

  function buildDifficultyGroup() {
    const group = document.createElement("section");
    group.className = "setting-group";

    const title = document.createElement("h3");
    title.textContent = "Difficulty";

    const help = document.createElement("p");
    help.className = "setting-help";
    help.textContent = "Choose which sentence difficulty ratings may appear.";

    const chips = document.createElement("div");
    chips.className = "chip-grid";
    chips.dataset.setting = "difficulties";

    availableDifficulties().forEach(difficulty => {
      chips.append(
        createCheckChip(
          "difficulty",
          difficulty,
          state.settings.sentences.difficulties.includes(difficulty),
          `Difficulty ${difficulty}`
        )
      );
    });

    group.append(title, help, chips);
    return group;
  }

  function createCheckChip(name, value, checked, label) {
    const wrapper = document.createElement("label");
    wrapper.className = "check-chip";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = name;
    input.value = String(value);
    input.checked = checked;

    const span = document.createElement("span");
    span.textContent = label;

    wrapper.append(input, span);
    return wrapper;
  }

  function saveSettingsFromModal() {
    const panel = state.currentPanel;
    const selectedLevels = [...el.settingsBody.querySelectorAll('[data-setting="levels"] input:checked')]
      .map(input => Number(input.value));

    if (!selectedLevels.length) {
      showToast("Select at least one level.");
      return;
    }

    const draft = {
      levels: selectedLevels.sort((a,b) => a-b),
      limit: Number($("limit").value)
    };
    if (panel !== "sentences") {
      draft.include = $("include").value.trim();
      draft.exclude = $("exclude").value.trim();
    }

    if (panel === "words") {
      draft.minGraphemes = Number(
        el.settingsBody.querySelector('[data-setting="minGraphemes"]').value
      );
      draft.maxGraphemes = Number(
        el.settingsBody.querySelector('[data-setting="maxGraphemes"]').value
      );
    }

    if (panel === "sentences") {
      const selectedDifficulties = [
        ...el.settingsBody.querySelectorAll('[data-setting="difficulties"] input:checked')
      ].map(input => Number(input.value));

      if (!selectedDifficulties.length) {
        showToast("Select at least one difficulty.");
        return;
      }

      draft.difficulties = selectedDifficulties.sort((a,b) => a-b);
    }

    state.settings[panel] = draft;
    const name = $("presetName").value.trim();
    if (name) savePreset(panel, name, draft);
    persistSettings();
    rebuildDeck(panel);
    closeSettings();
    showNext(panel);
  }

  function previewSettings(draft) {
    const panel = state.currentPanel;
    const original = state.settings[panel];
    state.settings[panel] = draft;
    try { buildSettingsForm(panel); }
    finally { state.settings[panel] = original; }
  }

  function resetCurrentPanelSettings() {
    previewSettings(defaultSettings()[state.currentPanel]);
    showToast("Defaults ready. Save to apply.");
  }

  function atEnd() {
    const panel = state.currentPanel;
    const deck = state.decks[panel];
    return Boolean(state.settings?.[panel].limit && deck?.sequence.length &&
      deck.historyPosition === deck.sequence.length - 1);
  }

  function matches(parts, settings) {
    const tokens = value => String(value || "").toLowerCase().split(/[,\s]+/).filter(Boolean);
    const include = tokens(settings.include);
    const exclude = tokens(settings.exclude);
    const spellings = parts.map(part => part.toLowerCase());
    return (!include.length || include.some(g => spellings.includes(g))) &&
      !exclude.some(g => spellings.includes(g));
  }

  function readList(key) {
    try {
      const list = JSON.parse(storage.getItem(key));
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  }

  const flagKey = CONFIG.storageKey + ".flags";
  const flags = new Set(readList(flagKey));

  function flagText() {
    const item = state.current[state.currentPanel];
    if (!item) return "";
    if (state.currentPanel === "words") return item.WordID + " " + item.Word;
    if (state.currentPanel === "sentences") return item.SentenceID + " " + item.Sentence;
    return "Level " + item.level + " · " + item.grapheme + " · " + item.word;
  }

  function wireTools() {
    $("full").hidden = !document.fullscreenEnabled;
    $("full").onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch { showToast("Fullscreen unavailable in this browser."); }
    };
    document.addEventListener("fullscreenchange", () => {
      $("full").textContent = document.fullscreenElement ? "Exit full" : "Fullscreen";
    });
    $("flag").onclick = () => {
      const ref = flagText();
      if (flags.has(ref)) flags.delete(ref);
      else flags.add(ref);
      storage.setItem(flagKey, JSON.stringify([...flags]));
      updateTools();
    };
    $("step").onclick = () => {
      if ($("step").hidden) return;
      if (state.currentPanel === "words") {
        const next = el.content.querySelector(".sound-box:not(.revealed)");
        next?.click();
        next?.scrollIntoView({block: "nearest", inline: "center"});
      } else {
        state.visibleWords = Number.isFinite(state.visibleWords) ? state.visibleWords + 1 : 1;
        updateTools();
      }
    };
    $("all").onclick = () => {
      if ($("all").hidden) return;
      if (state.currentPanel === "words") {
        const hide = state.wordReveal.every(Boolean);
        el.content.querySelectorAll(hide ? ".sound-box" : ".sound-box:not(.revealed)")
          .forEach(box => box.click());
        el.content.querySelector(".box-track").scrollLeft = 0;
      } else {
        state.visibleWords = Number.isFinite(state.visibleWords) ? Infinity : 0;
        updateTools();
      }
    };
  }

  function updateTools() {
    const panel = state.currentPanel;
    const item = state.current[panel];
    $("flag").disabled = !item;
    const flagged = flags.has(flagText());
    $("flag").setAttribute("aria-pressed", String(flagged));
    $("flag").textContent = flagged ? "Flagged" : "Flag";
    $("step").hidden = $("all").hidden = !item || panel === "graphemes";
    if ($("step").hidden) return;

    let complete = state.wordReveal.every(Boolean);
    if (panel === "sentences") {
      const words = item.Sentence.trim().split(/\s+/);
      if (state.visibleWords >= words.length) state.visibleWords = Infinity;
      complete = state.visibleWords === Infinity;
      const shown = complete ? item.Sentence : words.slice(0, state.visibleWords).join(" ");
      const card = el.content.querySelector(".sentence-card");
      card.classList.toggle("hidden-sentence", state.visibleWords === 0);
      const text = card.querySelector(".sentence-text");
      if (text.textContent !== shown) {
        text.textContent = shown;
        fitSentence();
      }
      card.setAttribute("aria-label", shown ? shown + " — hide sentence" : "Tap to reveal the sentence");
    }
    $("step").textContent = panel === "sentences" && complete ? "First word" : "Reveal next";
    $("step").disabled = panel === "words" && complete;
    $("all").textContent = complete ? "Hide all" : "Reveal all";
  }

  function presetKey(panel) {
    return CONFIG.storageKey + ".presets." + panel;
  }

  function savePreset(panel, name, settings) {
    const key = presetKey(panel);
    const list = readList(key).filter(p => p.name !== name);
    list.push({name, settings});
    storage.setItem(key, JSON.stringify(list));
  }

  function buildExtras(panel) {
    const settings = state.settings[panel];
    const group = document.createElement("section");
    group.className = "setting-group extras";
    group.innerHTML = `
      <label>Review length<select id="limit">
        <option value="0">Unlimited</option>
        <option>5</option><option>10</option><option>15</option><option>20</option>
      </select></label>
      <label>Load preset<select id="preset"><option value="">Current choices</option></select></label>
      <label>Save as preset (optional)<input id="presetName" maxlength="48" placeholder="e.g. Week 1"></label>`;
    if (panel !== "sentences") {
      group.insertAdjacentHTML("beforeend", `
        <label>Include any<input id="include" placeholder="sh, ch, a_e"></label>
        <label>Exclude<input id="exclude" placeholder="th, oo"></label>
        <p class="setting-help">Separate spellings with commas. Exclusions take priority.</p>`);
      group.querySelector("#include").value = settings.include || "";
      group.querySelector("#exclude").value = settings.exclude || "";
    }
    group.querySelector("#limit").value = String(settings.limit || 0);
    const presets = readList(presetKey(panel));
    const select = group.querySelector("#preset");
    presets.forEach((entry, i) => select.add(new Option(entry.name, String(i))));
    select.disabled = !presets.length;
    select.onchange = () => {
      if (select.value === "") return;
      const entry = presets[Number(select.value)];
      previewSettings(entry.settings);
      $("preset").value = select.value;
      $("preset").focus();
    };
    el.settingsBody.append(group);
    if (flags.size) {
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "Flagged items (" + flags.size + ")";
      const list = document.createElement("ul");
      for (const ref of flags) {
        const row = document.createElement("li");
        row.textContent = ref;
        const remove = document.createElement("button");
        remove.className = "tiny-button";
        remove.textContent = "Remove";
        remove.onclick = () => {
          flags.delete(ref);
          storage.setItem(flagKey, JSON.stringify([...flags]));
          row.remove();
          summary.textContent = "Flagged items (" + flags.size + ")";
          updateTools();
          summary.focus();
        };
        row.append(" ", remove);
        list.append(row);
      }
      details.append(summary, list);
      el.settingsBody.append(details);
    }
  }

  function showToast(message) {
    clearTimeout(state.toastTimer);
    el.toast.textContent = message;
    el.toast.hidden = false;

    state.toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 2600);
  }
})();
