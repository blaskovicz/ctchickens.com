<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { BTooltip } from 'bootstrap-vue-next';
import HenBoard from './HenBoard.vue';
import HenPicture, { type HenAct } from './HenPicture.vue';
import { trackEvent } from '../firebase';
import { breedOf, nextBreed, withArticle, type BreedId } from '../henBreeds';
import { ageOf, bornAt, isContent, MAX_NAME_LENGTH, needLevel, NEEDS, readyIn, type Need } from '../shared-hen';
import { connecticutDay, monthOf } from '../shared-flock';
import { CAME_FOR_HER } from '../composables/useLazyHen';
import { clearThroat, cluck } from '../composables/useCluck';
import {
  CARTON_SIZE,
  ageText, currentCarton, inCarton, inGrass, moodOf, nextTitle, prefersStillness, shortWait, timeNow, titleFor, usePetHen,
  type CareResult,
} from '../composables/usePetHen';

// Her card: who she is, looking after her, and her eggs. It exists only while it's open. PetHen gets
// her in and out of it.
const props = defineProps<{
  visitor: BreedId; // who wandered in, if nobody's been kept yet
  suggestedName: string; // hers, unless they type another
  away: boolean;    // she's still in the air, so don't show her here as well
}>();
const emit = defineEmits<{ 'update:visitor': [BreedId] }>();

const store = useStore();
const {
  hen, flock, shooed, roosting, cardOpen, signedOut, onAccount, canSave, saving, waitingAtHome, leftBehind,
  adopt, care, collect, setShooed, saveToAccount,
} = usePetHen();
const breedId = computed(() => hen.value?.breed ?? props.visitor);
const breed = computed(() => breedOf(breedId.value));

const root = ref<HTMLElement | null>(null);
const portrait = ref<HTMLElement | null>(null);
const nameInput = ref('');
const news = ref('');
const act = ref<HenAct>('idle');
const actCount = ref(0); // redraws her, so doing the same thing twice starts over
const now = ref(timeNow());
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
// Whether she's on this month's leaderboard. Empty until she's saved, because she can't be.
const standing = computed(() => {
  if (!onAccount.value || !flock.value) return null;
  const day = connecticutDay(now.value);
  const month = dateText(day, { month: 'long' });
  const { on, hidden } = flock.value.board;
  if (hidden && on) return { on: false, text: `Not shown on the ${month} leaderboard` };
  if (!on) return { on, text: `Not on the ${month} leaderboard` };
  const laid = flock.value.months[monthOf(day)]?.eggs ?? 0;
  return { on, text: `On the ${month} leaderboard with ${laid || 'no'} egg${laid === 1 ? '' : 's'}${laid ? '' : ' yet'}` };
});
// Shown while a mouse is over the trophy, or for a few seconds after a tap. The tooltip's own way of
// watching for hovers closes it as soon as a finger lifts.
const standingShown = ref(false);
let standingTimer: ReturnType<typeof setTimeout> | undefined;
const hoverStanding = (over: boolean, event: PointerEvent) => {
  if (event.pointerType !== 'mouse') return;
  clearTimeout(standingTimer);
  standingShown.value = over;
};
const tapStanding = () => {
  clearTimeout(standingTimer);
  standingShown.value = true;
  standingTimer = setTimeout(() => { standingShown.value = false; }, 4_000);
};
const cartonLabel = computed(() => {
  const full = Math.floor(eggCount.value / CARTON_SIZE);
  const eggs = `${eggCount.value} egg${eggCount.value === 1 ? '' : 's'}`;
  return full ? `${eggs}, ${full} full carton${full === 1 ? '' : 's'}` : eggs;
});
const age = computed(() => (hen.value ? ageText(ageOf(bornAt(hen.value.adoptedAt), now.value)) : ''));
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

