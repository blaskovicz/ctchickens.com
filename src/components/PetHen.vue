<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import HenPicture, { type HenAct } from './HenPicture.vue';
import { trackEvent } from '../firebase';
import { breedOf, nextBreed, randomBreed, withArticle } from '../henBreeds';
import { HEN_KEY, isHenPage } from '../composables/useLazyHen';
import { cluck } from '../composables/useCluck';
import {
  CARTON_SIZE, DEFAULT_NAME, MAX_NAME_LENGTH, NEEDS,
  currentCarton, inCarton, inGrass, isContent, moodOf, needLevel, nextTitle, readyIn, shortWait, titleFor, usePetHen,
  type Need,
} from '../composables/usePetHen';

const APPEARS_AFTER = 20_000;
const TRY_AGAIN_AFTER = 5_000;
// A visiting hen walks by once per visit. One who's been kept comes back around.
const COMES_BACK_AFTER = 3 * 60_000;
const STROLLED_KEY = 'pet-hen-strolled'; // in sessionStorage: when she last walked

const route = useRoute();
const { hen, shooed, cardOpen, outdated, refresh, openCard, adopt, care, collect, setShooed } = usePetHen();
const onHenPage = computed(() => !outdated.value && isHenPage(route.name));

// Whoever wanders in, until someone keeps her.
const visitor = ref(randomBreed());
const breedId = computed(() => hen.value?.breed ?? visitor.value);
const breed = computed(() => breedOf(breedId.value));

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
const prefersStillness = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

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

const openFrom = (from: 'walk' | 'top_bar' | 'footer') => {
  trackEvent('hen_card_opened', { from, kept: hen.value !== null });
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
const portrait = ref<HTMLElement | null>(null);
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
  const spot = portrait.value;
  const yard = spot?.parentElement;
  if (!spot || !yard || !card.value) return cancelFlight();
  // Offsets rather than its position on screen, because the card is still sliding in.
  fly(from, {
    left: card.value.offsetLeft + yard.offsetLeft + spot.offsetLeft,
    top: card.value.offsetTop + yard.offsetTop + spot.offsetTop,
    width: spot.offsetWidth,
  }, () => {});
};

// Down to the bottom of the page, then off the far side. A hen who's been shooed leaves in a hurry.
const WALKER = { width: 60, height: 55, bottom: 2 }; // matches .hen-walker
const leaving = ref<Record<string, string> | null>(null);

