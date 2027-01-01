import { createRouter, createWebHistory, START_LOCATION } from 'vue-router';
import HomeView from '../views/HomeView.vue';
import DirectoryView from '../views/DirectoryView.vue';
import ResourcesView from '../views/ResourcesView.vue';
import VerifyEmailView from '../views/VerifyEmailView.vue';
import { trackEvent } from '../firebase';
import { openOldLink, translateOldLink } from '../composables/useOldLink';
import { setPageTitle } from '../composables/usePageTitle';

declare module 'vue-router' {
  interface RouteMeta { title?: string }
}

openOldLink();

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView
    },
    {
      path: '/index.html',
      redirect: '/'
    },
    {
      path: '/about',
      redirect: '/resources'
    },
    {
      path: '/directory',
      name: 'directory',
      meta: { title: 'Directory' },
      component: DirectoryView
    },
    {
      path: '/products',
      redirect: '/resources'
    },
    {
      path: '/resources',
      name: 'resources',
      meta: { title: 'Resources' },
      component: ResourcesView
    },
    {
      path: '/get-listed/:slug?',
      name: 'get-listed',
      meta: { title: 'Get Listed' },
      component: () => import('../views/BreederSignupView.vue')
    },
    {
      path: '/legal',
      name: 'legal',
      meta: { title: 'Terms and Privacy' },
      component: () => import('../views/LegalView.vue')
    },
    {
      path: '/directory/:slug',
      name: 'breeder-profile',
      meta: { title: 'Directory Listing' },
      component: () => import('../views/BreederProfileView.vue')
    },
    {
      path: '/directory/:slug/flyer',
      name: 'farm-flyer',
      meta: { title: 'Flyer' },
      component: () => import('../views/FarmFlyerView.vue')
    },
    {
      path: '/directory/:slug/edit',
      name: 'breeder-edit',
      meta: { title: 'Edit Profile' },
      component: () => import('../views/BreederEditView.vue')
    },
    {
      path: '/classified',
      name: 'classifieds',
      meta: { title: 'Classifieds' },
      component: () => import('../views/ClassifiedsView.vue')
    },
    {
      path: '/classified/new',
      name: 'classified-new',
      meta: { title: 'Post a Classified' },
      component: () => import('../views/NewClassifiedView.vue')
    },
    {
      path: '/classified/:docId',
      name: 'classified-detail',
      meta: { title: 'Classified' },
      component: () => import('../views/ClassifiedDetailView.vue')
    },
    {
      path: '/inbox/:threadId?',
      name: 'inbox',
      meta: { title: 'Inbox' },
      component: () => import('../views/InboxView.vue')
    },
    {
      path: '/admin/inbox',
      name: 'admin-inbox',
      meta: { title: 'Admin Inbox' },
      component: () => import('../views/AdminInboxView.vue')
    },
    {
      path: '/admin/email',
      name: 'admin-email',
      meta: { title: 'Admin Email' },
      component: () => import('../views/AdminEmailView.vue')
    },
    {
      path: '/admin/memberships',
      name: 'admin-memberships',
      meta: { title: 'Memberships' },
      component: () => import('../views/AdminMembershipsView.vue')
    },
    {
      path: '/admin/activity',
      name: 'admin-activity',
      meta: { title: 'Activity' },
      component: () => import('../views/AdminActivityView.vue')
    },
    {
      path: '/profile',
      name: 'user-profile',
      meta: { title: 'My Profile' },
      component: () => import('../views/UserProfileView.vue')
    },
    {
      path: '/verify-email',
      name: 'verify-email',
      meta: { title: 'Verify Email' },
      // Not loaded separately: the address has to be cleared before Analytics starts, and
      // reloading after a failed download would lose the token.
      component: VerifyEmailView
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      meta: { title: 'Page Not Found' },
      component: () => import('../views/NotFoundView.vue')
    }
  ],
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) {
      return savedPosition;
    }
    // Picking a tag jumps to the results; clearing it leaves the page where it is.
    if (to.name === 'directory' && to.query.tag) {
      return { el: '#directory-results', top: 16 };
    }
    if (to.name === 'directory' && from.name === 'directory' && from.query.tag) {
      return false;
    }
    // Changing a filter only changes the query.
    if (to.name === 'admin-activity' && from.name === 'admin-activity') return false;
        if (to.hash) {
      return { el: to.hash, behavior: 'smooth' };
    }
    const sections = ['/resources'];
    if (sections.includes(to.path)) {
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve({ el: `#${to.path.substring(1)}`, behavior: 'smooth' });
        }, 100);
      });
    }
    return { top: 0 };
  }
});

router.beforeEach((to) => {
  const oldLink = translateOldLink(to.fullPath);
  const address = oldLink ?? to.fullPath;
  const { name, path, query, hash } = router.resolve(address);

  // Verification links carry an email address and a token. Take them out of the address before
  // anything can record it. VerifyEmailView reads them from the history state.
  if (name === 'verify-email' && /[?#]/.test(address)) {
    // Not the parsed hash, which is already decoded and so loses a "+" in the email address.
    const params = new URLSearchParams(address.replace(/^[^?#]*[?#]/, '').replace('#', '&'));
    return { name, replace: true, state: { verify: Object.fromEntries(params) } };
  }
  // An old link followed while the site is open. Replacing it keeps Back working.
  if (oldLink) return { path, query, hash, replace: true };
});

const reloadKey = (path: string) => `chunk-error-reload:${path}`;

router.onError((error, to) => {
  const isChunkLoadError =
    error.message.includes('Failed to fetch dynamically imported module') ||
    error.message.includes('Importing a module script failed') ||
    error.message.includes('Unable to preload CSS');
  // Once per page until it opens, so an out-of-date copy of the site can't reload forever.
  const key = reloadKey(to.path);
  if (isChunkLoadError && !sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, '1');
    try { trackEvent('chunk_load_error_reload', { path: to.fullPath }); } catch (_) {}
    // Assigning the current address only scrolls when it has an anchor.
    if (window.location.href === window.location.origin + to.fullPath) window.location.reload();
    else window.location.assign(to.fullPath);
  }
});

router.afterEach((to, _from, failure) => {
  if (!failure) sessionStorage.removeItem(reloadKey(to.path));
});

router.afterEach((to, from, failure) => {
  // A listing sets its own title, so leave it when only the query or anchor changed.
  if (!failure && (from === START_LOCATION || to.path !== from.path)) setPageTitle(to.meta.title);
});

router.afterEach((to, from) => {
  // Filtering the directory by tag only changes the query, so it isn't a new page view.
  if (to.name === 'directory' && from.name === 'directory') {
    if (to.query.tag) trackEvent('filter_by_tag', { tag: to.query.tag });
    return;
  }
  if (to.name === 'admin-activity' && from.name === 'admin-activity') return;
  trackEvent('page_view', {
    page_path: to.fullPath,
    page_title: to.name?.toString() ?? to.path,
  });
});

export default router;