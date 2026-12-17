const form = document.getElementById("rsvp");
const emailInput = document.getElementById("email");
const status = document.getElementById("form-status");
const meter = document.getElementById("meter");
const countEl = document.getElementById("count");
const meterText = document.getElementById("meter-text");
const bar = document.getElementById("leds");
const share = document.getElementById("share");
const shareText = document.getElementById("share-text");
const shareButton = document.getElementById("share-button");
const shareLabel = document.getElementById("share-label");
const button = form.querySelector("button");

const EMAIL_PATTERN = /^[^\s@"\\]+@[^\s@"'\\]+\.[^\s@"'\\]{2,}$/;
const LED_COUNT = 30;
const COLORS = ["red", "gold", "blue", "white"];
const BAD_EMAIL = "That doesn’t look like an email address.";

const leds = Array.from({ length: LED_COUNT }, (_, i) => {
  const led = document.createElement("span");
  led.className = "led";
  led.dataset.color = COLORS[i % COLORS.length];
  led.style.setProperty("--i", String(i));
  led.style.setProperty("--k", String(i % 4));
  bar.append(led);
  return led;
});

document.querySelectorAll(".garland").forEach((garland) => {
  for (let i = 0; i < 32; i++) {
    const bulb = document.createElement("span");
    bulb.className = "bulb";
    bulb.dataset.color = COLORS[i % COLORS.length];
    bulb.style.setProperty("--i", String(i));
    bulb.style.setProperty("--k", String(i % 4));
    garland.append(bulb);
  }
});

const CHASE_MS = 70;
const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
let litCount = 0;
let hotIndex = -1;
let chaseTimer = 0;

function stepChase() {
  if (hotIndex >= 0) leds[hotIndex].classList.remove("hot");
  hotIndex = (hotIndex + 1) % litCount;
  leds[hotIndex].classList.add("hot");
}

function chase() {
  clearInterval(chaseTimer);
  if (hotIndex >= 0) leds[hotIndex].classList.remove("hot");
  hotIndex = -1;
  const running = litCount > 1 && !motionQuery.matches;
  bar.classList.toggle("chasing", running);
  if (!running) return;
  stepChase();
  chaseTimer = setInterval(stepChase, CHASE_MS);
}
motionQuery.addEventListener("change", chase);

function render({ count, goal }) {
  const reached = count >= goal;
  countEl.textContent = count.toLocaleString();
  meterText.textContent = reached ? ` RSVPs. We hit ${goal.toLocaleString()}!` : ` of ${goal.toLocaleString()} RSVPs`;
  bar.setAttribute("aria-valuenow", String(Math.min(count, goal)));
  bar.setAttribute("aria-valuemax", String(goal));
  bar.setAttribute("aria-valuetext", `${count.toLocaleString()} of ${goal.toLocaleString()} RSVPs`);
  const lit = reached ? LED_COUNT : Math.min(LED_COUNT, Math.round((count / goal) * LED_COUNT));
  bar.style.setProperty("--lit", String(Math.max(1, lit)));
  leds.forEach((led, i) => led.classList.toggle("on", i < lit));
  litCount = lit;
  meter.dataset.state = reached ? "reached" : "ready";
}

function say(message, tone) {
  status.textContent = message;
  status.dataset.tone = tone;
}

async function loadCount() {
  try {
    const res = await fetch("/api/count");
    if (!res.ok) throw new Error();
    render(await res.json());
    chase();
  } catch {
    meter.dataset.state = "error";
    countEl.textContent = "";
    meterText.textContent = "The count isn’t loading right now, but RSVPs still work.";
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = emailInput.value.trim();
  if (!EMAIL_PATTERN.test(email)) {
    emailInput.setAttribute("aria-invalid", "true");
    say(email ? BAD_EMAIL : "Enter your email to RSVP.", "error");
    emailInput.focus();
    return;
  }
  emailInput.removeAttribute("aria-invalid");
  button.disabled = true;
  button.textContent = "Sending…";
  say("", "");

  try {
    const res = await fetch("/api/rsvp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, hp_x7: form.hp_x7.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "We couldn’t save your RSVP just now. Try again in a minute.");
    render(data);
    chase();
    say(data.already ? "You’re already on the list." : `You’re in! You’re #${data.count.toLocaleString()} toward ${data.goal.toLocaleString()}. We’ll email you when it unlocks.`, "ok");
    share.hidden = false;
    form.reset();
  } catch (err) {
    say(err.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "RSVP";
  }
});

emailInput.addEventListener("input", () => {
  if (emailInput.hasAttribute("aria-invalid")) {
    emailInput.removeAttribute("aria-invalid");
    say("", "");
  }
});

const canShare = typeof navigator.share === "function" && matchMedia("(pointer: coarse)").matches;
if (canShare) shareLabel.textContent = "Share";

shareButton.addEventListener("click", async () => {
  const url = location.origin + location.pathname;
  if (canShare) {
    try {
      await navigator.share({ title: document.title, url });
    } catch {}
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    shareLabel.textContent = "Copied!";
  } catch {
    shareText.textContent = `Copy this link: ${url}`;
  }
  setTimeout(() => {
    shareLabel.textContent = canShare ? "Share" : "Copy link";
  }, 2000);
});

const meterWhy = document.getElementById("meter-why");
meterWhy.addEventListener("click", () => meterWhy.toggleAttribute("data-open"));
document.addEventListener("click", (event) => {
  if (!meterWhy.contains(event.target)) meterWhy.removeAttribute("data-open");
});
meterWhy.addEventListener("keydown", (event) => {
  if (event.key === "Escape") meterWhy.removeAttribute("data-open");
});

const faqItems = document.querySelectorAll(".faq details");
faqItems.forEach((item) => {
  item.addEventListener("toggle", () => {
    if (!item.open) return;
    faqItems.forEach((other) => {
      if (other !== item) other.open = false;
    });
  });
});

const shapesTrack = document.getElementById("shapes-track");
if (shapesTrack && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  [...shapesTrack.children].forEach((img) => {
    const copy = img.cloneNode();
    copy.alt = "";
    copy.setAttribute("aria-hidden", "true");
    copy.loading = "eager";
    shapesTrack.append(copy);
  });
}

const heroVideo = document.getElementById("hero-video");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
function syncVideo() {
  if (reducedMotion.matches) heroVideo.pause();
  else heroVideo.play().catch(() => {});
}
reducedMotion.addEventListener("change", syncVideo);
syncVideo();

loadCount();
