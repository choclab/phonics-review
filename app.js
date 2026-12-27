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
    sentenceHidden: false,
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
      this.history = this.history.slice(0, this.historyPosition + 1);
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
      return `${Math.max(1, this.position + 1)} of ${this.sequence.length}`;
    }
  }

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    wireEvents();
    setupUiAssets();
    setupCharacter();
    renderLoading();

    try {
      const [graphemesRaw, wordsRaw, sentencesRaw] = await Promise.all([
        fetchJson(CONFIG.data.graphemes),
        fetchJson(CONFIG.data.words),
        fetchJson(CONFIG.data.sentences)
      ]);

      state.data.graphemes = Array.isArray(graphemesRaw) ? graphemesRaw : [];
      state.data.words = normalizeWords(wordsRaw);
      state.data.sentences = Array.isArray(sentencesRaw) ? sentencesRaw : [];

      state.settings = loadSettings();
      ensureSettingsAreValid();
      rebuildAllDecks();
      showNext("graphemes");
    } catch (error) {
      console.error(error);
      renderLoadError(error);
    }
  }

  function wireEvents() {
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
        return;
      }

      if (event.key === "ArrowRight") {
        event.preventDefault();
        showNext(state.currentPanel);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        showBack(state.currentPanel);
      }
    });

    window.addEventListener("resize", () => {
      clearTimeout(state.resizeTimer);
      state.resizeTimer = setTimeout(() => {
        if (state.currentPanel === "words") {
          sizeWordBoxes();
          drawSplitDigraphs();
        }
      }, 80);
    });
  }

  async function fetchJson(url) {
    const response = await fetch(url, { cache: "no-store" });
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

    const text = new TextDecoder(encoding).decode(bytes.slice(offset));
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
    const previous = Number(localStorage.getItem(CONFIG.characterLastKey));

    let index = Math.floor(Math.random() * total);
    if (total > 1 && Number.isInteger(previous) && previous >= 0 && previous < total) {
      while (index === previous) {
        index = Math.floor(Math.random() * total);
      }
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
          localStorage.setItem(CONFIG.characterLastKey, String(candidateIndex));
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
      const saved = JSON.parse(localStorage.getItem(CONFIG.storageKey) || "null");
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
    localStorage.setItem(CONFIG.storageKey, JSON.stringify(state.settings));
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
    const counts = state.data.words.map(item => Number(item.GraphemeCount)).filter(Number.isFinite);
    if (!counts.length) return { min: 1, max: 8 };
    return { min: Math.min(...counts), max: Math.max(...counts) };
  }

  function rebuildAllDecks() {
    state.decks.graphemes = new ReviewDeck(makeGraphemeSequence);
    state.decks.words = new ReviewDeck(makeWordSequence);
    state.decks.sentences = new ReviewDeck(makeSentenceSequence);
    Object.values(state.decks).forEach(deck => deck.reset());
  }

  function rebuildDeck(panel) {
    const maker = {
      graphemes: makeGraphemeSequence,
      words: makeWordSequence,
      sentences: makeSentenceSequence
    }[panel];

    state.decks[panel] = new ReviewDeck(maker);
    state.decks[panel].reset();
    state.current[panel] = null;
  }

  function makeGraphemeSequence() {
    const selected = new Set(state.settings.graphemes.levels.map(Number));
    const filtered = state.data.graphemes.filter(item => selected.has(Number(item.level)));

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
        const count = Number(item.GraphemeCount);
        return selected.has(Number(item.Level)) && count >= min && count <= max;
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
      tab.setAttribute("aria-selected", String(active));
    });

    if (!state.current[panel]) {
      showNext(panel);
    } else {
      renderPanel(panel, state.current[panel]);
    }
  }

  function showNext(panel) {
    const deck = state.decks[panel];
    if (!deck) return;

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
      state.sentenceHidden = false;
    }
  }

  function renderPanel(panel, item) {
    stopAudio();
    el.content.innerHTML = "";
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
      imageToggle.setAttribute(
        "aria-label",
        concealed ? "Show the word picture" : "Hide the word picture"
      );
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

    view.append(imageColumn, shell);
    el.content.append(view);

    requestAnimationFrame(() => {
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

    flipper.append(front, back);
    box.append(flipper);

    box.addEventListener("click", () => {
      state.wordReveal[index] = !state.wordReveal[index];
      box.classList.toggle("revealed", state.wordReveal[index]);
      box.setAttribute(
        "aria-label",
        `${state.wordReveal[index] ? "Hide" : "Reveal"} grapheme ${index + 1}`
      );
      applySplitReserveClasses();
      requestAnimationFrame(drawSplitDigraphs);
    });

    const labelButton = document.createElement("button");
    labelButton.type = "button";
    labelButton.className = "label-slot";
    labelButton.setAttribute("aria-label", `Show or hide sound label ${index + 1}`);

    const placeholder = document.createElement("span");
    placeholder.className = "label-placeholder";
    labelButton.append(placeholder);

    labelButton.addEventListener("click", () => {
      state.labelReveal[index] = !state.labelReveal[index];
      renderLabelSlot(labelButton, grapheme.LabelURL, state.labelReveal[index]);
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
    const gap = Math.min(20, Math.max(10, shell.clientWidth * 0.012));
    const splitReserveCount = Number(shell.dataset.splitReserveCount || 0);
    const splitReserve = Math.min(90, Math.max(62, window.innerWidth * 0.052));
    const horizontalPadding = 28;
    const reserved = splitReserveCount * splitReserve + horizontalPadding;
    const available = Math.max(260, shell.clientWidth - reserved - gap * (count - 1));
    const byWidth = available / count;
    const byHeight = Math.max(72, (shell.clientHeight - 112) / 1.36);
    const size = Math.floor(Math.max(72, Math.min(170, byWidth, byHeight)));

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
    sentenceText.textContent = item.Sentence || "";
    shownFace.append(sentenceText);

    const hiddenFace = document.createElement("div");
    hiddenFace.className = "sentence-face sentence-hidden-face";
    hiddenFace.textContent = "Tap to reveal the sentence";

    flipper.append(shownFace, hiddenFace);
    card.append(flipper);

    card.addEventListener("click", () => {
      state.sentenceHidden = !state.sentenceHidden;
      card.classList.toggle("hidden-sentence", state.sentenceHidden);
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
      showToast("That audio file could not be loaded.");
      if (state.activeAudio === audio) state.activeAudio = null;
    });

    audio.play().catch(() => {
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
    el.backButton.disabled = !deck?.canBack;
    el.backButton.style.opacity = deck?.canBack ? "1" : ".35";
    el.itemStatus.textContent = deck?.status || "";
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
    if (!state.settings) return;

    buildSettingsForm(state.currentPanel);
    el.settingsModal.hidden = false;
    setTimeout(() => el.closeSettingsButton.focus(), 0);
  }

  function closeSettings() {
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

    state.settings[panel].levels = selectedLevels.sort((a,b) => a-b);

    if (panel === "words") {
      state.settings.words.minGraphemes = Number(
        el.settingsBody.querySelector('[data-setting="minGraphemes"]').value
      );
      state.settings.words.maxGraphemes = Number(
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

      state.settings.sentences.difficulties = selectedDifficulties.sort((a,b) => a-b);
    }

    persistSettings();
    rebuildDeck(panel);
    closeSettings();
    showNext(panel);
  }

  function resetCurrentPanelSettings() {
    const defaults = defaultSettings();
    state.settings[state.currentPanel] = typeof structuredClone === "function"
      ? structuredClone(defaults[state.currentPanel])
      : JSON.parse(JSON.stringify(defaults[state.currentPanel]));

    persistSettings();
    buildSettingsForm(state.currentPanel);
    showToast("This panel's settings were reset.");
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
