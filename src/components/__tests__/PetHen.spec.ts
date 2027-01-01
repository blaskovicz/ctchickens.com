import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HEN_NAMES } from '../../henNames';
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { createStore } from 'vuex';

vi.mock('../../firebase', () => ({ trackEvent: vi.fn(), db: {}, functions: {} }));
vi.mock('../../composables/useHenAccount', async () => (await import('../../__tests__/fake-hen-account')).makeFakeAccount());
vi.mock('../../composables/useCluck', () => ({ cluck: vi.fn(), clearThroat: vi.fn() }));

const page = { template: '<div/>' };
const loginWithFacebook = vi.fn();
const store = createStore({ getters: { isAdmin: () => false }, actions: { loginWithFacebook: () => loginWithFacebook() } });
let wrapper: VueWrapper;

// Loaded fresh each time, because the hen is read from storage once.
async function visit(path: string) {
  vi.resetModules();
  const { default: PetHen } = await import('../PetHen.vue');
  const history = createMemoryHistory();
  history.replace(path);
  const router = createRouter({
    history,
    routes: [
      { path: '/', name: 'home', component: page },
      { path: '/directory', name: 'directory', component: page },
      { path: '/inbox', name: 'inbox', component: page },
    ],
  });
  // Like the real site, which mounts before the first page has opened.
  wrapper = mount(PetHen, { global: { plugins: [router, store] }, attachTo: document.body });
  await router.isReady();
  return router;
}
const wait = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); };
const button = (text: string) => wrapper.findAll('button').find(b => b.text() === text)!;
const walking = () => wrapper.find('.hen-walker').exists();

