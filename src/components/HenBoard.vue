<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useStore } from 'vuex';
import { BModal } from 'bootstrap-vue-next';
import { collection, limit, orderBy, query } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import HenPicture from './HenPicture.vue';
import HenTip from './HenTip.vue';
import { db, functions, trackEvent } from '../firebase';
import { readOnce } from '../firestoreReads';
import { connecticutDay, monthOf, type BoardRow } from '../shared-flock';
import { CARTON_SIZE, placesOf, placeText, timeNow, usePetHen } from '../composables/usePetHen';

// This month's leaderboard, on the back of her card.
const SHOWN = 10;
const RANKED_FROM = 3; // fewer hens than this isn't a competition yet

const emit = defineEmits<{ changed: [] }>(); // a button may be gone, so the card takes the focus back

const store = useStore();
const { hen, flock, onAccount, setBoard } = usePetHen();

const month = monthOf(connecticutDay(timeNow()));
const monthName = new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });

type Row = BoardRow & { id: string };
type OldRow = BoardRow & { name: string; breed: string }; // from before rows had people and a list of hens
const readRow = (id: string, saved: object): Row => {
  const { owner = null, hens, name, breed, eggs, gold } = saved as Partial<OldRow> & Pick<BoardRow, 'eggs' | 'gold'>;
  return { id, owner, hens: hens ?? [{ name: name ?? '', breed: breed ?? '' }], eggs, gold };
};
const henNames = (row: Row) => row.hens.map(({ name }) => name).join(', ');
// Never a hen's name where a person's goes: people choose those, and could put someone else's.
const person = (row: Row) => row.owner ?? 'A member';
const whose = (row: Row) => `${person(row)} (${henNames(row)})`;
const rows = ref<Row[]>([]);
const reading = ref<'busy' | 'done' | 'failed'>('busy');
const busy = ref(false);
const problem = ref('');

const places = computed(() => placesOf(rows.value));
const board = computed(() => flock.value?.board);
const mine = computed(() => flock.value?.months[month]?.eggs ?? 0);
const listed = computed(() => rows.value.some(row => row.id === board.value?.id));
const isAdmin = computed(() => store?.getters.isAdmin === true);

const load = async () => {
  try {
    const found = await readOnce(query(
      collection(db, 'hen_boards', month, 'hens'), orderBy('eggs', 'desc'), orderBy('gold', 'desc'), limit(SHOWN)
    ));
    rows.value = found.docs.map(row => readRow(row.id, row.data()));
    reading.value = 'done';
  } catch {
    reading.value = 'failed';
  }
};

const change = async (on: boolean) => {
  busy.value = true;
  problem.value = '';
  await setBoard(on);
  // By what's there now, not by whether the answer arrived.
  if (board.value?.on !== on) problem.value = "That didn't go through. Try again in a moment.";
  else if (on) trackEvent('hen_board_joined');
  await load();
  busy.value = false;
  emit('changed');
};

// Admins only, for a hen's name that shouldn't be up there. The server checks. Not on their own row,
// where it's too easy to mistake for the button that only takes her off.
const remove = async (row: Row) => {
  busy.value = true;
  problem.value = '';
  try {
    const { data } = await httpsCallable<unknown, { hidden: boolean }>(functions, 'hideHen')({ month, id: row.id });
    // She left and joined again since this list was read, which gave her a new row.
    if (!data.hidden) problem.value = `${whose(row)} had moved. Check the list again.`;
  } catch {
    problem.value = `Couldn't remove ${whose(row)}.`;
  }
  await load();
  busy.value = false;
  emit('changed');
};

// Everything here is public, so ask before changing any of it.
type Question = { title: string; about: string[]; yes: string; danger?: boolean; then: () => void };
const question = ref<Question | null>(null);
const asking = ref(false);
const ask = (next: Question) => {
  question.value = next;
  asking.value = true;
};
const askToJoin = () => ask({
  title: `Put ${hen.value?.name} on the leaderboard?`,
  about: [`Anyone will see your first name and last initial, and ${hen.value?.name}'s name, breed and eggs.`, 'You can take her off at any time.'],
  yes: 'Put her on',
  then: () => change(true),
});
const askToLeave = () => ask({
  title: `Take ${hen.value?.name} off the leaderboard?`,
  about: ['Your name and hers come off this month and every month before it.', "She keeps her eggs. If you put her back on this month, this month's eggs still count."],
  yes: 'Take her off',
  then: () => change(false),
});
const askToRemove = (row: Row) => ask({
  title: `Remove ${person(row)} from the leaderboard?`,
  about: [
    `Use this for a hen name that shouldn't be public. ${whose(row)} comes off right away and stays off in later months, even after joining again.`,
    "They keep their hen and her eggs, and her card tells them she isn't being shown. Undoing it takes a change in the Firebase console.",
  ],
  yes: 'Remove',
  danger: true,
  then: () => remove(row),
});