let afterThis: (() => void) | null = null; // jumps in once she's done with what she's doing
const doSomething = (what: HenAct, next: () => void = standAround) => {
  clearTimeout(actTimer);
  act.value = what;
  actCount.value++;
  actTimer = setTimeout(() => {
    const then = afterThis ?? next;
    afterThis = null;
    then();
  }, what === 'eat' || what === 'drink' ? MEAL_LASTS : ACT_LASTS);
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
  if (!roosting.value && !prefersStillness()) actTimer = setTimeout(ownIdea, 1_500 + Math.random() * 2_500);
};

const keepHer = () => {
  const moved = adopt(nameInput.value.trim() || props.suggestedName, props.visitor);
  trackEvent('hen_adopted', { breed: props.visitor });
  news.value = `${hen.value?.name} lives at the top of the page now. She could eat.`;
  moved?.then(() => { now.value = timeNow(); });
  now.value = timeNow();
  doSomething('flap');
  // The button that had focus is gone now.
  nextTick(() => root.value?.focus());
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
  clearThroat(); // the answer comes too late to start making sound on an iPhone
  const result = care(need);
  if (!result) return;
  showCare(need, result);
  // A saved hen starts eating right away, and the server says what came of it while she does.
  result.later?.then((answer) => {
    now.value = timeNow();
    if (!root.value) return;
    if (answer.egg) celebrate(answer.egg, () => { afterThis = () => doSomething('flap'); });
    else if (answer.refused || result.refused) showCare(need, answer);
  });
};

const celebrate = (egg: string, flap: () => void) => {
  news.value = egg === 'gold' ? 'She laid a GOLD egg! Grab it before she notices.' : `She laid a ${egg} egg! Tap it to collect it.`;
  trackEvent('hen_egg', { color: egg, total: hen.value?.eggs.length, saved: onAccount.value });
  cluck();
  flap();
};

