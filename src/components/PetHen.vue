<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import HenCard from './HenCard.vue';
import HenPicture from './HenPicture.vue';
import { trackEvent } from '../firebase';
import { randomBreed } from '../henBreeds';
import { randomHenName } from '../henNames';
import { CAME_FOR_HER, HEN_KEY, isHenPage } from '../composables/useLazyHen';
import { cluck } from '../composables/useCluck';
import { prefersStillness, usePetHen } from '../composables/usePetHen';

// The hen out on the page: her walks, her button in the top bar, and getting in and out of her card.

const APPEARS_AFTER = 20_000;
const TRY_AGAIN_AFTER = 5_000;
// A visiting hen walks by once per visit. One who's been kept comes back around.
const COMES_BACK_AFTER = 3 * 60_000;
const STROLLED_KEY = 'pet-hen-strolled'; // in sessionStorage: when she last walked

const route = useRoute();
const { hen, shooed, roosting, cardOpen, present, lost, onAccount, signedOut, catchUp, start, openCard } = usePetHen();
const onHenPage = computed(() => present.value && isHenPage(route.name));

// Whoever wanders in, until someone keeps her.
const visitor = ref(randomBreed());
const suggestedName = randomHenName();
const breedId = computed(() => hen.value?.breed ?? visitor.value);

// --- The stroll along the bottom of the page ---
const strolling = ref(false);
const leftward = ref(false);
const pecking = ref(false);
const startled = ref(false);
const overControl = ref(false);
const walker = ref<HTMLElement | null>(null);
let appearTimer: ReturnType<typeof setTimeout> | undefined;
let startleTimer: ReturnType<typeof setTimeout> | undefined;
let lookTimer: ReturnType<typeof setInterval> | undefined;

const lastStroll = (): number | null => {
  try {
    const at = sessionStorage.getItem(STROLLED_KEY);
    return at === null ? null : Number(at);
  } catch { return null; }
};
const noteStroll = () => {
  try { sessionStorage.setItem(STROLLED_KEY, String(Date.now())); } catch { /* she may come round again */ }
};

// Not while they're typing, in a dialog, in the menu or in another tab.
const isBusy = () =>
  document.hidden
  || cardOpen.value
  || document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')
  || document.querySelector('.modal.show, [aria-modal="true"]') !== null;

const waitToStroll = (delay: number) => {
  clearTimeout(appearTimer);
  if (strolling.value || shooed.value || !onHenPage.value || prefersStillness()) return;
  const last = lastStroll();
  if (last !== null && !hen.value) return;
  const resting = last === null ? 0 : last + COMES_BACK_AFTER - Date.now();
  appearTimer = setTimeout(() => {
    // Things may have changed since this was set: she could be out already, or on the roost.
    if (strolling.value || flyer.value || shooed.value || !onHenPage.value) return;
    if (isBusy()) return waitToStroll(TRY_AGAIN_AFTER);
    trackEvent('hen_walked', { kept: hen.value !== null });
    startStroll(Math.random() < 0.5);
  }, Math.max(delay, resting));
};

const startStroll = (goLeft: boolean) => {
  clearTimeout(appearTimer);
  clearInterval(lookTimer);
  noteStroll();
  leftward.value = goLeft;
  strolling.value = true;
  lookTimer = setInterval(lookDown, 150);
};

const endStroll = () => {
  clearInterval(lookTimer);
  clearTimeout(startleTimer);
  strolling.value = pecking.value = startled.value = overControl.value = false;
  leaving.value = null;
};

const walkedOff = () => {
  endStroll();
  noteStroll();
  waitToStroll(APPEARS_AFTER);
};

// Passing over a button or link, she lets taps through to it. Whole cards are links too, but she's
// small enough next to those that catching a tap doesn't get in the way.
const CONTROLS = 'a, button, input, select, textarea, label, summary, [role="button"]';
const SMALL = 90;
const lookDown = () => {
  const el = walker.value;
  if (!el) return;
  const box = el.getBoundingClientRect();
  const parts = [0.1, 0.5, 0.9];
  overControl.value = parts.some(across => parts.some(down =>
    document.elementsFromPoint(box.left + box.width * across, box.top + box.height * down).some(under => {
      const control = under.closest(CONTROLS);
      return control !== null && !el.contains(control) && control.getBoundingClientRect().height < SMALL;
    })
  ));
  if (leaving.value) return;
  // She stops for a peck halfway, to match the pause in the stroll animation.
  const progress = (box.left + box.width / 2) / window.innerWidth;
  pecking.value = Math.abs(progress - 0.5) < 0.02;
};

const openFrom = (from: 'walk' | 'top_bar' | 'footer' | 'login') => {
  trackEvent('hen_card_opened', { from, kept: hen.value !== null, saved: onAccount.value });
  openCard();
};

const tapHen = () => {
  if (startled.value) return;
  startled.value = true;
  cluck();
  trackEvent('hen_tapped');
  startleTimer = setTimeout(() => {
    const from = walker.value?.getBoundingClientRect();
    const mirrored = leftward.value;
    endStroll();
    openFrom('walk');
    if (from) flyIn(from, mirrored);
  }, 900);
};