onMounted(() => {
  trackEvent('hen_board_opened', { saved: onAccount.value });
  load();
});
</script>

<template>
  <div>
    <div class="d-flex align-items-center">
      <h2 class="h5 fw-bold mb-0">{{ monthName }} Egg Leaders</h2>
      <HenTip text="Eggs from before you saved your hen don't count." class="text-muted border-0 py-0 px-2"><i class="bi bi-info-circle" aria-hidden="true"></i></HenTip>
    </div>
    <p class="small text-muted mb-3">Everyone starts from zero each month.</p>

    <p v-if="reading === 'busy'" class="small text-muted" role="status">Counting eggs...</p>
    <p v-else-if="reading === 'failed'" class="small">The leaderboard wouldn't load. Flip the card and try again.</p>
    <p v-else-if="!rows.length" class="small mb-3">Nobody's on the board yet this month.</p>
    <template v-else>
      <p v-if="rows.length < RANKED_FROM" class="small mb-2">
        {{ rows.length === 1 ? `${rows[0]!.hens[0]!.name} has the yard to herself this month.` : `Just ${rows[0]!.hens[0]!.name} and ${rows[1]!.hens[0]!.name} so far this month.` }}
      </p>
      <ol class="hen-rows list-unstyled mb-3">
        <li v-for="(row, i) in rows" :key="row.id" class="hen-row" :class="{ mine: row.id === board?.id }">
          <span v-if="rows.length >= RANKED_FROM" class="hen-place">{{ placeText(places[i]!) }}</span>
          <span class="hen-face"><HenPicture :breed="row.hens[0]!.breed" /></span>
          <span class="flex-grow-1 text-break">
            {{ person(row) }}
            <i v-if="row.eggs >= CARTON_SIZE" class="bi bi-award-fill hen-carton-done" role="img" aria-label="Filled a carton" title="Filled a carton"></i>
            <span class="hen-names">{{ henNames(row) }}</span>
            <button
              v-if="isAdmin && row.id !== board?.id" type="button" class="btn btn-outline-danger hen-remove"
              :disabled="busy" :aria-label="`Remove ${whose(row)} from the board`" @click="askToRemove(row)"
            >Remove from board</button>
          </span>
          <span class="text-nowrap text-end">
            {{ row.eggs }} egg{{ row.eggs === 1 ? '' : 's' }}
            <span v-if="row.gold" class="hen-names"><span class="hen-gold me-1" aria-hidden="true"></span>{{ row.gold }} gold</span>
          </span>
        </li>
      </ol>
    </template>

    <p v-if="problem" class="small text-danger mb-2" role="alert">{{ problem }}</p>

    <template v-if="onAccount && board && hen">
      <template v-if="board.on">
        <p v-if="board.hidden" class="small mb-2">{{ hen.name }} isn't being shown. If that seems wrong, send us a support message.</p>
        <p v-else-if="!listed && reading === 'done'" class="small mb-2">
          {{ mine ? `${hen.name} has ${mine} egg${mine === 1 ? '' : 's'} so far this month.` : `${hen.name} shows up here with her first egg this month.` }}
        </p>
        <button type="button" class="btn btn-sm btn-outline-secondary w-100" :disabled="busy" @click="askToLeave">{{ busy ? 'One moment...' : `Take ${hen.name} off the board` }}</button>
      </template>
      <template v-else>
        <button type="button" class="btn btn-sm btn-primary w-100" :disabled="busy" @click="askToJoin">{{ busy ? 'One moment...' : `Put ${hen.name} on the board` }}</button>
      </template>
    </template>
    <slot v-else></slot>

    <BModal
      v-model="asking" :title="question?.title" centered
      :ok-title="question?.yes" :ok-variant="question?.danger ? 'danger' : 'primary'" cancel-variant="outline-secondary" @ok="question?.then()"
    >
      <p v-for="line in question?.about" :key="line" class="mb-2">{{ line }}</p>
    </BModal>
  </div>
</template>

<style scoped>
.hen-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
  border-radius: 8px;
  font-size: 0.9rem;
}
.hen-row.mine { background: #fef3c7; font-weight: 600; }
.hen-row.mine .hen-names { color: #4b5563; }
.hen-place { width: 1.9em; text-align: right; color: #6b7280; font-variant-numeric: tabular-nums; }
.hen-face { width: 26px; flex-shrink: 0; }
.hen-names { display: block; color: #6b7280; font-size: 0.8rem; font-weight: 400; line-height: 1.2; }
.hen-remove { margin-top: 3px; padding: 0 6px; font-size: 0.75rem; }
.hen-carton-done { color: #b45309; }
.hen-gold {
  display: inline-block;
  width: 9px;
  height: 12px;
  border-radius: 50% 50% 50% 50% / 60% 60% 40% 40%;
  background: linear-gradient(135deg, #fff3b0, #f5b301 60%);
  box-shadow: 0 0 0 1px #d99a00;
}
</style>