const hopDown = async (hurry: boolean) => {
  const spot = portrait.value;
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
watch([() => route.name, () => route.path, outdated], () => {
  if (!onHenPage.value) {
    endStroll();
    cancelFlight();
    cardOpen.value = false;
  }
  waitToStroll(APPEARS_AFTER);
});

// --- Her card ---
const card = ref<HTMLElement | null>(null);
const nameInput = ref('');
const news = ref('');
const act = ref<HenAct>('idle');
const actCount = ref(0); // redraws her, so doing the same thing twice starts over
const now = ref(Date.now());
let returnFocusTo: HTMLElement | null = null;
let actTimer: ReturnType<typeof setTimeout> | undefined;
let clock: ReturnType<typeof setInterval> | undefined;

const CARE: Record<Need, { label: string; action: string; icon: string; act: HenAct; thanks: string; enough?: string }> = {
  food: { label: 'Food', action: 'Feed', icon: 'bi-basket2-fill', act: 'eat', thanks: 'Gone in four seconds.', enough: "She's stuffed. Her crop is the size of a tennis ball." },
  water: { label: 'Water', action: 'Water', icon: 'bi-droplet-fill', act: 'drink', thanks: 'She drank some and spilled the rest.', enough: "She's had plenty. She's just standing in it now." },
  love: { label: 'Love', action: 'Pet', icon: 'bi-heart-fill', act: 'ruffle', thanks: 'She closed her eyes. High praise.' },
};

const carton = computed(() => (hen.value ? currentCarton(inCarton(hen.value)) : []));
const grass = computed(() => (hen.value ? inGrass(hen.value) : []));
const eggCount = computed(() => hen.value?.collected ?? 0);
const cartonLabel = computed(() => {
  const full = Math.floor(eggCount.value / CARTON_SIZE);
  const eggs = `${eggCount.value} egg${eggCount.value === 1 ? '' : 's'}`;
  return full ? `${eggs}, ${full} full carton${full === 1 ? '' : 's'}` : eggs;
});
const percent = (need: Need) => (hen.value ? Math.round(needLevel(hen.value, need, now.value) * 100) : 0);

// While her card is open she does something every few seconds, then stands around in between.
// Mostly foraging.
const OWN_IDEAS: HenAct[] = ['scratch', 'scratch', 'peck', 'peck', 'look', 'ruffle', 'flap'];
const FINDS = [
  "found a bug. It's gone now.", 'found a worm and told no one.', 'dug a hole. For reasons.',
  'found a shiny rock. She ate it.', 'lost an argument with a moth.', 'found the good dirt.',
];
const FINDS_SOMETHING = 0.3; // of the times she scratches or pecks
const ACT_LASTS = 1_800;
const MEAL_LASTS = 3_000; // matches the animations in HenPicture
let lastIdea: HenAct = 'idle';

// On the roost it's night: she sleeps until bothered, then goes back to it.
const roosting = computed(() => hen.value !== null && shooed.value);
const perched = computed(() => roosting.value && act.value !== 'eat' && act.value !== 'drink');
const notice = () => doSomething(roosting.value ? 'peek' : 'look');

// What she needs, or else what she's up to. What just happened (news) goes ahead of this.
const find = ref('');
const pastime = computed(() => {
  if (!hen.value) return '';
  if (grass.value.length) return "There's an egg in the grass for you.";
  if (!isContent(hen.value, now.value)) return moodOf(hen.value, now.value);
  if (roosting.value) return `${hen.value.name} is asleep. Mostly.`;
  return `${hen.value.name} ${find.value || 'is out looking for bugs.'}`;
});
let newsTimer: ReturnType<typeof setTimeout> | undefined;
watch(news, () => {
  clearTimeout(newsTimer);
  if (news.value) newsTimer = setTimeout(() => { news.value = ''; }, 8_000);
});

const doSomething = (what: HenAct, next: () => void = standAround) => {
  clearTimeout(actTimer);
  act.value = what;
  actCount.value++;
  actTimer = setTimeout(next, what === 'eat' || what === 'drink' ? MEAL_LASTS : ACT_LASTS);
};
const ownIdea = () => {
  const ideas = OWN_IDEAS.filter(idea => idea !== lastIdea);
  lastIdea = ideas[Math.floor(Math.random() * ideas.length)]!;
  if ((lastIdea === 'scratch' || lastIdea === 'peck') && Math.random() < FINDS_SOMETHING) {
    const finds = FINDS.filter(line => line !== find.value);
    find.value = finds[Math.floor(Math.random() * finds.length)]!;
  }
  doSomething(lastIdea);
};
const standAround = () => {
  clearTimeout(actTimer);
  act.value = roosting.value ? 'sleep' : 'idle';
  if (cardOpen.value && !roosting.value && !prefersStillness()) actTimer = setTimeout(ownIdea, 1_500 + Math.random() * 2_500);
};

const keepHer = () => {
  adopt(nameInput.value, visitor.value);
  trackEvent('hen_adopted', { breed: visitor.value });
  news.value = `${hen.value?.name} lives at the top of the page now. She could eat.`;
  now.value = Date.now();
  doSomething('flap');
  // The button that had focus is gone now.
  nextTick(() => card.value?.focus());
};

// She can be petted over and over. Keep at it without a break and she makes a scene, then wants more.
const PET_REMARKS = [
  CARE.love.thanks, 'She leans into it.', 'She makes a tiny purring noise. Chickens do that.',
  'A little to the left.', 'She fluffs up to twice her size.', 'She pretends not to like it.',
  'You found the good spot behind the comb.',
];
const SLEEPY_REMARKS = [
  'She opens one eye. Oh. You.', 'She grumbles and tucks back in.', 'A very quiet "bok".',
  'She leans on you, asleep.', 'Shhh.',
];
const PETS_IN_A_ROW = 8;
const A_BREAK = 4_000;
let pets = 0;
let lastPet = 0;
const hearts = ref(0);

const reactToPetting = () => {
  pets = Date.now() - lastPet < A_BREAK ? pets + 1 : 1;
  lastPet = Date.now();
  if (pets >= PETS_IN_A_ROW) {
    pets = 0;
    news.value = roosting.value ? 'BAWK! It is BEDTIME!' : 'BAWK! Too much! ...okay, keep going.';
    cluck();
    doSomething('flap');
    return;
  }
  hearts.value++;
  const remarks = (roosting.value ? SLEEPY_REMARKS : PET_REMARKS).filter(remark => remark !== news.value);
  news.value = remarks[Math.floor(Math.random() * remarks.length)]!;
  doSomething(roosting.value ? 'peek' : 'ruffle');
};

const wait = (need: Need) => (hen.value ? readyIn(hen.value, need, now.value) : 0);

const lookAfter = (need: Need) => {
  refresh();
  now.value = Date.now();
  if (wait(need) > 0) {
    news.value = roosting.value ? "She's asleep, and she's had plenty." : CARE[need].enough ?? '';
    notice();
    return;
  }
  const egg = care(need);
  if (egg) {
    news.value = egg === 'gold' ? 'She laid a GOLD egg! Grab it before she notices.' : `She laid a ${egg} egg! Tap it to collect it.`;
    trackEvent('hen_egg', { color: egg, total: hen.value?.eggs.length });
    cluck();
    doSomething(CARE[need].act, () => doSomething('flap'));
  } else if (need === 'love') {
    reactToPetting();
  } else {
    news.value = CARE[need].thanks;
    doSomething(CARE[need].act);
  }
};

const pickUp = () => {
  const title = titleFor(eggCount.value);
  const egg = collect();
  if (!egg) return;
  const newTitle = titleFor(eggCount.value);
  news.value = newTitle !== title
    ? `You're now: ${newTitle}!`
    : egg === 'gold' ? 'Gold! Into the carton, very carefully.' : 'Into the carton it goes. Still warm.';
  // The egg that had focus is gone now.
  nextTick(() => card.value?.focus({ preventScroll: true }));
};

const EGG_REMARKS = [
  'Gently!', 'Still good.', 'You hold it up to the light. Yep, egg.', 'She is watching you do that.',
  'It rolls. She gasps.', 'A very egg-shaped egg.', 'You put it back exactly how it was. Mostly.',
];
const GOLD_REMARKS = [
  'Solid gold? Gold-ish. Do not bite it.', 'You can see your face in it.', 'She would like some credit for this one.',
];
const poke = (egg: string, event: MouseEvent) => {
  // Nothing about what she's doing while she's asleep.
  const remarks = (egg === 'gold' ? GOLD_REMARKS : EGG_REMARKS)
    .filter(remark => remark !== news.value && !(roosting.value && /\bshe\b/i.test(remark)));
  news.value = remarks[Math.floor(Math.random() * remarks.length)]!;
  notice();
  if (prefersStillness()) return;
  (event.currentTarget as HTMLElement).firstElementChild?.animate?.(
    [0, -22, 18, -12, 8, 0].map(turn => ({ transform: `rotate(${turn}deg)` })),
    { duration: 600, easing: 'ease-in-out' },
  );
};

const shoo = () => {
  setShooed(true);
  clearTimeout(appearTimer);
  cardOpen.value = false;
  trackEvent('hen_shooed');
};

const toggleWandering = () => {
  if (!shooed.value) {
    setShooed(true);
    trackEvent('hen_roosted');
    news.value = "She's on the roost until you let her out. Visit her at the top of the page.";
    doSomething('flap');
    return;
  }
  setShooed(false);
  news.value = 'Ready when you are. Close this and out she goes!';
  doSomething('flap');
};

watch(cardOpen, async (open) => {
  clearInterval(clock);
  if (open) {
    // Opened from the top bar while she's out walking: call her in.
    const from = strolling.value ? walker.value?.getBoundingClientRect() : undefined;
    const mirrored = leftward.value;
    endStroll();
    if (flyer.value?.leaving) cancelFlight();
    news.value = '';
    now.value = Date.now();
    if (from) flyIn(from, mirrored);
    hearts.value = 0;
    find.value = '';
    standAround();
    clock = setInterval(() => { now.value = Date.now(); }, 60_000);
    returnFocusTo = document.activeElement as HTMLElement | null;
    await nextTick();
    card.value?.focus();
  } else {
    clearTimeout(actTimer);
    cancelFlight();
    returnFocusTo?.focus?.({ preventScroll: true });
    returnFocusTo = null;
    // On the roost she stays put. This runs before the card goes, so she can start from where she is.
    const roosting = shooed.value && hen.value;
    if (onHenPage.value && !roosting && !prefersStillness()) hopDown(shooed.value);
    else waitToStroll(APPEARS_AFTER);
  }
});

const onStorage = (e: StorageEvent) => { if (e.key === HEN_KEY) refresh(); };

// Her buttons outside the card, in the places App.vue keeps for them.
const navSpot = ref<HTMLElement | null>(null);
const footerSpot = ref<HTMLElement | null>(null);

onMounted(() => {
  navSpot.value = document.getElementById('hen-nav');
  footerSpot.value = document.getElementById('hen-footer');
  window.addEventListener('storage', onStorage);
  waitToStroll(APPEARS_AFTER);
});

onUnmounted(() => {
  window.removeEventListener('storage', onStorage);
  endStroll();
  cancelFlight();
  clearTimeout(appearTimer);
  clearTimeout(actTimer);
  clearTimeout(newsTimer);
  clearInterval(clock);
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
      <section
        v-if="cardOpen && onHenPage"
        ref="card"
        class="hen-card"
        role="dialog"
        :aria-label="hen ? hen.name : 'A hen'"
        tabindex="-1"
        @keydown.esc="cardOpen = false"
      >
        <button type="button" class="btn-close hen-close" :class="{ 'btn-close-white': roosting }" aria-label="Close" @click="cardOpen = false"></button>

        <div class="hen-yard" :class="{ night: roosting }">
          <i class="hen-moon bi bi-moon-fill" aria-hidden="true"></i>
          <span class="hen-perch"></span>
          <span v-if="act === 'sleep'" class="hen-zs" aria-hidden="true"><i>z</i><i>z</i><i>z</i></span>
          <i v-if="hearts" :key="hearts" class="hen-heart bi bi-heart-fill" aria-hidden="true"></i>
          <div ref="portrait" class="hen-portrait" :class="{ away: flyer, perched }" @click="hen ? lookAfter('love') : ownIdea()"><HenPicture :key="actCount" :breed="breedId" :doing="act" /></div>
          <button
            v-if="grass.length" :key="grass.length" type="button" class="hen-laid"
            :aria-label="`Collect the ${grass[0]} egg`" @click="pickUp"
          >
            <span class="hen-egg" :class="`hen-egg-${grass[0]}`"></span>
          </button>
        </div>

        <form v-if="!hen" class="p-3" @submit.prevent="keepHer">
          <h2 class="h5 fw-bold mb-1">{{ withArticle(breed.name) }} has wandered in</h2>
          <p class="small mb-2">
            {{ breed.about }}
            <button type="button" class="btn btn-link btn-sm p-0 align-baseline" @click="visitor = nextBreed(visitor)">Try another breed</button>
          </p>
          <p class="small text-muted mb-3">
            Look after her and she'll lay you an egg a day. She never gets sick and she doesn't hold grudges. Much.
          </p>
          <label for="hen-name" class="form-label small fw-semibold mb-1">What's her name?</label>
          <input
            id="hen-name" v-model="nameInput" type="text" class="form-control mb-3"
            :maxlength="MAX_NAME_LENGTH" :placeholder="DEFAULT_NAME" autocomplete="off"
          >
          <div class="d-flex gap-2">
            <button type="submit" class="btn btn-primary flex-grow-1">Keep her</button>
            <button v-if="!shooed" type="button" class="btn btn-outline-secondary" @click="shoo">Shoo</button>
          </div>
        </form>

        <div v-else class="p-3">
          <h2 class="h5 fw-bold mb-0 text-break">{{ hen.name }}</h2>
          <p class="small text-muted mb-2">{{ breed.name }}</p>
          <!-- Only what someone just did is read aloud, not everything she gets up to. -->
          <p class="hen-news small mb-3"><span aria-live="polite">{{ news }}</span><span v-if="!news">{{ pastime }}</span></p>

          <div class="hen-needs mb-3">
            <div v-for="need in NEEDS" :key="need">
              <div
                class="hen-meter" role="meter" :aria-label="CARE[need].label"
                aria-valuemin="0" aria-valuemax="100" :aria-valuenow="percent(need)"
              >
                <span :class="`hen-meter-${need}`" :style="{ width: `${percent(need)}%` }"></span>
              </div>
              <!-- Still tappable while she's had enough, so she can say so. -->
              <button
                type="button"
                class="btn btn-sm w-100"
                :class="wait(need) ? 'btn-light text-muted' : 'btn-outline-primary'"
                :aria-label="wait(need) ? `${CARE[need].action}, ready in ${shortWait(wait(need))}` : undefined"
                @click="lookAfter(need)"
              >
                <i class="bi me-1" :class="CARE[need].icon" aria-hidden="true"></i>{{ wait(need) ? shortWait(wait(need)) : CARE[need].action }}
              </button>
            </div>
          </div>

          <p class="small mb-2">
            <strong>{{ titleFor(eggCount) }}</strong>
            <span v-if="nextTitle(eggCount)" class="d-block text-muted">{{ nextTitle(eggCount) }}</span>
          </p>
          <div class="hen-carton" role="group" :aria-label="`Egg carton: ${cartonLabel}`">
            <span v-for="slot in CARTON_SIZE" :key="slot" class="hen-cup">
              <button
                v-if="carton[slot - 1]" type="button" class="hen-held"
                :aria-label="`${carton[slot - 1]} egg`" @click="poke(carton[slot - 1]!, $event)"
              >
                <span class="hen-egg" :class="`hen-egg-${carton[slot - 1]}`"></span>
              </button>
            </span>
          </div>

          <p class="small text-muted mt-2 mb-2">{{ cartonLabel }}</p>
          <button type="button" class="btn btn-sm btn-outline-secondary w-100" @click="toggleWandering">
            <i class="bi me-1" :class="shooed ? 'bi-sun' : 'bi-moon-stars'" aria-hidden="true"></i>{{ shooed ? 'Time to free range' : 'Time to roost for the night' }}
          </button>
        </div>
      </section>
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
.hen-portrait.away { visibility: hidden; }

@keyframes leave { from { transform: translateX(var(--from)); } to { transform: translateX(var(--to)); } }

.hen-card {
  position: fixed;
  right: 12px;
  bottom: 12px;
  width: 310px;
  max-width: calc(100vw - 24px);
  max-height: calc(100vh - 24px);
  max-height: calc(100dvh - 24px);
  overflow-y: auto;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.3);
  z-index: 1035;
}
.hen-card:focus { outline: none; }
.hen-close { position: absolute; top: 10px; right: 10px; z-index: 1; }

.hen-yard {
  position: relative;
  display: flex;
  justify-content: center;
  padding-top: 26px;
  background: linear-gradient(#dbeafe 0 80%, #86b05a 80%);
}
/* Night is a layer that fades in over the day. */
.hen-yard::before {
  content: '';
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 78% 22%, #fff 0 1px, transparent 2px),
    radial-gradient(circle at 66% 48%, #cbd5e1 0 1px, transparent 2px),
    radial-gradient(circle at 30% 14%, #fff 0 1px, transparent 2px),
    radial-gradient(circle at 8% 56%, #cbd5e1 0 1px, transparent 2px),
    linear-gradient(#16213f 0 80%, #2b4231 80%);
  opacity: 0;
  transition: opacity 0.9s ease;
}
.hen-yard.night::before { opacity: 1; }
.hen-moon {
  position: absolute;
  top: 14px;
  left: 20px;
  color: #fde68a;
  font-size: 1.3rem;
  line-height: 1;
  opacity: 0;
  transform: translateY(26px);
  transition: opacity 0.9s ease, transform 0.9s ease;
}
.hen-perch {
  position: absolute;
  bottom: 21px;
  left: 18%;
  right: 18%;
  height: 8px;
  border-radius: 4px;
  background: linear-gradient(#9a6b3f, #6b4423);
  opacity: 0;
  transition: opacity 0.5s ease;
}
.night .hen-moon, .night .hen-perch { opacity: 1; transform: none; }
.hen-zs i {
  position: absolute;
  top: 40px;
  left: calc(50% + 52px);
  color: #e2e8f0;
  font-weight: 700;
  opacity: 0;
  animation: doze 3.6s ease-out infinite;
}
.hen-zs i:nth-child(2) { animation-delay: 1.2s; }
.hen-zs i:nth-child(3) { animation-delay: 2.4s; }
@keyframes doze {
  0% { transform: none; opacity: 0; }
  25% { opacity: 0.9; }
  100% { transform: translate(16px, -32px) scale(1.5); opacity: 0; }
}
.hen-portrait { position: relative; cursor: pointer; width: 104px; margin-bottom: 6px; transition: transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1); }
.hen-portrait.perched { transform: translateY(-18px); }

.hen-news { min-height: 1.5em; font-weight: 600; }
.hen-needs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.hen-meter { height: 7px; margin-bottom: 6px; border-radius: 99px; background: #e5e7eb; overflow: hidden; }
.hen-meter span { display: block; height: 100%; border-radius: 99px; transition: width 0.5s ease; }
.hen-meter-food { background: #d97706; }
.hen-meter-water { background: #0284c7; }
.hen-meter-love { background: #dc2626; }

.hen-carton {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 5px;
  padding: 8px;
  border-radius: 10px;
  background: #b9b3a6;
}
.hen-cup {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 1;
  border-radius: 50%;
  background: #989184;
}
.hen-held, .hen-laid {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: none;
  -webkit-tap-highlight-color: transparent;
}
.hen-heart {
  position: absolute;
  top: 34px;
  left: 50%;
  color: #e11d48;
  pointer-events: none;
  animation: float 1.1s ease-out both;
}
@keyframes float {
  from { transform: translate(-50%, 0) scale(0.5); opacity: 1; }
  to { transform: translate(-50%, -32px) scale(1.5); opacity: 0; }
}
.hen-held { width: 100%; height: 100%; border-radius: 50%; }
/* Bigger than the egg, to be easy to tap. */
.hen-laid { position: absolute; left: 38px; bottom: 0; width: 48px; height: 48px; animation: nudge 1.6s ease-in-out 1s infinite; }
.hen-laid .hen-egg { width: 23px; height: 30px; }
@keyframes nudge { 0%, 60%, 100% { transform: none; } 70%, 90% { transform: rotate(-9deg); } 80% { transform: rotate(9deg); } }
.hen-egg {
  width: 62%;
  height: 82%;
  border-radius: 50% 50% 50% 50% / 60% 60% 40% 40%;
  box-shadow: inset -3px -4px 5px rgba(0, 0, 0, 0.18);
  animation: lay 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
  background: #d9a273; /* brown, and any color this version doesn't know */
}
.hen-egg-tan { background: #ecc9a3; }
.hen-egg-white { background: #fbfaf6; }
.hen-egg-cream { background: #f3e6cb; }
.hen-egg-blue { background: #a9d3e6; }
.hen-egg-green { background: #b5cf9f; }
.hen-egg-gold { background: linear-gradient(135deg, #fff3b0, #f5b301 60%); }
@keyframes lay { from { transform: translateY(-18px) scale(0.3); } }

.hen-card-enter-active, .hen-card-leave-active { transition: transform 0.25s ease, opacity 0.25s ease; }
.hen-card-enter-from, .hen-card-leave-to { transform: translateY(24px); opacity: 0; }

@media (prefers-reduced-motion: reduce) {
  .hen-egg, .hen-laid { animation: none; }
  .hen-heart { display: none; }
  .hen-zs i { animation: none; }
  .hen-zs i:first-child { opacity: 0.9; }
  .hen-yard::before, .hen-moon, .hen-perch, .hen-portrait { transition: none; }
  .hen-card-enter-active, .hen-card-leave-active, .hen-meter span { transition: none; }
}
</style>