// --- Getting between the page and her card ---
// She flies up from where she was tapped and hops back down when it closes, so it's clearly the same
// hen. The one in the card stays hidden while she's in the air.
interface Spot { left: number; top: number; width: number }
const flyer = ref<{ mirrored: boolean; leaving: boolean } | null>(null);
const flyerEl = ref<HTMLElement | null>(null);
const card = ref<InstanceType<typeof HenCard> | null>(null);
let flights = 0;

const cancelFlight = () => {
  flights++;
  flyer.value = null;
};

const fly = (from: Spot, to: Spot, landed: () => void) => {
  const flight = ++flights;
  const land = () => {
    if (flight !== flights) return;
    flyer.value = null;
    landed();
  };
  const el = flyerEl.value;
  if (!el?.animate) return land();
  const width = Math.max(from.width, to.width);
  const at = (left: number, top: number, size: number) => `translate(${left}px, ${top}px) scale(${size / width})`;
  el.style.width = `${width}px`;
  el.animate([
    { transform: at(from.left, from.top, from.width), easing: 'ease-out' },
    { transform: at((from.left + to.left) / 2, Math.min(from.top, to.top) - 50, (from.width + to.width) / 2), easing: 'ease-in' },
    { transform: at(to.left, to.top, to.width) },
  ], { duration: 750, fill: 'both' }).onfinish = land;
};

const flyIn = async (from: Spot, mirrored: boolean) => {
  flyer.value = { mirrored, leaving: false };
  await nextTick();
  const box = card.value?.root;
  const spot = card.value?.portrait;
  const yard = spot?.parentElement;
  if (!box || !spot || !yard) return cancelFlight();
  // Offsets rather than its position on screen, because the card is still sliding in.
  fly(from, {
    left: box.offsetLeft + yard.offsetLeft + spot.offsetLeft,
    top: box.offsetTop + yard.offsetTop + spot.offsetTop,
    width: spot.offsetWidth,
  }, () => {});
};

// Down to the bottom of the page, then off the far side. A hen who's been shooed leaves in a hurry.
const WALKER = { width: 60, height: 55, bottom: 2 }; // matches .hen-walker
const leaving = ref<Record<string, string> | null>(null);

const hopDown = async (hurry: boolean) => {
  const spot = card.value?.portrait;
  if (!spot) return;
  const from = spot.getBoundingClientRect();
  spot.style.visibility = 'hidden'; // the card takes a moment to fade
  const left = from.left + (from.width - WALKER.width) / 2;
  const goLeft = left + WALKER.width / 2 > window.innerWidth / 2;
  const to = goLeft ? -WALKER.width - 10 : window.innerWidth + 10;
  flyer.value = { mirrored: goLeft, leaving: true };
  await nextTick();
  const ground = window.innerHeight - WALKER.bottom - WALKER.height;
  fly(from, { left, top: ground, width: WALKER.width }, () => {
    // The pace of her usual walk, which crosses the whole page in 9 seconds.
    const seconds = Math.abs(to - left) / (window.innerWidth + 80) * 9 / (hurry ? 3 : 1);
    leaving.value = { '--from': `${left}px`, '--to': `${to}px`, '--time': `${seconds.toFixed(2)}s` };
    startStroll(goLeft);
  });
};

// The name as well: until the first page opens, the path is already "/", so opening the home page
// wouldn't count as a change.
watch([() => route.name, () => route.path, present], () => {
  if (!onHenPage.value) {
    endStroll();
    cancelFlight();
    cardOpen.value = false;
  }
  waitToStroll(APPEARS_AFTER);
});

let returnFocusTo: HTMLElement | null = null;
watch(cardOpen, (open) => {
  if (open) {
    // Opened from the top bar while she's out walking: call her in.
    const from = strolling.value ? walker.value?.getBoundingClientRect() : undefined;
    const mirrored = leftward.value;
    endStroll();
    if (flyer.value?.leaving) cancelFlight();
    if (from) flyIn(from, mirrored);
    returnFocusTo = document.activeElement as HTMLElement | null;
  } else {
    cancelFlight();
    returnFocusTo?.focus?.({ preventScroll: true });
    returnFocusTo = null;
    // On the roost she stays put. This runs before the card goes, so she can start from where she is.
    if (onHenPage.value && !roosting.value && !prefersStillness()) hopDown(shooed.value);
    else waitToStroll(APPEARS_AFTER);
  }
});

// Back from logging in on her card: pick up where they left off.
watch([present, signedOut], () => {
  if (!present.value || signedOut.value) return;
  try {
    if (sessionStorage.getItem(CAME_FOR_HER) === null) return;
    sessionStorage.removeItem(CAME_FOR_HER);
  } catch { return; }
  if (onHenPage.value && hen.value) openFrom('login');
});

const reloadPage = () => window.location.reload();

const onStorage = (e: StorageEvent) => { if (e.key === HEN_KEY) catchUp(); };

// Her buttons outside the card, in the places App.vue keeps for them.
const navSpot = ref<HTMLElement | null>(null);
const footerSpot = ref<HTMLElement | null>(null);

