import { PrivateMediaResolver } from "./private-media-resolver.mjs";
import {
  activePlaylistItems,
  runningTextLine,
  PRESENTATION_STATES,
} from "./presentation-scheduler.js";

export class PresentationBindingError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PresentationBindingError";
    this.code = code;
  }
}

export class PresentationBinder {
  #config = null;
  #state = "NORMAL";
  #countdownTicker = false;
  #items = [];
  #index = 0;
  #homeVisible = true;
  #timer = null;
  #started = false;
  #mediaResolver;
  #homeKey = null;
  #tickerSpeed = null;
  #tickerDistance = null;

  constructor({root, stage, runningText, emptyBehavior="preserve", nowProvider=()=>new Date(), mediaResolver=null}) {
    assertElement(root, "root");
    assertElement(stage, "stage");
    assertElement(runningText, "runningText");
    this.root = root;
    this.stage = stage;
    this.runningText = runningText;
    this.emptyBehavior = emptyBehavior;
    this.nowProvider = nowProvider;
    this.#mediaResolver = mediaResolver || new PrivateMediaResolver();
  }

  setConfig(config) {
    if (!config || !Array.isArray(config.playlist_items) || !Array.isArray(config.running_text))
      throw new PresentationBindingError("presentation_config_invalid","Typed presentation config invalid.");
    if (!Object.isFrozen(config))
      throw new PresentationBindingError("presentation_config_not_frozen","Binder only accepts immutable typed config.");
    if (this.#config?.revision_id !== config.revision_id) this.#mediaResolver.clear();
    this.#config = config;
    this.#homeKey = null;
    this.#index = 0;
    this.#homeVisible = true;
    this.#refreshItems();
    this.render();
  }

  setPresentationState(state,{countdownTicker=false}={}) {
    if (!PRESENTATION_STATES.includes(state))
      throw new PresentationBindingError("presentation_state_invalid",`Unknown presentation state: ${state}`);
    const ticker = countdownTicker===true && ["PRE_ADHAN","IQAMAH_COUNTDOWN","FRIDAY_PRE_ADHAN"].includes(state);
    if (this.#state === state) {
      if (this.#countdownTicker!==ticker) { this.#countdownTicker=ticker; this.refreshTicker(); }
      return;
    }
    this.#state = state;
    this.#countdownTicker = ticker;
    this.root.dataset.presentationState = state;
    this.#index = 0;
    this.#homeVisible = true;
    this.#refreshItems();
    this.render();
  }

  start() { this.#started = true; this.render(); }
  stop() { this.#started = false; this.#clearTimer(); }
  refreshTicker() { if (this.#config) this.#renderRunningText(); }

  next() {
    if (this.#state !== "NORMAL" || this.#items.length === 0) return;
    if (this.#homeVisible) {
      this.#homeVisible = false;
      this.#index = 0;
      this.render();
      return;
    }
    if (this.#index >= this.#items.length - 1) {
      this.#homeVisible = true;
    } else {
      this.#index += 1;
    }
    this.render();
  }

  render() {
    if (!this.#config) return;
    this.#renderRunningText();

    if (this.#state !== "NORMAL") {
      this.#clearTimer();
      this.root.dataset.presentationFullscreen = "false";
      this.root.dataset.presentationContentActive = "false";
      this.#clearContentIdentity();
      this.root.dataset.presentationHomeActive = "false";
      this.#homeKey = null;
      return;
    }

    this.#refreshItems();

    if (this.#items.length === 0) {
      this.#clearTimer();
      this.root.dataset.presentationFullscreen = "false";
      this.root.dataset.presentationContentActive = "false";
      this.#clearContentIdentity();
      if (this.#config.home_content_id) this.#renderHome();
      else {
        this.root.dataset.presentationHomeActive = "false";
        if (this.emptyBehavior === "clear") this.stage.replaceChildren();
      }
      this.#homeVisible = true;
      // Scheduled content may become eligible while the playlist is empty.
      if (this.#started) this.#timer = setTimeout(()=>this.render(),10000);
      return;
    }

    if (this.#homeVisible) {
      this.#renderHome();
      this.root.dataset.presentationFullscreen = "false";
      this.root.dataset.presentationContentActive = "false";
      this.#clearContentIdentity();
      this.#scheduleHome();
      return;
    }

    if (this.#index >= this.#items.length) this.#index = 0;

    const item = this.#items[this.#index];

    this.#homeKey = null;
    this.root.dataset.presentationHomeActive = "false";
    this.stage.replaceChildren(renderItem(item, this.#mediaResolver, this.#config.revision_id));

    this.root.dataset.presentationFullscreen = item.fullscreen ? "true" : "false";
    this.root.dataset.presentationContentActive = "true";
    this.root.dataset.presentationContentType = item.type;
    // Heartbeat tv_devices.current_content_id references tv_content.id.
    // The slideshow item.id identifies tv_playlist_items.id instead.
    this.root.dataset.presentationContentId =
      item.content_id ?? item.payload?.media_content_id ?? item.id;

    this.#scheduleNext(item.duration_seconds);
  }

  meta() {
    const contentActive = this.root.dataset.presentationContentActive === "true";
    return {
      state: this.#state,
      active_playlist_count: this.#items.length,
      current_index: this.#items.length ? this.#index : null,
      current_type: this.#items[this.#index]?.type ?? null,
      content_id: contentActive ? this.root.dataset.presentationContentId ?? null : null,
      slide_index: contentActive ? this.#index : null,
      total_slides: this.#items.length,
      fullscreen: this.root.dataset.presentationFullscreen === "true",
      running_text_active: Boolean(this.runningText.textContent?.trim()),
      started: this.#started,
      home: this.#homeVisible,
    };
  }

  #clearContentIdentity() {
    delete this.root.dataset.presentationContentType;
    delete this.root.dataset.presentationContentId;
  }

  #refreshItems() {
    this.#items = (this.#config && this.#state === "NORMAL")
      ? activePlaylistItems(this.#config, this.nowProvider())
      : [];
  }

  #renderRunningText() {
    const now=this.nowProvider();
    let text = runningTextLine(this.#config, this.#state, now);
    if (this.#countdownTicker && !text) text=
      (this.#state==="IQAMAH_COUNTDOWN"?"Mohon jamaah merapatkan dan meluruskan shaf.":"Mohon bersiap memasuki waktu salat.");
    const speed = Math.max(1,Math.min(500,Number(this.#config.display_profile?.running_text_speed_px_per_second)||60));
    const changed = this.runningText.textContent !== text;
    if (changed) this.runningText.textContent = text;
    if (this.runningText.hidden !== !text) this.runningText.hidden = !text;
    this.root.dataset.presentationRunningText = text ? "active" : "hidden";
    if (text && this.runningText.style) {
      const distance = this.runningText.scrollWidth;
      if (distance>0 && (changed || this.#tickerSpeed !== speed || this.#tickerDistance !== distance)) {
        this.runningText.style.animationDuration = `${distance/speed}s`;
      }
      this.#tickerSpeed = distance>0 ? speed : null;
      this.#tickerDistance = distance>0 ? distance : null;
    }
  }

  #scheduleNext(seconds) {
    this.#clearTimer();
    if (!this.#started) return;
    const delayMs = seconds * 1000;
    this.#timer = setTimeout(() => {
      if (this.#index >= this.#items.length - 1) {
        this.#homeVisible = true;
      } else {
        this.#index += 1;
      }
      this.render();
    }, delayMs);
  }

  #scheduleHome() {
    this.#clearTimer();
    if (!this.#started) return;
    this.#timer = setTimeout(() => {
      this.#homeVisible = false;
      this.#index = 0;
      this.render();
    }, homeDurationSeconds(this.#config) * 1000);
  }

  #renderHome() {
    const id = this.#config.home_content_id;
    if (id) {
      const key = this.#config.revision_id + ":" + id;
      if (key === this.#homeKey) return;
      this.#homeKey = key;
      this.root.dataset.presentationHomeActive = "false";
      const image = document.createElement("img");
      image.className = "mjhk-home-image";
      image.alt = "Home MJHK";
      image.referrerPolicy = "no-referrer";
      image.addEventListener("load",()=> {
        if (image.isConnected && this.#homeKey===key && this.#state==="NORMAL" && this.#homeVisible)
          this.root.dataset.presentationHomeActive = "true";
      },{once:true});
      image.addEventListener("error",()=> {
        if (image.isConnected && this.#homeKey===key) { this.root.dataset.presentationHomeActive = "false"; this.#homeKey=null; }
      },{once:true});
      this.stage.replaceChildren(image);
      void this.#mediaResolver.resolve(id,this.#config.revision_id).then(url=>{
        if (image.isConnected && this.#homeKey===key) image.src=url;
      }).catch(()=>{ if (image.isConnected && this.#homeKey===key) this.#homeKey=null; });
      return;
    }
    this.root.dataset.presentationHomeActive = "false";
    const home = document.createElement("article");
    home.className = "mjhk-bound-home";
    const title = document.createElement("h1");
    title.textContent = "Masjid Jami' Harapan Kita";
    const body = document.createElement("p");
    body.textContent = "Jadwal waktu salat dan informasi masjid";
    home.append(title, body);
    this.stage.replaceChildren(home);
  }

  #clearTimer() {
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }
}

function homeDurationSeconds(config) {
  const value = Number(config?.display_profile?.home_duration_seconds ?? 10);
  return Number.isInteger(value) && value >= 3 && value <= 120 ? value : 10;
}

function renderItem(item, mediaResolver, revisionId) {
  const article = document.createElement("article");
  article.className = `mjhk-bound-content mjhk-bound-content--${item.type}`;
  article.dataset.contentId = item.id;

  if (item.type === "image") {
    article.append(makeImage(item.payload, item.payload.alt_text, mediaResolver, revisionId));
  } else if (item.type === "text") {
    article.append(makeText(item.payload.heading, item.payload.body));
  } else if (item.type === "image_text") {
    const image = makeImage(item.payload, item.title, mediaResolver, revisionId);
    image.classList.add("mjhk-bound-content__image");
    if (item.payload.media_content_id) article.classList.add("mjhk-manual-image-text");
    article.append(image, makeText(item.payload.heading, item.payload.body));
  } else {
    throw new PresentationBindingError(
      "presentation_type_unreachable",
      `Unexpected type: ${item.type}`
    );
  }

  return article;
}

function makeImage(payload, alt, resolver, revisionId) {
  const image = document.createElement("img");
  if (payload.media_content_id) {
    // Resolve only after DOM mount. Signed URL never enters LKG or snapshot.
    void resolver.resolve(payload.media_content_id, revisionId).then(url => {
      if (image.isConnected) image.src = url;
    }).catch(() => {
      if (image.isConnected) image.dispatchEvent(new Event("error"));
    });
  } else {
    image.src = payload.image_url;
  }
  image.alt = alt || "";
  image.decoding = "async";
  image.loading = "eager";
  image.referrerPolicy = "no-referrer";

  image.addEventListener("error", () => {
    const host = image.closest(".mjhk-bound-content");

    image.hidden = true;
    image.removeAttribute("src");
    image.alt = "";

    if (!host) return;

    host.classList.add("has-media-error");

    if (host.querySelector(".mjhk-media-fallback")) return;

    const fallback = document.createElement("div");
    fallback.className = "mjhk-media-fallback";
    fallback.setAttribute("role", "img");
    fallback.setAttribute("aria-label", "Media gambar tidak tersedia");

    const mark = document.createElement("div");
    mark.className = "mjhk-media-fallback__mark";
    mark.textContent = "MJHK";

    const title = document.createElement("strong");
    title.textContent = "Media gambar tidak tersedia";

    const note = document.createElement("span");
    note.textContent = "Konten akan dilanjutkan secara otomatis.";

    fallback.append(mark, title, note);
    host.prepend(fallback);
  }, { once: true });

  return image;
}

function makeText(heading, body) {
  const wrap = document.createElement("div");
  wrap.className = "mjhk-bound-content__text";

  if (heading) {
    const h = document.createElement("h2");
    h.textContent = heading;
    wrap.append(h);
  }

  if (body) {
    const p = document.createElement("p");
    p.textContent = body;
    wrap.append(p);
  }

  return wrap;
}

function assertElement(value, name) {
  if (!value || typeof value.replaceChildren !== "function")
    throw new PresentationBindingError(
      "presentation_element_required",
      `${name} element required.`
    );
}
