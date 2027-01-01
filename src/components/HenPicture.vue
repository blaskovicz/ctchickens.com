<script setup lang="ts">
import { computed, useId } from 'vue';
import { breedOf, type BreedId } from '../henBreeds';

export type HenAct = 'idle' | 'walk' | 'peck' | 'flap' | 'look' | 'scratch' | 'ruffle' | 'eat' | 'drink' | 'sleep' | 'peek';

const props = withDefaults(defineProps<{
  breed: BreedId;
  doing?: HenAct;
}>(), { doing: 'idle' });

const look = computed(() => breedOf(props.breed));
// A closed eye is only a line, so it has to show up on the darkest breeds too.
const eyelid = computed(() => (props.breed === 'olive-egger' ? '#fde68a' : '#1c1917'));
const hasBowl = computed(() => props.doing === 'eat' || props.doing === 'drink');
const bars = useId();

const BODY = 'M17 50C30 42 50 52 65 46C74 41 75 27 83 20C92 13 103 19 102 31C101 43 99 51 95 62C88 82 71 90 54 89C31 87 15 70 17 50Z';
const TAIL = 'M20 56C4 42 4 20 13 9C17 17 22 18 25 10C33 20 42 32 48 46Z';
const FLUFFY_TAIL = 'M22 58C4 56 2 40 10 34C8 24 20 18 27 25C36 22 46 34 48 48Z';
</script>

<template>
  <svg class="hen" :class="`hen-${doing}`" viewBox="0 0 120 110" aria-hidden="true">
    <g v-if="doing === 'scratch'" class="dirt" fill="#7c5a36">
      <circle cx="54" cy="104" r="2.2" /><circle cx="50" cy="106" r="1.6" /><circle cx="57" cy="106" r="1.4" />
    </g>
    <g class="leg leg-back" :stroke="look.legs" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity="0.8">
      <path d="M52 82V103M44 106L52 103L62 106" />
    </g>
    <g class="leg leg-front" :stroke="look.legs" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="M66 82V103M58 106L66 103L76 106" />
    </g>
    <!-- The bowl comes in two halves so her beak goes down inside it. -->
    <g v-if="hasBowl" class="bowl">
      <ellipse cx="130" cy="94" rx="15" ry="4" fill="#475569" />
      <path v-if="doing === 'eat'" class="helping" fill="#e3b04b" d="M117 95C121 86 126 89 130 85C134 89 139 86 143 95Z" />
      <ellipse v-else class="helping" cx="130" cy="94.5" rx="13" ry="3" fill="#60b5e8" />
    </g>
    <g class="torso" stroke-width="1.5" stroke-linejoin="round">
      <path :fill="look.tail" :stroke="look.outline" :d="look.crested ? FLUFFY_TAIL : TAIL" />
      <path v-if="!look.crested" fill="#dc2626" d="M82 21C76 12 83 6 87 12C88 3 96 3 96 11C102 7 106 14 100 22Z" />
      <path :fill="look.body" :stroke="look.outline" :d="BODY" />
      <path :fill="look.breast" d="M95 62C88 82 71 90 54 89C74 84 86 70 90 50C93 46 99 44 100.5 42C99 50 97 56 95 62Z" />
      <path v-if="look.neck" :fill="look.neck" d="M68 44C74 40 76 27 83 20C92 13 103 19 102 31C101 41 99.5 48 97 56C88 60 74 54 68 44Z" />
      <template v-if="look.barred">
        <pattern :id="bars" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-18)">
          <rect width="7" height="3" fill="#4b5563" />
        </pattern>
        <path :fill="`url(#${bars})`" :d="BODY" />
      </template>
      <g class="wing">
        <path :fill="look.wing" :stroke="look.outline" d="M30 55C44 48 64 52 71 62C64 77 42 78 30 55Z" />
        <path v-if="look.barred" :fill="`url(#${bars})`" d="M30 55C44 48 64 52 71 62C64 77 42 78 30 55Z" />
      </g>
      <path fill="#f59e0b" d="M101 26L114 31L101 35Z" />
      <ellipse v-if="look.bearded" cx="96" cy="38" rx="8" ry="6.5" :fill="look.breast" />
      <ellipse v-else cx="100" cy="40" rx="3.5" ry="5.5" :fill="look.crested ? '#5b7fa6' : '#dc2626'" />
      <path v-if="doing === 'sleep'" d="M89.5 27C91 30 95 30 96.5 27" fill="none" :stroke="eyelid" stroke-width="2" stroke-linecap="round" />
      <template v-else>
        <circle cx="93" cy="27" r="3" fill="#1c1917" />
        <circle cx="94" cy="26" r="1" fill="#fff" />
      </template>
      <path
        v-if="look.crested" :fill="look.breast" :stroke="look.outline"
        d="M80 24C72 21 73 11 80 11C80 3 91 0 95 6C103 3 109 11 104 17C106 22 99 25 96 21C92 26 85 27 80 24Z"
      />
    </g>
    <path v-if="hasBowl" class="bowl" :fill="doing === 'eat' ? '#b91c1c' : '#1e3a8a'" d="M115 94C119 99 141 99 145 94L141 107H119Z" />
  </svg>