onMounted(() => {
  navSpot.value = document.getElementById('hen-nav');
  footerSpot.value = document.getElementById('hen-footer');
  window.addEventListener('storage', onStorage);
  start();
  waitToStroll(APPEARS_AFTER);
});

onUnmounted(() => {
  window.removeEventListener('storage', onStorage);
  endStroll();
  cancelFlight();
  clearTimeout(appearTimer);
});
</script>

<template>
  <div class="d-print-none">
    <Teleport v-if="navSpot && hen && onHenPage" :to="navSpot">
      <button
        type="button" class="hen-nav me-2 me-lg-0 ms-lg-2" :class="{ night: roosting }"
        :aria-label="`Visit ${hen.name}`" :title="`Visit ${hen.name}`" @click="openFrom('top_bar')"
      >
        <HenPicture :breed="hen.breed" :doing="roosting ? 'sleep' : 'idle'" />
      </button>
    </Teleport>
    <!-- She's on their account, but it wouldn't load. Better to say so than to show a different hen. -->
    <Teleport v-if="navSpot && lost && isHenPage(route.name)" :to="navSpot">
      <button
        type="button" class="hen-nav me-2 me-lg-0 ms-lg-2"
        aria-label="Your hen is out of sight. Reload to look again" title="She's out of sight. Reload to look again" @click="reloadPage"
      >
        <i class="bi bi-arrow-clockwise" aria-hidden="true"></i>
      </button>
    </Teleport>
    <Teleport v-if="footerSpot && !hen && onHenPage" :to="footerSpot">
      <button type="button" class="btn btn-link btn-sm text-light p-0 mt-2" @click="openFrom('footer')">Meet the hen</button>
    </Teleport>

    <!-- Keyboard and screen reader users have the link in the footer, which doesn't walk away. -->
    <div v-if="strolling" class="hen-path" aria-hidden="true">
      <div
        ref="walker"
        :style="leaving"
        class="hen-walker"
        :class="{ leftward, startled, 'over-control': overControl, leaving }"
        @animationend.self="walkedOff"
        @click="tapHen"
      >
        <span v-if="startled" class="hen-bubble">BAWK!</span>
        <div :class="{ 'hen-mirrored': leftward }">
          <HenPicture :breed="breedId" :doing="startled ? 'flap' : pecking ? 'peck' : 'walk'" />
        </div>
      </div>
    </div>

    <div v-if="flyer" ref="flyerEl" class="hen-flyer" aria-hidden="true">
      <div :class="{ 'hen-mirrored': flyer.mirrored }"><HenPicture :breed="breedId" doing="flap" /></div>
    </div>

    <Transition name="hen-card">
      <HenCard v-if="cardOpen && onHenPage" ref="card" v-model:visitor="visitor" :suggested-name="suggestedName" :away="flyer !== null" />
    </Transition>
  </div>
</template>

<style scoped>
.hen-nav {
  display: block;
  width: 42px;
  height: 42px;
  padding: 5px;
  border: 1px solid #dee2e6;
  border-radius: 50%;
  background: #dbeafe;
}
.hen-nav.night { background: #1e2a52; }
.hen-nav:hover { border-color: var(--primary-color); }
/* Just wide enough for the full menu: take as little of it as possible. */
@media (min-width: 992px) and (max-width: 1199.98px) {
  .hen-nav { width: 34px; height: 34px; padding: 3px; }
}
/* On the narrowest phones, leave room for the menu button. */
@media (max-width: 359.98px) {
  .hen-nav { width: 34px; height: 34px; padding: 3px; margin-right: 4px !important; }
  :global(.navbar-brand) { margin-right: 0.5rem; }
}

/* Under the mobile menu (1040) and dialogs (1055). */
.hen-path {
  position: fixed;
  inset: auto 0 0 0;
  height: 130px;
  overflow: hidden;
  pointer-events: none;
  z-index: 1030;
}
.hen-walker {
  position: absolute;
  bottom: 2px;
  left: 0;
  width: 60px;
  pointer-events: auto;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  animation: stroll 11s linear forwards;
}
.hen-walker.leftward { animation-direction: reverse; }
.hen-walker.leaving { animation: leave var(--time) linear forwards; }
.hen-walker.startled { animation-play-state: paused; }
.hen-walker.over-control { pointer-events: none; }
.hen-mirrored { transform: scaleX(-1); }

.hen-bubble {
  position: absolute;
  bottom: calc(100% + 16px);
  left: 50%;
  transform: translateX(-50%);
  padding: 0.1rem 0.5rem;
  border: 2px solid var(--text-dark);
  border-radius: 999px;
  background: #fff;
  font-size: 0.8rem;
  font-weight: 800;
}

@keyframes stroll {
  0% { transform: translateX(-70px); }
  42%, 58% { transform: translateX(calc(50vw - 30px)); }
  100% { transform: translateX(calc(100vw + 10px)); }
}

.hen-flyer {
  position: fixed;
  top: 0;
  left: 0;
  transform-origin: 0 0;
  pointer-events: none;
  z-index: 1036;
}
@keyframes leave { from { transform: translateX(var(--from)); } to { transform: translateX(var(--to)); } }
</style>
