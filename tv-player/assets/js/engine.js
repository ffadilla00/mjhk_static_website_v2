import { TV_STATES, getStateDefinition } from "./states.js";

export class TVStateEngine extends EventTarget {
  constructor({ now = () => globalThis.performance?.now?.() ?? Date.now() } = {}) {
    super();
    this.state = TV_STATES.NORMAL;
    this.remainingSeconds = 0;
    this.ramadanMode = false;
    this.runningScenario = null;
    this.scenarioIndex = -1;
    this.paused = false;
    this._timer = null;
    this._now = now;
    this._deadline = null;
    this._pausedMs = null;
  }

  start() {
    if (this._timer) return;
    this._timer = window.setInterval(() => this.tick(), 1000);
    this.emit();
  }

  tick() {
    if (this.paused) return;

    if (this.remainingSeconds > 0) {
      this.remainingSeconds = Math.max(0, Math.ceil((this._deadline - this._now()) / 1000));

      // IMPORTANT:
      // Do not emit an expired countdown frame (00:00) while the old state
      // is still active. As soon as a scenario step reaches zero, transition
      // atomically to the next step and let setState() emit that new state.
      if (this.remainingSeconds === 0 && this.runningScenario) {
        this.advanceScenario();
        return;
      }

      this.emit();
      return;
    }

    // Covers zero-duration scenario steps and protects against any stale
    // scenario state that somehow reaches a tick with remainingSeconds = 0.
    if (this.runningScenario) {
      this.advanceScenario();
    }
  }

  setState(state, duration = 0, { reason = "manual", from = this.state } = {}) {
    this.state = state;
    this.remainingSeconds = Math.max(0, Math.ceil(Number(duration) || 0));
    this._deadline = this.remainingSeconds > 0 ? this._now() + this.remainingSeconds * 1000 : null;
    this._pausedMs = this.paused && this._deadline !== null ? this.remainingSeconds * 1000 : null;
    this.emit(from !== state ? { from, to: state, reason } : null);
  }

  forceState(state) {
    this.runningScenario = null;
    this.scenarioIndex = -1;
    this.paused = false;
    this.setState(state, 0, { reason: "force" });
  }

  setRamadanMode(enabled) {
    this.ramadanMode = Boolean(enabled);
    this.emit();
  }

  runScenario(scenario) {
    this.runningScenario = scenario;
    this.scenarioIndex = -1;
    this.paused = false;

    if (typeof scenario.ramadan === "boolean") {
      this.ramadanMode = scenario.ramadan;
    }

    this.advanceScenario(scenario.initialTransitionFrom);
  }

  advanceScenario(initialTransitionFrom) {
    if (!this.runningScenario) return;

    this.scenarioIndex += 1;

    if (this.scenarioIndex >= this.runningScenario.steps.length) {
      this.runningScenario = null;
      this.scenarioIndex = -1;
      this.setState(TV_STATES.NORMAL, 0);
      return;
    }

    const step = this.runningScenario.steps[this.scenarioIndex];
    if (step.hold === true) {
      this.runningScenario = null;
      this.scenarioIndex = -1;
      this.setState(step.state, 0, { reason: "scenario", from: initialTransitionFrom ?? this.state });
      return;
    }
    this.setState(step.state, step.duration, { reason: "scenario", from: initialTransitionFrom ?? this.state });
  }

  reset() {
    this.runningScenario = null;
    this.scenarioIndex = -1;
    this.paused = false;
    this.ramadanMode = false;
    this.setState(TV_STATES.NORMAL, 0);
  }

  togglePause() {
    if (this.paused) {
      this.paused = false;
      if (this._pausedMs !== null) this._deadline = this._now() + this._pausedMs;
      this._pausedMs = null;
    } else {
      this.tick();
      this.paused = true;
      this._pausedMs = this._deadline === null ? null : Math.max(0, this._deadline - this._now());
    }
    this.emit();
    return this.paused;
  }

  snapshot() {
    return {
      state: this.state,
      definition: getStateDefinition(this.state),
      remainingSeconds: this.remainingSeconds,
      ramadanMode: this.ramadanMode,
      paused: this.paused,
    };
  }

  emit(transition = null) {
    this.dispatchEvent(new CustomEvent("change", { detail: { ...this.snapshot(), transition } }));
  }
}
