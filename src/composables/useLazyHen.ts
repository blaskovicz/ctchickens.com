import { onMounted, shallowRef, watch, type Component } from 'vue';
import { useRoute } from 'vue-router';

// The only hen code in the main bundle. Everything else about her is fetched on its own once the page
// has finished loading, and only on a page she visits. Don't import PetHen or usePetHen from anywhere
// that loads with the page, or she comes along with it.

// The pages she wanders. Never the inbox, forms, the flyer or admin.
const BROWSING_PAGES = ['home', 'directory', 'breeder-profile', 'classifieds', 'classified-detail', 'resources'];
export const isHenPage = (routeName: unknown) => BROWSING_PAGES.includes(String(routeName));

// In localStorage.
export const HEN_KEY = 'pet-hen';
export const ACCOUNT_KEY = 'pet-hen-account'; // this browser has shown a member's saved hen
export const CAME_FOR_HER = 'pet-hen-login'; // in sessionStorage: they logged in from her card

// Whether to hold her place in the top bar, so the links don't shift when she arrives.
const hasKeptHen = () => {
  try {
    if (localStorage.getItem(ACCOUNT_KEY) !== null) return true;
    const hen = JSON.parse(localStorage.getItem(HEN_KEY) ?? '{}')?.hen;
    return !!hen && hen.saved !== true;
  } catch { return false; }
};

const whenPageIsReady = (go: () => void) => {
  const onceIdle = () => ('requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 5_000 }) : setTimeout(go, 1_500));
  if (document.readyState === 'complete') onceIdle();
  else window.addEventListener('load', onceIdle, { once: true });
};

export function useLazyHen() {
  const route = useRoute();
  const PetHen = shallowRef<Component | null>(null);
  let asked = false;

  const fetchHen = () => {
    if (asked || !isHenPage(route.name)) return;
    asked = true;
    whenPageIsReady(() => {
      // If it fails, the site just doesn't have a hen today.
      import('../components/PetHen.vue').then(hen => { PetHen.value = hen.default; }, () => {});
    });
  };
  onMounted(() => {
    fetchHen();
    watch(() => route.name, fetchHen);
  });

  return { PetHen, keptHen: hasKeptHen() };
}
