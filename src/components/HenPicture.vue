<script setup lang="ts">
withDefaults(defineProps<{ doing?: 'idle' | 'walk' | 'peck' | 'flap' }>(), { doing: 'idle' });
</script>

<template>
  <svg class="hen" :class="`hen-${doing}`" viewBox="0 0 120 110" aria-hidden="true">
    <g class="leg leg-back" stroke="#c98a1b" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="M52 82V103M44 106L52 103L62 106" />
    </g>
    <g class="leg leg-front" stroke="#e5a52c" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="M66 82V103M58 106L66 103L76 106" />
    </g>
    <g class="torso">
      <path fill="#43200f" d="M20 56C4 42 4 20 13 9C17 17 22 18 25 10C33 20 42 32 48 46Z" />
      <path fill="#dc2626" d="M82 21C76 12 83 6 87 12C88 3 96 3 96 11C102 7 106 14 100 22Z" />
      <path fill="#ab4a1e" d="M17 50C30 42 50 52 65 46C74 41 75 27 83 20C92 13 103 19 102 31C101 43 99 51 95 62C88 82 71 90 54 89C31 87 15 70 17 50Z" />
      <path fill="#c8642f" d="M95 62C88 82 71 90 54 89C74 84 86 70 90 50C93 46 99 44 100.5 42C99 50 97 56 95 62Z" />
      <path class="wing" fill="#7c3213" d="M30 55C44 48 64 52 71 62C64 77 42 78 30 55Z" />
      <path fill="#f59e0b" d="M101 26L114 31L101 35Z" />
      <ellipse cx="100" cy="40" rx="3.5" ry="5.5" fill="#dc2626" />
      <circle cx="93" cy="27" r="3" fill="#1c1917" />
      <circle cx="94" cy="26" r="1" fill="#fff" />
    </g>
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
.hen-flap .wing { animation: flap 0.12s linear infinite alternate; }

@keyframes breathe { 50% { transform: scaleY(1.02); } }
@keyframes bob { 50% { transform: rotate(4deg) translateX(2px); } }
@keyframes step { 0%, 100% { transform: rotate(20deg); } 50% { transform: rotate(-20deg); } }
@keyframes peck { 0%, 100% { transform: rotate(8deg); } 50% { transform: rotate(48deg); } }
@keyframes hop { to { transform: translateY(-22%); } }
@keyframes flap { from { transform: rotate(15deg); } to { transform: rotate(75deg); } }

@media (prefers-reduced-motion: reduce) {
  .hen, .hen * { animation: none !important; }
}
</style>