describe('PetHen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    document.elementsFromPoint = () => [];
  });
  afterEach(() => {
    wrapper.unmount();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('walks by once per visit, after a while', async () => {
    const router = await visit('/');
    await wait(19_000);
    expect(walking()).toBe(false);
    await wait(1_500);
    expect(walking()).toBe(true);
    await wrapper.find('.hen-walker').trigger('animationend');
    expect(walking()).toBe(false);
    await router.push('/directory');
    await wait(60_000);
    expect(walking()).toBe(false);
  });

  it('stays out of the inbox, and leaves when you go there', async () => {
    const router = await visit('/inbox');
    await wait(60_000);
    expect(walking()).toBe(false);
    await router.push('/');
    await wait(21_000);
    expect(walking()).toBe(true);
    await router.push('/inbox');
    await flushPromises();
    expect(walking()).toBe(false);
  });

  it('waits until you finish typing', async () => {
    await visit('/');
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    await wait(40_000);
    expect(walking()).toBe(false);
    field.blur();
    await wait(5_500);
    expect(walking()).toBe(true);
  });

  it('lets taps through while she passes over a button', async () => {
    await visit('/');
    const under = document.body.appendChild(document.createElement('button'));
    await wait(20_500);
    document.elementsFromPoint = () => [under];
    await wait(200);
    expect(wrapper.find('.hen-walker').classes()).toContain('over-control');
  });

  it('goes by the name in the box if nobody types one', async () => {
    await visit('/');
    await wait(20_500);
    await wrapper.find('.hen-walker').trigger('click');
    await wait(1_000);
    const suggested = wrapper.find('#hen-name').attributes('placeholder')!;
    expect(HEN_NAMES).toContain(suggested);
    await wrapper.find('#hen-name').setValue('  ');
    await wrapper.find('form').trigger('submit');
    expect(wrapper.find('h2').text()).toBe(suggested);
  });

  it('can be tapped, named and looked after until she lays', async () => {
    await visit('/');
    await wait(20_500);
    await wrapper.find('.hen-walker').trigger('click');
    expect(wrapper.text()).toContain('BAWK!');
    await wait(1_000);
    const arrived = wrapper.find('h2').text();
    await button('Try another breed').trigger('click');
    expect(wrapper.find('h2').text()).not.toBe(arrived);
    const breed = wrapper.find('h2').text().replace(/^An? (.*) has wandered in$/, '$1');
    await wrapper.find('#hen-name').setValue('Dolly');
    await wrapper.find('form').trigger('submit');
    for (const [action, doing] of [['Feed', 'eat'], ['Water', 'drink'], ['Pet', 'ruffle']] as const) {
      await button(action).trigger('click');
      expect(wrapper.find('.hen').classes()).toContain(`hen-${doing}`);
      expect(wrapper.find('.bowl').exists()).toBe(action !== 'Pet');
    }
    expect(wrapper.find('h2').text()).toBe('Dolly');
    expect(wrapper.text()).toContain('1 year old');
    expect(wrapper.text()).toContain(breed);
    expect(wrapper.find('.hen-news').text()).toMatch(/^She laid a/);
    expect(wrapper.findAll('.hen-cup .hen-egg')).toHaveLength(0);
    await wrapper.find('.hen-laid').trigger('click');
    expect(wrapper.find('.hen-laid').exists()).toBe(false);
    expect(wrapper.find('.hen-news').text()).toBe("You're now: Egg Finder!");
    expect(wrapper.text()).toContain('5 more eggs to Half-Dozen Hero');
    await wrapper.find('.hen-cup button').trigger('click');
    expect(wrapper.find('.hen-news').text()).not.toContain('Egg Finder');
    expect(wrapper.findAll('.hen-cup .hen-egg')).toHaveLength(1);

    // She's had enough for now.
    const fedAt = () => JSON.parse(localStorage.getItem('pet-hen')!).hen.caredAt.food;
    const before = fedAt();
    await wait(60_000);
    const feed = wrapper.find('[aria-label="Feed, ready in 6h"]');
    await feed.trigger('click');
    expect(wrapper.find('.hen-news').text()).toContain("She's stuffed");
    expect(wrapper.find('.bowl').exists()).toBe(false);
    expect(fedAt()).toBe(before);
    vi.setSystemTime(Date.now() + 6 * 60 * 60_000);
    await wait(60_000);
    expect(feed.text()).toBe('Feed');

    wrapper.unmount();
    await visit('/');
    expect(JSON.parse(localStorage.getItem('pet-hen')!).hen).toMatchObject({ name: 'Dolly', eggs: [expect.any(String)], collected: 1 });
  });

  it('stays away for good once shooed', async () => {
    await visit('/');
    await wait(20_500);
    await wrapper.find('.hen-walker').trigger('click');
    await wait(1_000);
    await button('Shoo').trigger('click');
    expect(wrapper.find('.hen-card').exists()).toBe(false);

    wrapper.unmount();
    sessionStorage.clear();
    await visit('/');
    await wait(60_000);
    expect(walking()).toBe(false);
  });

  it('keeps herself busy while her card is open', async () => {
    await visit('/');
    const { usePetHen } = await import('../../composables/usePetHen');
    usePetHen().openCard();
    await flushPromises();
    const doing = () => wrapper.find('.hen').classes().find(c => c.startsWith('hen-'));
    const seen = new Set<string | undefined>();
    for (let i = 0; i < 300; i++) { await wait(500); seen.add(doing()); }
    expect([...seen].sort()).toEqual(['hen-flap', 'hen-idle', 'hen-look', 'hen-peck', 'hen-ruffle', 'hen-scratch']);

    await wait(5_000);
    while (doing() !== 'hen-idle') await wait(100);
    await wrapper.find('.hen-portrait').trigger('click');
    expect(doing()).not.toBe('hen-idle');
  });

  it('flies into her card from where she was tapped', async () => {
    const flight: { onfinish?: () => void } = {};
    const animate = vi.fn(() => flight);
    (Element.prototype as any).animate = animate;
    try {
      await visit('/');
      await wait(20_500);
      await wrapper.find('.hen-walker').trigger('click');
      await wait(1_000);
      expect(animate).toHaveBeenCalledOnce();
      expect(walking()).toBe(false);
      expect(wrapper.find('.hen-flyer').exists()).toBe(true);
      expect(wrapper.find('.hen-portrait').classes()).toContain('away');
      flight.onfinish!();
      await flushPromises();
      expect(wrapper.find('.hen-flyer').exists()).toBe(false);
      expect(wrapper.find('.hen-portrait').classes()).not.toContain('away');
    } finally {
      delete (Element.prototype as any).animate;
    }
  });

  it('can be petted again and again, until she makes a scene', async () => {
    const at = Date.now();
    const hen = { name: 'Dolly', breed: 'silkie', caredAt: { food: at, water: at, love: at }, eggs: [], lastEggDay: new Date().toDateString() };
    localStorage.setItem('pet-hen', JSON.stringify({ hen, shooed: false }));
    await visit('/');
    const { usePetHen } = await import('../../composables/usePetHen');
    usePetHen().openCard();
    await flushPromises();
    const said: string[] = [];
    for (let i = 0; i < 9; i++) {
      // Her button and tapping her both count.
      await (i % 2 ? button('Pet') : wrapper.find('.hen-portrait')).trigger('click');
      said.push(wrapper.find('.hen-news').text());
      await wait(300);
    }
    expect(said.every((line, i) => line !== said[i - 1])).toBe(true);
    expect(said.findIndex(line => line.startsWith('BAWK!'))).toBe(7);
  });

  it('explains itself when a kept hen is sent to roost', async () => {
    const hen = { name: 'Dolly', breed: 'silkie', caredAt: { food: 0, water: 0, love: 0 }, eggs: ['cream'], lastEggDay: null };
    localStorage.setItem('pet-hen', JSON.stringify({ hen, shooed: false }));
    await visit('/');
    const { usePetHen } = await import('../../composables/usePetHen');
    usePetHen().openCard();
    await flushPromises();
    await button('Time to roost for the night').trigger('click');
    expect(wrapper.find('.hen-news').text()).toBe("She's on the roost until you let her out. Visit her at the top of the page.");
    expect(button('Time to free range')).toBeTruthy();
    await wrapper.find('.hen-close').trigger('click');
    await wait(60_000);
    expect(walking()).toBe(false);
    expect(JSON.parse(localStorage.getItem('pet-hen')!)).toMatchObject({ hen: { name: 'Dolly', eggs: ['cream'] }, shooed: true });
  });

  describe('once she has been kept', () => {
    const keep = (shooed: boolean, at = 0) => {
      const hen = { name: 'Dolly', breed: 'silkie', caredAt: { food: at, water: at, love: at }, eggs: [], lastEggDay: new Date().toDateString() };
      localStorage.setItem('pet-hen', JSON.stringify({ hen, shooed }));
    };
    const openCard = async () => {
      const { usePetHen } = await import('../../composables/usePetHen');
      usePetHen().openCard();
      await flushPromises();
    };

    it('hops down and walks off when her card closes, then comes back in a few minutes', async () => {
      keep(false);
      const router = await visit('/');
      await openCard();
      await wrapper.find('.hen-close').trigger('click');
      await flushPromises();
      expect(wrapper.find('.hen-walker').classes()).toContain('leaving');
      await wrapper.find('.hen-walker').trigger('animationend');
      expect(walking()).toBe(false);
      await wait(100_000);
      await router.push('/directory'); // doesn't start the wait over
      await wait(75_000);
      expect(walking()).toBe(false);
      await wait(10_000);
      expect(walking()).toBe(true);
      expect(wrapper.find('.hen-walker').classes()).not.toContain('leaving');
    });

    it('goes straight back to her card if tapped on the way out', async () => {
      keep(false);
      await visit('/');
      await openCard();
      await wrapper.find('.hen-close').trigger('click');
      await flushPromises();
      await wrapper.find('.hen-walker').trigger('click');
      await wait(1_000);
      expect(walking()).toBe(false);
      expect(wrapper.find('.hen-card').exists()).toBe(true);
    });

    const doing = () => wrapper.find('.hen-portrait .hen').classes().find(c => c.startsWith('hen-'));
    const status = () => wrapper.find('.hen-news').text();

    it('sleeps on the roost, and goes back to sleep after being bothered', async () => {
      keep(true, Date.now());
      await visit('/');
      await openCard();
      expect([doing(), status()]).toEqual(['hen-sleep', 'Dolly is asleep. Mostly.']);
      await wait(60_000);
      expect(doing()).toBe('hen-sleep');
      await button('Pet').trigger('click');
      expect(doing()).toBe('hen-peek');
      await wait(10_000);
      expect([doing(), status()]).toEqual(['hen-sleep', 'Dolly is asleep. Mostly.']);
    });

    it('gets down from the roost to eat, and says when she is hungry', async () => {
      keep(true);
      await visit('/');
      await openCard();
      expect(status()).toBe('Dolly is pecking at your shoelaces.');
      const perched = () => wrapper.find('.hen-portrait').classes().includes('perched');
      expect(perched()).toBe(true);
      await button('Feed').trigger('click');
      expect([doing(), perched()]).toEqual(['hen-eat', false]);
      await wait(3_100);
      expect([doing(), perched()]).toEqual(['hen-sleep', true]);
    });

    it('forages by day, and turns things up', async () => {
      keep(false, Date.now());
      await visit('/');
      await openCard();
      expect(status()).toBe('Dolly is out looking for bugs.');
      const seen = new Set<string>();
      // Long enough that luck can't spoil it.
      for (let i = 0; i < 500; i++) { await wait(1_000); seen.add(status()); }
      expect(seen.size).toBeGreaterThan(2);
      expect(wrapper.find('.hen-yard').classes()).not.toContain('night');
      await button('Time to roost for the night').trigger('click');
      expect(wrapper.find('.hen-yard').classes()).toContain('night');
      await wait(2_000);
      expect(doing()).toBe('hen-sleep');
    });

    it('only walks once at a time, however long her card was open', async () => {
      keep(false);
      await visit('/');
      await openCard();
      const { trackEvent } = await import('../../firebase');
      vi.mocked(trackEvent).mockClear();
      const walks = () => vi.mocked(trackEvent).mock.calls.filter(([name]) => name === 'hen_walked').length;
      await wait(41_000); // well past when her first walk was due
      await wrapper.find('.hen-close').trigger('click');
      await flushPromises();
      const way = wrapper.find('.hen-walker').classes();
      expect(way).toContain('leaving');
      await wait(6_000); // when the old timer would have tried again
      expect(wrapper.find('.hen-walker').classes()).toEqual(way);
      expect(walks()).toBe(0); // leaving her card doesn't count as one
      await wrapper.find('.hen-walker').trigger('animationend');
      await wait(60_000);
      expect(walking()).toBe(false);
    });

    it('stays in if another tab has put her on the roost', async () => {
      keep(false);
      await visit('/');
      await wait(10_000);
      keep(true);
      window.dispatchEvent(new StorageEvent('storage', { key: 'pet-hen' }));
      await wait(60_000);
      expect(walking()).toBe(false);
    });

    it('stays away from an out of date tab, and never touches the newer save', async () => {
      const newer = '{"v":2,"hens":[{"name":"Dolly"},{"name":"Reba"}]}';
      localStorage.setItem('pet-hen', newer);
      await visit('/');
      await wait(60_000);
      expect(walking()).toBe(false);
      wrapper.unmount();

      // And when the newer save turns up while her card is open.
      keep(false);
      await visit('/');
      await openCard();
      localStorage.setItem('pet-hen', newer);
      await button('Feed').trigger('click');
      await flushPromises();
      expect(wrapper.find('.hen-card').exists()).toBe(false);
      expect(localStorage.getItem('pet-hen')).toBe(newer);
    });

    it('can still be fed when the browser will not save', async () => {
      keep(false);
      await visit('/');
      await openCard();
      const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
      try {
        for (const action of ['Feed', 'Water']) await button(action).trigger('click');
        expect(wrapper.find('[aria-label="Feed, ready in 6h"]').exists()).toBe(true);
        expect(wrapper.find('[aria-label="Water, ready in 3h"]').exists()).toBe(true);
      } finally {
        full.mockRestore();
      }
    });

    it('counts walks, card visits and roosting separately from being shooed', async () => {
      keep(false);
      await visit('/');
      const { trackEvent } = await import('../../firebase');
      vi.mocked(trackEvent).mockClear();
      await wait(20_500);
      await wrapper.find('.hen-walker').trigger('click');
      await wait(1_000);
      await button('Time to roost for the night').trigger('click');
      expect(vi.mocked(trackEvent).mock.calls).toEqual([
        ['hen_walked', { kept: true }], ['hen_tapped'], ['hen_card_opened', { from: 'walk', kept: true, saved: false }], ['hen_roosted'],
      ]);
    });

    it('heads out when let off the roost', async () => {
      keep(true);
      await visit('/');
      await openCard();
      await button('Time to free range').trigger('click');
      await wrapper.find('.hen-close').trigger('click');
      await flushPromises();
      expect(walking()).toBe(true);
    });
  });
});