const showCare = (need: Need, { egg, refused }: CareResult) => {
  now.value = timeNow();
  if (refused === 'asking') {
    news.value = `${hen.value?.name} is thinking about it.`;
    return notice();
  }
  if (refused === 'moving') {
    news.value = `${hen.value?.name} is settling in. One moment.`;
    return notice();
  }
  if (refused === 'failed') {
    news.value = `${hen.value?.name ?? 'She'} didn't seem to notice. Try again in a moment.`;
    return notice();
  }
  if (refused === 'other') {
    news.value = `${hen.value?.name} isn't up for that right now.`;
    return notice();
  }
  if (refused) {
    news.value = roosting.value ? "She's asleep, and she's had plenty." : CARE[need].enough ?? '';
    notice();
    return;
  }
  if (egg) {
    celebrate(egg, () => doSomething(CARE[need].act, () => doSomething('flap')));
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
  nextTick(() => root.value?.focus({ preventScroll: true }));
};

const EGG_REMARKS = [
  'Gently!', 'Still good.', 'You hold it up to the light. Yep, egg.', 'She is watching you do that.',
  'It rolls. She gasps.', 'A very egg-shaped egg.', 'You put it back exactly how it was. Mostly.',
];
const GOLD_REMARKS = [
  'Solid gold? Gold-ish. Do not bite it.', 'You can see your face in it.', 'She would like some credit for this one.',
];
// What's known about the egg they're holding. Places in the whole collection, not in the carton.
const firstInCarton = computed(() => eggCount.value - carton.value.length);
const held = ref<number | null>(null);
const dateText = (day: string, format: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { ...format, timeZone: 'UTC' });
const aboutEgg = (at: number) => {
  const color = hen.value!.eggs[at]!;
  const day = hen.value!.eggDays[at] ?? null;
  const name = `${color.charAt(0).toUpperCase()}${color.slice(1)} egg`;
  const laid = day ? `laid ${dateText(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}` : 'laid before we kept track of days';
  const counts = !onAccount.value ? "It's only in this browser, so it doesn't count on the leaderboard."
    : at < flock.value!.brought ? "She laid it before you saved her, so it doesn't count on the leaderboard."
      : `It counts toward ${day ? `${dateText(day, { month: 'long' })}'s` : 'the'} leaderboard.`;
  return { name, laid, counts };
};
const heldEgg = computed(() => (held.value !== null && held.value >= firstInCarton.value && held.value < eggCount.value ? aboutEgg(held.value) : null));
const eggLabel = (at: number) => {
  const { name, laid } = aboutEgg(at);
  return `${name}, ${laid}`;
};

const poke = (at: number, event: MouseEvent) => {
  const egg = hen.value!.eggs[at]!;
  held.value = at;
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

// --- Her account ---
const side = ref<'hen' | 'board'>('hen');
const isAdmin = computed(() => store?.getters.isAdmin === true); // they look after the names, eggs or not
const flip = () => {
  side.value = side.value === 'hen' ? 'board' : 'hen';
  stay();
};

// When a button goes away, whoever pressed it should still be in her card. Esc stops working otherwise.
const stay = () => nextTick(() => root.value?.focus({ preventScroll: true }));

const saveHer = async () => {
  const name = hen.value?.name;
  const result = await saveToAccount();
  if (!root.value) return; // closed in the meantime
  now.value = timeNow();
  stay();
  if (result === 'saved') {
    news.value = `${name} is saved, and she'll be here wherever you log in. Moving made her hungry.`;
    trackEvent('hen_saved');
    doSomething('flap');
  } else {
    news.value = result === 'other' ? 'There was already a hen on your account.' : "That didn't go through. She's still safe in this browser.";
  }
};

const logIn = () => {
  trackEvent('hen_login');
  // Logging in leaves the page. This brings her card back afterward.
  try { sessionStorage.setItem(CAME_FOR_HER, '1'); } catch { /* they can open it again */ }
  store?.dispatch('loginWithFacebook');
};

// Things to say once in this browser, not every visit.
const SAID_KEY = 'pet-hen-said';
const readSaid = (): string[] => {
  try {
    const said = JSON.parse(localStorage.getItem(SAID_KEY) ?? '[]');
    return Array.isArray(said) ? said : [];
  } catch { return []; }
};
const said = ref(readSaid());
const saidThat = (what: string) => {
  said.value = [...new Set([...readSaid(), what])];
  try { localStorage.setItem(SAID_KEY, JSON.stringify(said.value)); } catch { /* it comes up again next time */ }
  stay();
};
const suggestLogin = computed(() => signedOut.value && eggCount.value > 0 && !said.value.includes('login'));
const suggestBoard = computed(() => !!flock.value && !flock.value.board.announced && !said.value.includes('board')
  && flock.value.eggs.length > flock.value.brought);
const aboutOther = computed(() => (leftBehind.value ? `other:${leftBehind.value.id}` : ''));

const shoo = () => {
  setShooed(true);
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

onMounted(() => {
  standAround();
  clock = setInterval(() => { now.value = timeNow(); }, 60_000);
  root.value?.focus();
});

onUnmounted(() => {
  clearTimeout(actTimer);
  clearTimeout(newsTimer);
  clearTimeout(standingTimer);
  clearInterval(clock);
});

defineExpose({ root, portrait });
</script>

<template>
  <section
    ref="root"
    class="hen-card"
    role="dialog"
    :aria-label="hen ? hen.name : 'A hen'"
    tabindex="-1"
    :class="{ flipped: side === 'board' }"
    @keydown.esc="cardOpen = false"
  >
    <button type="button" class="btn-close hen-close" :class="{ 'btn-close-white': roosting }" aria-label="Close" @click="cardOpen = false"></button>

    <div class="hen-yard" :class="{ night: roosting }">
      <i class="hen-moon bi bi-moon-fill" aria-hidden="true"></i>
      <span class="hen-perch"></span>
      <span v-if="act === 'sleep'" class="hen-zs" aria-hidden="true"><i>z</i><i>z</i><i>z</i></span>
      <i v-if="hearts" :key="hearts" class="hen-heart bi bi-heart-fill" aria-hidden="true"></i>
      <div ref="portrait" class="hen-portrait" :class="{ away, perched }" @click="hen ? lookAfter('love') : ownIdea()"><HenPicture :key="actCount" :breed="breedId" :doing="act" /></div>
      <button
        v-if="grass.length" :key="grass.length" type="button" class="hen-laid"
        :aria-label="`Collect the ${grass[0]} egg`" @click="pickUp"
      >
        <span class="hen-egg" :class="`hen-egg-${grass[0]}`"></span>
      </button>
    </div>

    <div v-if="waitingAtHome && !hen" class="p-3 pb-0">
      <h2 class="h5 fw-bold mb-1">{{ waitingAtHome }} is on your account</h2>
      <button type="button" class="btn btn-primary w-100 mb-3" @click="logIn">Log in to see her</button>
      <p class="small text-muted border-top pt-3 mb-0">Or start over with someone new:</p>
    </div>

    <form v-if="!hen" class="p-3" @submit.prevent="keepHer">
      <h2 class="h5 fw-bold mb-1">{{ withArticle(breed.name) }} has wandered in</h2>
      <p class="small mb-2">
        {{ breed.about }}
        <button type="button" class="btn btn-link btn-sm p-0 align-baseline" @click="emit('update:visitor', nextBreed(visitor))">Try another breed</button>
      </p>
      <p class="small text-muted mb-3">
        Look after her and she'll lay you an egg a day. She never gets sick and she doesn't hold grudges. Much.
      </p>
      <label for="hen-name" class="form-label small fw-semibold mb-1">What's her name?</label>
      <input
        id="hen-name" v-model="nameInput" type="text" class="form-control mb-3"
        :maxlength="MAX_NAME_LENGTH" :placeholder="suggestedName" autocomplete="off"
      >
      <div class="d-flex gap-2">
        <button type="submit" class="btn btn-primary flex-grow-1">Keep her</button>
        <button v-if="!shooed" type="button" class="btn btn-outline-secondary" @click="shoo">Shoo</button>
      </div>
    </form>

    <div v-else-if="side === 'board'" class="p-3">
      <HenBoard @changed="stay">
        <button v-if="signedOut" type="button" class="btn btn-sm btn-primary w-100" @click="logIn">Log in to put {{ hen.name }} on the board</button>
        <button v-else type="button" class="btn btn-sm btn-primary w-100" :disabled="saving" @click="saveHer">Save {{ hen.name }} to your account to join in</button>
      </HenBoard>
      <button type="button" class="btn btn-sm btn-link w-100 mt-2" @click="flip">Back to {{ hen.name }}</button>
    </div>

    <div v-else class="p-3">
      <div class="d-flex align-items-start gap-2">
        <h2 class="h5 fw-bold mb-0 text-break flex-grow-1">{{ hen.name }}</h2>
        <BTooltip v-if="standing" v-model="standingShown" manual noninteractive placement="bottom">
          <template #target>
            <button
              type="button" class="btn btn-sm hen-standing" :class="{ on: standing.on }" :aria-label="standing.text"
              @pointerenter="hoverStanding(true, $event)" @pointerleave="hoverStanding(false, $event)" @click="tapStanding"
            ><i class="bi" :class="standing.on ? 'bi-trophy-fill' : 'bi-trophy'" aria-hidden="true"></i></button>
          </template>
          {{ standing.text }}
        </BTooltip>
        <button v-if="hen.eggs.length || isAdmin" type="button" class="btn btn-sm hen-flip" aria-label="This month's leaderboard" title="This month's leaderboard" @click="flip">
          <i class="bi bi-egg-fill" aria-hidden="true"></i>
        </button>
      </div>
      <p class="small text-muted mb-2">{{ breed.name }} · {{ age }}<i v-if="onAccount" class="bi bi-cloud-check ms-1" role="img" aria-label="Saved to your account" title="Saved to your account"></i></p>
      <!-- Only what someone just did is read aloud, not everything she gets up to. -->
      <p class="hen-news small mb-3"><span aria-live="polite">{{ news }}</span><span v-if="!news">{{ pastime }}</span></p>

      <div v-if="leftBehind && !said.includes(aboutOther)" class="hen-note">
        {{ leftBehind.name }} is still in this browser. She'll be here when you're logged out.
        <button type="button" class="btn btn-link btn-sm p-0" @click="saidThat(aboutOther)">Got it</button>
      </div>
      <div v-else-if="suggestLogin" class="hen-note">
        <button type="button" class="btn btn-link btn-sm p-0" @click="logIn">Log in</button> so {{ hen.name }} is here next time.
        <button type="button" class="btn btn-link btn-sm p-0 ms-2 text-muted" @click="saidThat('login')">No thanks</button>
      </div>
      <div v-else-if="suggestBoard" class="hen-note">
        Want {{ hen.name }} on this month's leaderboard?
        <button type="button" class="btn btn-link btn-sm p-0" @click="saidThat('board'); flip()">Take a look</button>
        <button type="button" class="btn btn-link btn-sm p-0 ms-2 text-muted" @click="saidThat('board')">No thanks</button>
      </div>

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
            v-if="carton[slot - 1]" type="button" class="hen-held" :class="{ chosen: heldEgg && held === firstInCarton + slot - 1 }"
            :aria-label="eggLabel(firstInCarton + slot - 1)" @click="poke(firstInCarton + slot - 1, $event)"
          >
            <span class="hen-egg" :class="`hen-egg-${carton[slot - 1]}`"></span>
          </button>
        </span>
      </div>

      <p class="small mt-2 mb-0" aria-live="polite">
        <span v-if="heldEgg" class="hen-held-egg d-block mb-2"><strong>{{ heldEgg.name }}</strong>, {{ heldEgg.laid }}. {{ heldEgg.counts }}</span>
      </p>
      <p class="small text-muted mb-2">{{ cartonLabel }}<template v-if="!heldEgg && eggCount">. Tap an egg to see when she laid it.</template></p>
      <button v-if="canSave" type="button" class="btn btn-sm btn-primary w-100 mb-2" :disabled="saving" @click="saveHer">
        {{ saving ? 'Saving...' : `Save ${hen.name} to your account` }}
      </button>
      <button type="button" class="btn btn-sm btn-outline-secondary w-100" @click="toggleWandering">
        <i class="bi me-1" :class="shooed ? 'bi-sun' : 'bi-moon-stars'" aria-hidden="true"></i>{{ shooed ? 'Time to free range' : 'Time to roost for the night' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.hen-portrait.away { visibility: hidden; }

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

.hen-flip { padding: 2px 8px; border-radius: 99px; background: #fef3c7; color: #b45309; }
.hen-flip:hover { background: #fde68a; }
.hen-standing { padding: 2px 8px; border-radius: 99px; background: #f3f4f6; color: #6b7280; }
.hen-standing.on { background: #fef3c7; color: #b45309; }
.hen-note { margin-bottom: 1rem; padding: 6px 10px; border-radius: 8px; background: #eff6ff; font-size: 0.85rem; }
.hen-note .btn { vertical-align: baseline; }
.hen-card.flipped { animation: turn-over 0.35s ease; }
@keyframes turn-over { from { transform: perspective(900px) rotateY(70deg); } }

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
.hen-held.chosen { box-shadow: 0 0 0 2px #fff; }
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
  .hen-card.flipped { animation: none; }
  .hen-zs i { animation: none; }
  .hen-zs i:first-child { opacity: 0.9; }
  .hen-yard::before, .hen-moon, .hen-perch, .hen-portrait { transition: none; }
  .hen-card-enter-active, .hen-card-leave-active, .hen-meter span { transition: none; }
}
</style>