</template>

<style scoped>
.hen { display: block; width: 100%; height: auto; overflow: visible; }
.torso { transform-origin: 58px 80px; }
.leg { transform-origin: 59px 80px; }
.wing { transform-origin: 68px 58px; }

.hen-idle .torso { animation: breathe 2.4s ease-in-out infinite; }
.hen-walk .torso { animation: bob 0.5s ease-in-out infinite; }
.hen-walk .leg-front { animation: step 0.5s ease-in-out infinite; }
.hen-walk .leg-back { animation: step 0.5s ease-in-out -0.25s infinite; }
.hen-peck .torso { animation: peck 0.6s ease-in-out infinite; }
.hen-flap { animation: hop 0.35s ease-out infinite alternate; }
.hen-look { animation: look 1.8s linear; }
.hen-look .torso { animation: tilt 1.8s ease-in-out; }
.hen-scratch .torso { animation: lean 1.8s ease-in-out; }
.hen-scratch .leg-front { animation: scratch 0.45s ease-in-out infinite; }
.hen-scratch .dirt circle { animation: fling 0.45s ease-out infinite; }
.hen-scratch .dirt circle:nth-child(2) { animation-delay: 0.1s; }
.hen-scratch .dirt circle:nth-child(3) { animation-delay: 0.2s; }
/* Settled down over her feet, the way hens perch. */
.hen-sleep .torso, .hen-peek .torso { transform: translateY(14px) rotate(4deg); }
.hen-sleep .torso { animation: snooze 3.6s ease-in-out infinite; }
.hen-peek .torso { animation: peek 1.8s ease-in-out; }
.hen-eat .torso { animation: eat 3s ease-in-out; }
.hen-drink .torso { animation: drink 3s ease-in-out; }
.bowl { animation: serve 3s ease-out both; }
.helping { transform-origin: 130px 97px; animation: finish 3s linear both; }
.hen-ruffle .torso { animation: ruffle 0.16s linear infinite alternate; }
.hen-flap .wing { animation: flap 0.12s linear infinite alternate; }

@keyframes breathe { 50% { transform: scaleY(1.02); } }
@keyframes bob { 50% { transform: rotate(4deg) translateX(2px); } }
@keyframes step { 0%, 100% { transform: rotate(20deg); } 50% { transform: rotate(-20deg); } }
@keyframes peck { 0%, 100% { transform: rotate(8deg); } 50% { transform: rotate(48deg); } }
/* Chickens don't turn smoothly: a snap one way, a stare, a snap back. */
@keyframes look { 0%, 12% { transform: scaleX(1); } 18%, 68% { transform: scaleX(-1); } 74%, 100% { transform: scaleX(1); } }
@keyframes tilt { 0%, 24% { transform: none; } 30%, 44% { transform: rotate(-7deg); } 50%, 64% { transform: rotate(6deg); } 72%, 100% { transform: none; } }
@keyframes lean { 0%, 100% { transform: none; } 15%, 85% { transform: rotate(14deg); } }
@keyframes scratch { 0%, 100% { transform: rotate(-22deg); } 45% { transform: rotate(34deg); } }
@keyframes fling { from { transform: none; opacity: 1; } to { transform: translate(-34px, -16px); opacity: 0; } }
@keyframes snooze { 50% { transform: translateY(13px) rotate(5deg) scale(1.03, 1.05); } }
@keyframes peek {
  0%, 100% { transform: translateY(14px) rotate(4deg); }
  20%, 70% { transform: translateY(10px) rotate(-6deg); }
}
@keyframes eat {
  0%, 10%, 92%, 100% { transform: none; }
  20%, 34%, 48%, 62%, 76% { transform: rotate(54deg); }
  27%, 41%, 55%, 69% { transform: rotate(40deg); }
}
/* Hens can't swallow with their heads down, so they scoop and tip it back. */
@keyframes drink {
  0%, 10%, 92%, 100% { transform: none; }
  22%, 32%, 60%, 70% { transform: rotate(54deg); }
  42%, 50%, 80%, 86% { transform: rotate(-16deg); }
}
@keyframes serve { 0% { transform: translateY(-14px); opacity: 0; } 8%, 92% { transform: none; opacity: 1; } 100% { opacity: 0; } }
@keyframes finish { 0%, 18% { transform: none; } 85%, 100% { transform: scale(0.75, 0.1); } }
@keyframes ruffle { from { transform: rotate(-3deg) scale(1.07, 1.05); } to { transform: rotate(3deg) scale(1.12, 1.02); } }
@keyframes hop { to { transform: translateY(-22%); } }
@keyframes flap { from { transform: rotate(15deg); } to { transform: rotate(75deg); } }

@media (prefers-reduced-motion: reduce) {
  .hen, .hen * { animation: none !important; }
}
</style>
