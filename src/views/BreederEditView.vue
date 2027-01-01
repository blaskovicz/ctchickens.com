<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useStore } from 'vuex';
import { db, storage, trackEvent } from '../firebase';
import { ref as storageRef, deleteObject } from 'firebase/storage';
import ProfileImageEditor from '../components/ProfileImageEditor.vue';
import LoadFailed from '../components/LoadFailed.vue';
import MarkdownContent from '../components/MarkdownContent.vue';
import { MAX_TAG_LENGTH, dedupeTags, normalizeTag, suggestTags, summarizeTags } from '../composables/useTags';
import type { ProfileImageEditorExposed } from '../components/ProfileImageEditor.vue';
import { 
  doc, setDoc, deleteDoc, serverTimestamp, writeBatch,
  Timestamp, collection, query, where, orderBy, limit
} from 'firebase/firestore';
import { isRefused, readOnce } from '../firestoreReads';
import { 
  useToast, 
  BAlert, BBadge, BButton, BCard, BFormInput, BFormTextarea, BSpinner, BModal, BFormSelect
} from 'bootstrap-vue-next';

const route = useRoute();
const router = useRouter();
const store = useStore();
const { create } = useToast();

const slug = route.params.slug as string;
const isAdmin = computed(() => store.getters.isAdmin);
const user = computed(() => store.getters.currentUser);

const isLoading = ref(true);
const isSaving = ref(false);
const isDiscarding = ref(false);
const showDiscardModal = ref(false);
const discardReason = ref('');
const showPublishModal = ref(false);
const error = ref<string | null>(null);
const loadFailed = ref(false);
const liveData = ref<any | null>(null); // Store the actual live document
const initialData = ref<any | null>(null); // Store the initial form data for comparison
const initialAdminFields = ref<any | null>(null); // Store the initial admin fields for comparison
const hasPendingDraft = ref(false);
const isLocked = ref(true); // Admin-only: Lock fields during review

const profileImageEditorRef = ref<ProfileImageEditorExposed | null>(null);

// Local state for the tag input box
const tagInput = ref('');
const tagSuggestions = computed(() =>
  suggestTags(summarizeTags(store.getters.allBreeders), tagInput.value, formData.value.offerings.searchTags)
);
const showDescriptionPreview = ref(false);

const toggleLock = () => {
  isLocked.value = !isLocked.value;
};

// Form Data (The Editor State)
const formData = ref({
  profile: { businessName: '', memberType: '', town: '', contactEmail: '', website: '' },
  offerings: { description: '', searchTags: [] as string[] },
  media: { logoUrl: '', galleryUrls: [] as string[], logoStoragePath: null as string | null, galleryStoragePaths: [] as string[] },
  account: { ownerUid: '', status: 'draft' }
});

// Admin-only fields
const adminFields = ref({
  foundingMember: null as number | null
});

const breederTypeOptions = [
  { value: 'breeder', text: 'Breeder' },
  { value: 'hobbyist', text: 'Hobbyist' },
  { value: 'farm', text: 'Farm' },
  { value: 'hatchery', text: 'Hatchery' },
  { value: 'supplier', text: 'Supplier' },
  { value: 'rescue', text: 'Rescue' },
  { value: 'other', text: 'Other' }
];

const DRAFT_PROFILE_HISTORY = 'draft_profile_history';

/** Doc id uses client millis (Firestore document paths cannot use FieldValue.serverTimestamp()). */
const newDraftHistoryDocId = (farmSlug: string) =>
  `${farmSlug}_${Timestamp.now().toMillis()}`;

async function recordDraftProfileHistory(
  farmSlug: string,
  snapshot: Record<string, unknown>,
  draftMeta: { status: 'published' | 'discarded'; discard_reason?: string | null; first_publish?: boolean }
) {
  const id = newDraftHistoryDocId(farmSlug);
  const archivedAt = serverTimestamp();
  const meta: Record<string, unknown> = {
    status: draftMeta.status,
    archivedAt,
    updatedAt: snapshot.updatedAt || (snapshot.account as any)?.updatedAt || null,
    draft_owner_id: snapshot.draft_owner_uid || (snapshot.account as any)?.ownerUid || null
  };
  const reason = draftMeta.discard_reason?.trim();
  if (reason) meta.discard_reason = reason;
  if (draftMeta.first_publish) meta.first_publish = true;
  await setDoc(doc(db, DRAFT_PROFILE_HISTORY, id), {
    slug: farmSlug,
    draft_meta: meta,
    snapshot
  });
  await pruneDraftProfileHistory(farmSlug);
}

async function pruneDraftProfileHistory(farmSlug: string) {
  const q = query(
    collection(db, DRAFT_PROFILE_HISTORY),
    where('slug', '==', farmSlug),
    orderBy('draft_meta.archivedAt', 'desc'),
    limit(100)
  );
  const snap = await readOnce(q);
  const toDelete = snap.docs.slice(10);
  await Promise.all(toDelete.map((d) => deleteDoc(d.ref)));
}

const hasChanges = computed(() => {
  if (!initialData.value) return false;
  const dataChanged = JSON.stringify(formData.value) !== JSON.stringify(initialData.value);
  const adminChanged = isAdmin.value ? JSON.stringify(adminFields.value) !== JSON.stringify(initialAdminFields.value) : false;
  return dataChanged || adminChanged;
});

const handleDiscard = async () => {
  isDiscarding.value = true;
  try {
    const draftRef = doc(db, 'draft_profiles', slug);
    const draftSnap = await readOnce(draftRef);
    if (draftSnap.exists() && isAdmin.value) {
      try {
        await recordDraftProfileHistory(slug, draftSnap.data() as Record<string, unknown>, {
          status: 'discarded',
          discard_reason: discardReason.value || null
        });
      } catch (histErr: any) {
        console.error(histErr);
        create?.({
          body: `Draft history not saved (${histErr.message}). Draft was not discarded.`,
          variant: 'danger'
        });
        return;
      }
    }
    // Clean up Storage files that exist in the draft but not in the live doc
    if (draftSnap.exists()) {
      const draftMedia = draftSnap.data().media || {};
      const liveMedia = liveData.value?.media || {};
      const livePaths = new Set([
        liveMedia.logoStoragePath,
        ...(liveMedia.galleryStoragePaths || [])
      ].filter(Boolean));
      const orphans: string[] = [];
      if (draftMedia.logoStoragePath && !livePaths.has(draftMedia.logoStoragePath)) {
        orphans.push(draftMedia.logoStoragePath);
      }
      for (const p of (draftMedia.galleryStoragePaths || [])) {
        if (p && !livePaths.has(p)) orphans.push(p);
      }
      await Promise.all(orphans.map(p =>
        deleteObject(storageRef(storage, p)).catch(() => {})
      ));
    }

    await deleteDoc(draftRef);

    profileImageEditorRef.value?.discardPending();
    store.commit('REMOVE_DRAFT', slug);

    if (liveData.value) {
      // Revert Editor to Live State
      formData.value = JSON.parse(JSON.stringify(liveData.value));
      hasPendingDraft.value = false;
      showDiscardModal.value = false;
      discardReason.value = '';
      
      // Also reset initial state so hasChanges is correct
      initialData.value = JSON.parse(JSON.stringify(liveData.value));
      if (isAdmin.value) {
        adminFields.value = {
          foundingMember: liveData.value.account?.foundingMember || null
        };
        initialAdminFields.value = JSON.parse(JSON.stringify(adminFields.value));
      }
      create?.({ body: "Pending draft discarded. Editor reset to live version.", variant: 'info' });
    } else {
      // Net new listing discarded, nothing to revert to
      create?.({ body: "Pending draft for new listing discarded.", variant: 'info' });
      router.push('/admin/inbox');
    }
  } catch (e: any) {
    create?.({ body: "Discard error: " + e.message, variant: 'danger' });
  } finally {
    isDiscarding.value = false;
  }
};

onMounted(async () => {
  // Suggestions come from tags other members already use
  if (store.getters.allBreeders.length === 0) store.dispatch('fetchDirectory');
  try {
    // 1. Fetch the LIVE data
    const docRef = doc(db, 'directory_members', slug);
    const docSnap = await readOnce(docRef);

    if (docSnap.exists()) {
      const data = docSnap.data();
      // Normalize data to ensure objects and arrays exist
      if (!data.offerings) data.offerings = {};
      if (!data.offerings.searchTags) data.offerings.searchTags = [];
      if (!data.media) data.media = {};
      if (!data.media.galleryUrls) data.media.galleryUrls = [];
      if (data.media.logoStoragePath === undefined) data.media.logoStoragePath = null;
      if (!data.media.galleryStoragePaths) data.media.galleryStoragePaths = [];
      
      liveData.value = data;
      
      // Default: Initialize editor with live data
      formData.value = JSON.parse(JSON.stringify(liveData.value));
      formData.value.profile.memberType = (formData.value.profile.memberType || '').toLowerCase();
      
      adminFields.value = {
        foundingMember: liveData.value.account?.foundingMember || null
      };
    }

    // 2. Check for an existing draft
    const draftRef = doc(db, 'draft_profiles', slug);
    const draftSnap = await readOnce(draftRef);
    
    if (draftSnap.exists()) {
      const draftData = draftSnap.data();

      // REDIRECT RULE: If listing is draft-only and user is not admin, send to status page
      if (!docSnap.exists() && !isAdmin.value) {
        console.log("Redirecting non-admin from draft-only editor to status page.");
        router.replace(`/get-listed/${slug}`);
        return;
      }

      // Normalize draft data
      if (!draftData.offerings) draftData.offerings = {};
      if (!draftData.offerings.searchTags) draftData.offerings.searchTags = [];
      if (!draftData.media) draftData.media = {};
      if (!draftData.media.galleryUrls) draftData.media.galleryUrls = [];
      if (draftData.media.logoStoragePath === undefined) draftData.media.logoStoragePath = null;
      if (!draftData.media.galleryStoragePaths) draftData.media.galleryStoragePaths = [];
      
      if (!draftData.account) {
        draftData.account = liveData.value ? JSON.parse(JSON.stringify(liveData.value.account)) : {
          ownerUid: draftData.draft_owner_uid || '',
          status: 'draft',
          isVerified: false,
          foundingMember: null
        };
      }

      formData.value = JSON.parse(JSON.stringify(draftData));
      formData.value.profile.memberType = (formData.value.profile.memberType || '').toLowerCase();
      hasPendingDraft.value = true;
      
      if (isAdmin.value) {
        adminFields.value = {
          foundingMember: draftData.account?.foundingMember ?? adminFields.value.foundingMember
        };
      }
    } else if (!docSnap.exists()) {
      error.value = "Listing not found.";
    }

    // Set initial data for "hasChanges" tracking
    initialData.value = JSON.parse(JSON.stringify(formData.value));
    initialAdminFields.value = JSON.parse(JSON.stringify(adminFields.value));

  } catch (e: any) {
    if (isRefused(e)) error.value = e.message;
    else loadFailed.value = true;
  } finally {
    isLoading.value = false;
  }
});

// Helper to check if editor value differs from LIVE data
const isDifferentFromLive = (section: string, field: string) => {
  if (!liveData.value) return false;
  const currentVal = (formData.value[section as keyof typeof formData.value] as any)[field];
  const liveVal = (liveData.value[section] || {})[field];
  
  // Handle arrays (tags) or strings with normalization for comparison
  if (Array.isArray(liveVal) || Array.isArray(currentVal)) {
    return JSON.stringify(currentVal || []) !== JSON.stringify(liveVal || []);
  }
  return currentVal !== liveVal;
};

// Helper to revert one field back to the live value
const revertToLive = (section: string, field: string) => {
  if (isAdmin.value && hasPendingDraft.value && isLocked.value) return;
  if (!liveData.value) return;
  const original = (liveData.value[section] || {})[field];
  // Use deep cloning to prevent reference sharing between liveData and formData
  (formData.value[section as keyof typeof formData.value] as any)[field] = 
    (typeof original === 'object' && original !== null) ? JSON.parse(JSON.stringify(original)) : original;
};

const isAdminFieldDifferent = (field: 'memberType' | 'foundingMember') => {
  if (!liveData.value) return false;
  if (field === 'memberType') {
    const current = (formData.value.profile.memberType || '').toLowerCase();
    const live = (liveData.value.profile?.memberType || '').toLowerCase();
    return current !== live;
  }

  const current = adminFields.value[field];
  const live = liveData.value.account?.[field];
  return (current ?? null) !== (live ?? null);
};

const revertAdminFieldToLive = (field: 'memberType' | 'foundingMember') => {
  if (isAdmin.value && hasPendingDraft.value && isLocked.value) return;
  if (!liveData.value) return;
  if (field === 'memberType') {
    formData.value.profile.memberType = (liveData.value.profile?.memberType || '').toLowerCase();
    return;
  }
  adminFields.value.foundingMember = liveData.value.account?.foundingMember ?? null;
};

const formatBreederTypeLabel = (value: string | null | undefined) => {
  if (!value) return '(none)';
  return value.charAt(0).toUpperCase() + value.slice(1);
};

/** Flatten nested objects/arrays to dot/bracket paths for diff display */
const flattenForDiff = (obj: unknown, prefix = ''): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  if (obj === null || obj === undefined) {
    if (prefix) out[prefix] = obj;
    return out;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => {
      const p = `${prefix}[${i}]`;
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        Object.assign(out, flattenForDiff(item, p));
      } else {
        out[p] = item;
      }
    });
    return out;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (v !== null && typeof v === 'object') {
        if (Array.isArray(v)) {
          v.forEach((item, i) => {
            const ap = `${p}[${i}]`;
            if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
              Object.assign(out, flattenForDiff(item, ap));
            } else {
              out[ap] = item;
            }
          });
        } else {
          Object.assign(out, flattenForDiff(v, p));
        }
      } else {
        out[p] = v;
      }
    }
    return out;
  }
  if (prefix) out[prefix] = obj;
  return out;
};

const DIFF_VALUE_MAX = 200;
const formatDiffValue = (v: unknown): string => {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  try {
    const s = JSON.stringify(v);
    if (s.length > DIFF_VALUE_MAX) return s.slice(0, DIFF_VALUE_MAX) + '…';
    return s;
  } catch {
    return String(v);
  }
};

const DIFF_EXCLUDED_PATHS = new Set([
  'account.updatedAt',
  'updatedAt',
  // Publish logic deletes this before writing to the live doc.
  'draft_owner_uid',
  // Internal storage paths — not meaningful in a visual diff.
  'media.logoStoragePath',
]);

const GALLERY_STORAGE_PATH_RE = /^media\.galleryStoragePaths\[/;
const GALLERY_URL_PATH_RE = /^media\.galleryUrls\[\d+\]$/;

const isImageDiffPath = (path: string) =>
  path === 'media.logoUrl' || GALLERY_URL_PATH_RE.test(path);

const rawImageUrl = (v: unknown): string | null => {
  if (typeof v === 'string' && (v.startsWith('http') || v.startsWith('blob:'))) return v;
  return null;
};

type PublishDiffRow = { path: string; oldVal: string; newVal: string; oldUrl: string | null; newUrl: string | null };

const topLevelSection = (path: string): string => {
  const m = path.match(/^([a-zA-Z_][a-zA-Z0-9_]*)/);
  return m?.[1] ?? 'other';
};

const buildLiveCompareShape = () => {
  if (!liveData.value) return {};
  const shape = JSON.parse(JSON.stringify(liveData.value));

  // Normalize memberType for stable comparisons (and to match how we store draft values)
  if (shape.profile?.memberType !== undefined) {
    shape.profile.memberType = (shape.profile.memberType || '').toLowerCase();
  }

  // Ignore timestamps in the visual diff
  if (shape.account) delete shape.account.updatedAt;
  delete shape.updatedAt;

  return shape;
};

const buildProposedCompareShape = () => {
  // Clone everything from the editor state so top-level rogue keys also show up in the diff.
  // (This is visual-only; the publish write logic remains unchanged.)
  const proposed = JSON.parse(JSON.stringify(formData.value));

  if (proposed.profile?.memberType !== undefined) {
    proposed.profile.memberType = (proposed.profile.memberType || '').toLowerCase();
  }

  // Publish logic deletes this before writing to the live doc.
  delete proposed.draft_owner_uid;

  proposed.account = {
    ...JSON.parse(JSON.stringify(formData.value.account)),
    ...adminFields.value,
    status: 'published' as const
  };

  delete proposed.account?.updatedAt;
  delete proposed.updatedAt;

  return proposed;
};

const publishDiffGrouped = computed(() => {
  if (!isAdmin.value) return {} as Record<string, PublishDiffRow[]>;
  const liveShape = buildLiveCompareShape();
  const proposedShape = buildProposedCompareShape();
  if (!proposedShape) return {};
  const liveFlat = flattenForDiff(liveShape);
  const proposedFlat = flattenForDiff(proposedShape);
  const allPaths = new Set([...Object.keys(liveFlat), ...Object.keys(proposedFlat)]);
  const rows: PublishDiffRow[] = [];
  for (const path of allPaths) {
    if (DIFF_EXCLUDED_PATHS.has(path)) continue;
    if (GALLERY_STORAGE_PATH_RE.test(path)) continue;
    const a = liveFlat[path];
    const b = proposedFlat[path];
    
    // Treat null, undefined, and empty string as identical for diffing purposes
    const isNullish = (v: any) => v === null || v === undefined || v === '';
    const same = (isNullish(a) && isNullish(b)) || (JSON.stringify(a) === JSON.stringify(b));
    
    if (!same) {
      const imgPath = isImageDiffPath(path);
      rows.push({
        path,
        oldVal: formatDiffValue(a),
        newVal: formatDiffValue(b),
        oldUrl: imgPath ? rawImageUrl(a) : null,
        newUrl: imgPath ? rawImageUrl(b) : null,
      });
    }
  }
  rows.sort((x, y) => x.path.localeCompare(y.path));
  const grouped: Record<string, PublishDiffRow[]> = {};
  const order = ['profile', 'offerings', 'media', 'account'];
  for (const key of order) grouped[key] = [];
  for (const row of rows) {
    const sec = topLevelSection(row.path);
    if (!grouped[sec]) grouped[sec] = [];
    grouped[sec].push(row);
  }
  return grouped;
});

const publishDiffSectionKeys = computed(() => {
  const g = publishDiffGrouped.value;
  const baseOrder = ['profile', 'offerings', 'media', 'account'];
  const baseKeys = baseOrder.filter((k) => (g[k]?.length ?? 0) > 0);
  const remainingKeys = Object.keys(g)
    .filter((k) => !baseOrder.includes(k) && (g[k]?.length ?? 0) > 0)
    .sort((a, b) => a.localeCompare(b));
  return [...baseKeys, ...remainingKeys];
});

const hasPublishDiffChanges = computed(() =>
  publishDiffSectionKeys.value.length > 0
);

const handleSave = async (): Promise<boolean> => {
  if (!user.value) return false;
  isSaving.value = true;

  try {
    await profileImageEditorRef.value?.flushUploads();

    const payload = {
      ...formData.value,
      account: {
        ...formData.value.account,
        updatedAt: serverTimestamp()
      }
    };

    if (isAdmin.value) {
      let draftSnapshotForHistory: Record<string, unknown> | null = null;
      if (hasPendingDraft.value) {
        const draftSnap = await readOnce(doc(db, 'draft_profiles', slug));
        if (draftSnap.exists()) draftSnapshotForHistory = draftSnap.data() as Record<string, unknown>;
      }
      const livePayload = {
        ...payload,
        account: {
          ...payload.account,
          ...adminFields.value,
          status: 'published'
        }
      };
      delete (livePayload as any).draft_owner_uid;
      delete (livePayload as any).updatedAt;

      // An existing listing's owner and membership change elsewhere (claims, the Memberships
      // page), so send only the account fields changed here. The merge keeps the rest, and a
      // tab left open can't undo a claim, a verification or a founder number.
      const isNewFarm = !liveData.value;
      const { status, updatedAt } = livePayload.account;
      const foundingMember = livePayload.account.foundingMember || null;
      const founderChanged = foundingMember !== (liveData.value?.account?.foundingMember || null);
      const liveWrite = {
        ...livePayload,
        account: liveData.value
          ? { status, updatedAt, ...(founderChanged ? { foundingMember } : {}) }
          : { ownerUid: livePayload.account.ownerUid || null, isVerified: false, foundingMember, status, updatedAt }
      };

      // Atomically write live doc + delete draft so partial completion is impossible.
      const batch = writeBatch(db);
      batch.set(doc(db, 'directory_members', slug), liveWrite, { merge: true });
      if (hasPendingDraft.value) {
        batch.delete(doc(db, 'draft_profiles', slug));
      }
      await batch.commit();
      // Firestore write succeeded — safe to delete orphaned Storage files now.
      await profileImageEditorRef.value?.commitDeletes();

      // Clear local draft flag immediately — before any further async work —
      // so the UI can't get stuck in "draft pending" if navigation or store
      // refresh is slow/interrupted on mobile.
      hasPendingDraft.value = false;
      store.commit('REMOVE_DRAFT', slug);

      // History write (triggers approval email) runs after the atomic batch so
      // it only fires once both writes have committed. Best-effort — a failure
      // here doesn't roll back the publish.
      try {
        await recordDraftProfileHistory(slug, draftSnapshotForHistory ?? livePayload, { status: 'published', first_publish: isNewFarm });
      } catch (histErr: any) {
        console.error(histErr);
        create?.({
          body: `Published live, but history archive failed: ${histErr.message}`,
          variant: 'warning'
        });
      }

      // REFRESH STORE: Update the local Vuex store with the newly published data.
      // Already published, so failing to refresh isn't a publish error.
      await store.dispatch('fetchBreeder', slug).catch(() => {});

      create?.({ body: "Changes published successfully!", variant: 'success' });
    } else {
      const draftPayload = {
        ...payload,
        draft_owner_uid: user.value.uid,
        updatedAt: serverTimestamp()
      };
      const { account, ...draftPayloadWithoutAccount } = draftPayload;
      await setDoc(doc(db, 'draft_profiles', slug), draftPayloadWithoutAccount);
      // Do NOT commitDeletes() here — the live doc still references these files.
      // Orphaned Storage files are swept by the nightly cleaner after admin publishes.
      trackEvent('profile_draft_submitted', { breeder_id: slug });
      create?.({ body: "Draft submitted for admin approval!", variant: 'success' });
    }
    router.push(`/directory/${slug}`);
    return true;
  } catch (e: any) {
    console.error(e);
    create?.({ body: "Error saving: " + e.message, variant: 'danger' });
    return false;
  } finally {
    isSaving.value = false;
  }
};

const onFormSubmit = () => {
  if (!user.value) return;
  // Don't lose a tag that was typed but not added yet
  addTag();
  if (!isAdmin.value) {
    void handleSave();
    return;
  }
  showPublishModal.value = true;
};

const confirmPublishFromModal = async () => {
  const ok = await handleSave();
  if (ok) showPublishModal.value = false;
};

const addTag = (tag: string = tagInput.value) => {
  tagInput.value = '';
  const current = formData.value.offerings.searchTags;
  if (!normalizeTag(tag) || current.some(t => normalizeTag(t) === normalizeTag(tag))) return;
  // Replace the array reference for proper reactivity
  formData.value.offerings.searchTags = [...current, ...dedupeTags([tag])];
};

const removeTag = (tag: string) => {
  // Replace the array reference for proper reactivity
  formData.value.offerings.searchTags = formData.value.offerings.searchTags.filter(t => t !== tag);
};
</script>

<template>
  <div class="container py-3">
    <div class="d-flex justify-content-between align-items-center mb-4">
      <BButton @click="router.back()" variant="outline-secondary" class="d-flex align-items-center">
        <i class="bi bi-arrow-left me-2"></i>Back
      </BButton>
    </div>

    <div v-if="isLoading" class="text-center py-5">
      <BSpinner variant="primary" />
    </div>

    <LoadFailed v-else-if="loadFailed" />

    <BAlert v-else-if="error" :model-value="true" variant="danger">{{ error }}</BAlert>

    <div v-else>
      <BCard shadow class="border-0">
          <template #header>
            <div class="py-2 d-flex justify-content-between align-items-center">
              <div>
                <h3 class="mb-0 fw-bold d-flex align-items-center gap-3">
                  <i class="bi bi-shop me-1"></i>
                  <span>
                    {{ isAdmin ? 'Moderating' : 'Editing' }}
                    Profile
                  </span>
                  <BBadge v-if="!liveData" variant="success" pill style="font-size: 0.8rem;">NEW LISTING</BBadge>
                </h3>
              </div>
              <div v-if="hasPendingDraft" class="d-flex align-items-center gap-2">
                <div class="badge bg-warning text-dark px-3 py-2 shadow-sm animate-pulse">
                  <i class="bi bi-file-earmark-check me-1"></i> Draft Pending Approval
                </div>
                <BButton 
                  v-if="isAdmin" 
                  @click="toggleLock" 
                  :variant="isLocked ? 'outline-primary' : 'primary'" 
                  size="sm" 
                  class="fw-bold"
                >
                  <i :class="isLocked ? 'bi bi-unlock' : 'bi bi-lock-fill'"></i>
                  {{ isLocked ? 'Unlock to Edit' : 'Lock Draft' }}
                </BButton>
              </div>
            </div>
          </template>
          
          <form @submit.prevent="onFormSubmit">
            <!-- Profile Section -->
            <h5 class="mb-3 border-bottom pb-2 fw-bold text-dark d-flex align-items-center gap-2 flex-wrap">
              Business Profile:
              <span class="text-primary me-2">{{ formData.profile.businessName || slug }}</span>
              <span v-if="hasPendingDraft && liveData" class="badge bg-light text-muted border" style="font-size: 0.6rem;">COMPARING VS LIVE</span>
            </h5>
            
            <div class="row g-3 mb-4">
              <div class="col-md-6">
                <label class="form-label">Town/Location</label>
                <BFormInput v-model="formData.profile.town" :class="{'bg-diff-highlight': isDifferentFromLive('profile', 'town')}" :disabled="isAdmin && hasPendingDraft && isLocked" required />
                <div v-if="isDifferentFromLive('profile', 'town')" @click="revertToLive('profile', 'town')" class="current-value-hint mt-1 d-flex justify-content-between align-items-center px-2 py-1" :class="{'pe-none': isAdmin && hasPendingDraft && isLocked}">
                  <span><i class="bi bi-globe me-1"></i><strong>Original Live Town:</strong> {{ liveData?.profile?.town || '(none)' }}</span>
                  <span v-if="!(isAdmin && hasPendingDraft && isLocked)" class="badge bg-secondary-subtle text-secondary border-0 ms-2" style="font-size: 0.6rem;">Click to Revert</span>
                </div>
              </div>
              
              <div class="col-md-6">
                <label class="form-label">Contact Email</label>
                <BFormInput v-model="formData.profile.contactEmail" type="email" :class="{'bg-diff-highlight': isDifferentFromLive('profile', 'contactEmail')}" :disabled="isAdmin && hasPendingDraft && isLocked" required />
                <div v-if="isDifferentFromLive('profile', 'contactEmail')" @click="revertToLive('profile', 'contactEmail')" class="current-value-hint mt-1 d-flex justify-content-between align-items-center px-2 py-1" :class="{'pe-none': isAdmin && hasPendingDraft && isLocked}">
                  <span><i class="bi bi-envelope me-1"></i><strong>Original Live Email:</strong> {{ liveData?.profile?.contactEmail || '(none)' }}</span>
                  <span v-if="!(isAdmin && hasPendingDraft && isLocked)" class="badge bg-secondary-subtle text-secondary border-0 ms-2" style="font-size: 0.6rem;">Click to Revert</span>
                </div>
              </div>

              <div class="col-12">
                <label class="form-label">Website URL</label>
                <BFormInput v-model="formData.profile.website" type="url" :class="{'bg-diff-highlight': isDifferentFromLive('profile', 'website')}" :disabled="isAdmin && hasPendingDraft && isLocked" placeholder="https://..." />
                <div v-if="isDifferentFromLive('profile', 'website')" @click="revertToLive('profile', 'website')" class="current-value-hint mt-1 d-flex justify-content-between align-items-center px-2 py-1" :class="{'pe-none': isAdmin && hasPendingDraft && isLocked}">
                  <span><i class="bi bi-link-45deg me-1"></i><strong>Original Live Website:</strong> {{ liveData?.profile?.website || '(none)' }}</span>
                  <span v-if="!(isAdmin && hasPendingDraft && isLocked)" class="badge bg-secondary-subtle text-secondary border-0 ms-2" style="font-size: 0.6rem;">Click to Revert</span>
                </div>
              </div>
            </div>

            <!-- Offerings Section -->
            <div class="mb-4">
              <div class="d-flex justify-content-between align-items-center mb-1">
                <label class="form-label mb-0">Description</label>
                <div class="d-flex align-items-center gap-2">
                  <a href="https://commonmark.org/help/" target="_blank" rel="noopener noreferrer" data-trusted class="text-muted" style="font-size: 0.7rem;">Markdown supported</a>
                  <button type="button" class="btn btn-outline-secondary btn-sm py-0 px-2" style="font-size: 0.75rem;" @click="showDescriptionPreview = !showDescriptionPreview">
                    {{ showDescriptionPreview ? 'Edit' : 'Preview' }}
                  </button>
                </div>
              </div>
              <BFormTextarea v-if="!showDescriptionPreview" v-model="formData.offerings.description" rows="4" :class="{'bg-diff-highlight': isDifferentFromLive('offerings', 'description')}" :disabled="isAdmin && hasPendingDraft && isLocked" required />
              <div v-else class="p-3 bg-light rounded border" style="font-size: 0.9rem; min-height: 100px;">
                <MarkdownContent :text="formData.offerings.description" />
              </div>

              <!-- Original Description Hint -->
              <div v-if="isDifferentFromLive('offerings', 'description')" class="mt-2">
                <div class="current-value-hint d-block w-100 p-3" @click="revertToLive('offerings', 'description')" style="font-size: 0.85rem;" :class="{'pe-none': isAdmin && hasPendingDraft && isLocked}">
                  <div class="d-flex justify-content-between align-items-center mb-2">
                    <span><i class="bi bi-card-text me-1"></i>Original Live Description:</span>
                    <span v-if="!(isAdmin && hasPendingDraft && isLocked)" class="badge bg-secondary-subtle text-secondary border-0">Click to Revert</span>
                  </div>
                  <MarkdownContent :text="liveData?.offerings?.description" fallback="(none)" />
                </div>
              </div>
            </div>
            <div class="mb-4">
              <label class="form-label" for="tag-input">Tags</label>
              <div class="form-text mt-0 mb-2">What should people find you for? Birds, eggs, feed, coops, services — anything goes.</div>
              <div class="d-flex gap-2 mb-2">
                <BFormInput id="tag-input" v-model="tagInput" @keydown.enter.prevent="addTag()" :maxlength="MAX_TAG_LENGTH" placeholder="e.g. duck, hatching eggs, feed" :class="{'bg-diff-highlight': isDifferentFromLive('offerings', 'searchTags')}" :disabled="isAdmin && hasPendingDraft && isLocked" />
                <BButton variant="outline-primary" :disabled="!tagInput.trim()" @click="addTag()">Add</BButton>
              </div>

              <div v-if="tagSuggestions.length > 0 && !(isAdmin && hasPendingDraft && isLocked)" class="tag-suggestions d-flex flex-wrap align-items-center gap-2 mb-3">
                <span class="small text-muted">{{ tagInput.trim() ? 'Matches:' : 'Popular:' }}</span>
                <button v-for="tag in tagSuggestions" :key="tag.key" type="button" class="tag-chip" @click="addTag(tag.label)">+ {{ tag.label }}</button>
              </div>

              <!-- Tag Difference Hint -->
              <div v-if="isDifferentFromLive('offerings', 'searchTags')" @click="revertToLive('offerings', 'searchTags')" class="current-value-hint mb-2 d-flex justify-content-between align-items-center px-2 py-1" :class="{'pe-none': isAdmin && hasPendingDraft && isLocked}">
                <span><i class="bi bi-tags me-1"></i><strong>Original Live Tags:</strong> {{ (liveData?.offerings?.searchTags || []).join(', ') || '(none)' }}</span>
                <span v-if="!(isAdmin && hasPendingDraft && isLocked)" class="badge bg-secondary-subtle text-secondary border-0 ms-2" style="font-size: 0.6rem;">Click to Revert</span>
              </div>

              <div class="d-flex flex-wrap gap-2">
                <BBadge v-for="tag in formData.offerings.searchTags" :key="tag" variant="light" class="badge bg-light text-dark border d-flex align-items-center gap-2">
                  {{ tag }}
                  <i v-if="!(isAdmin && hasPendingDraft && isLocked)" @click="removeTag(tag)" class="bi bi-x-circle-fill text-muted cursor-pointer"></i>
                </BBadge>
              </div>
            </div>

            <!-- Photos -->
            <h5 class="mb-3 border-bottom pb-2 fw-bold text-dark">Photos</h5>
            <div class="mb-4">
              <ProfileImageEditor
                ref="profileImageEditorRef"
                v-model="formData.media"
                :owner-uid="formData.account.ownerUid || user?.uid || ''"
                :slug="slug"
                :locked="isAdmin && hasPendingDraft && isLocked"
                :is-verified="!!(liveData?.account?.isVerified)"
              />
            </div>

            <!-- Admin Only Section -->
            <div v-if="isAdmin" class="bg-light p-3 rounded mb-4 border">
              <h5 class="mb-3 text-primary"><i class="bi bi-shield-lock-fill me-2"></i>Admin Controls</h5>
              <div class="mb-3">
                <label class="form-label small">Breeder Type</label>
                <BFormSelect
                  v-model="formData.profile.memberType"
                  :options="breederTypeOptions"
                  class="w-auto"
                  :disabled="hasPendingDraft && isLocked"
                />
                <div v-if="isAdminFieldDifferent('memberType')" @click="revertAdminFieldToLive('memberType')" class="current-value-hint mt-1 d-flex justify-content-between align-items-center px-2 py-1" :class="{'pe-none': hasPendingDraft && isLocked}">
                  <span><i class="bi bi-diagram-3 me-1"></i><strong>Original Live Breeder Type:</strong> {{ formatBreederTypeLabel(liveData?.profile?.memberType) }}</span>
                  <span v-if="!(hasPendingDraft && isLocked)" class="badge bg-secondary-subtle text-secondary border-0 ms-2" style="font-size: 0.6rem;">Click to Revert</span>
                </div>
              </div>
              <p v-if="liveData" class="small mb-2">
                <i class="bi bi-patch-check me-1"></i>{{ liveData.account?.isVerified ? 'Verified member.' : 'Not verified.' }}
                <router-link to="/admin/memberships">Change in Memberships</router-link>
              </p>
              <div class="mb-2">
                <label class="form-label small">Founding ID / Rank (optional)</label>
                <BFormInput v-model.number="adminFields.foundingMember" type="number" class="w-25" size="sm" :disabled="hasPendingDraft && isLocked" />
                <div v-if="isAdminFieldDifferent('foundingMember')" @click="revertAdminFieldToLive('foundingMember')" class="current-value-hint mt-1 d-flex justify-content-between align-items-center px-2 py-1" :class="{'pe-none': hasPendingDraft && isLocked}">
                  <span><i class="bi bi-award me-1"></i><strong>Original Live Founding ID:</strong> {{ liveData?.account?.foundingMember ?? '(none)' }}</span>
                  <span v-if="!(hasPendingDraft && isLocked)" class="badge bg-secondary-subtle text-secondary border-0 ms-2" style="font-size: 0.6rem;">Click to Revert</span>
                </div>
              </div>
            </div>

            <!-- Action Buttons -->
            <div class="d-flex justify-content-between align-items-center mt-5">
              <BButton @click="router.back()" variant="outline-secondary">Cancel</BButton>
              
              <div class="d-flex gap-2">
                <BButton v-if="hasPendingDraft" @click="showDiscardModal = true" variant="outline-danger" class="px-4 fw-bold">
                  Discard Draft...
                </BButton>
                
                <BButton type="submit" :disabled="isSaving || (!hasChanges && !(isAdmin && hasPendingDraft))" variant="primary" class="px-5 py-2 fw-bold shadow-sm">
                  <BSpinner v-if="isSaving" small class="me-2" />
                  {{ isAdmin ? 'Publish Live...' : 'Submit Draft' }}
                </BButton>
              </div>
            </div>
          </form>
        </BCard>
    </div>

    <!-- ADMIN PUBLISH DIFF MODAL -->
    <BModal
      v-model="showPublishModal"
      title="Review changes before publishing"
      size="lg"
      scrollable
      :ok-disabled="isSaving"
    >
      <p class="small text-muted mb-3">
        Clicking <strong>Publish Live</strong> will {{ liveData ? 'update the public listing with these changes' : 'create a new public listing with the fields below' }}.
        If you see something you didn't expect (weird/extra fields), do <strong>not</strong> publish.
        Click <strong>Cancel</strong> and use <strong>Discard Draft</strong> (or clean it up in the editor first).
      </p>
      <div v-if="!hasPublishDiffChanges" class="alert alert-secondary small mb-0">
        No nested changes detected (live already matches the editor).
      </div>
      <div v-else class="publish-diff-scroll">
        <div
          v-for="sec in publishDiffSectionKeys"
          :key="sec"
          class="mb-3"
        >
          <h6 class="fw-bold text-primary border-bottom pb-1 mb-2 text-capitalize">{{ sec }}</h6>
          <div
            v-for="row in publishDiffGrouped[sec]"
            :key="row.path"
            class="publish-diff-row font-monospace small mb-2 p-2 rounded border bg-light"
          >
            <div class="text-break fw-semibold text-dark mb-1">{{ row.path }}</div>
            <template v-if="isImageDiffPath(row.path)">
              <div class="d-flex gap-3 align-items-start mt-1">
                <div class="text-center">
                  <div class="text-danger small mb-1 fw-semibold">− old</div>
                  <img v-if="row.oldUrl" :src="row.oldUrl" class="diff-thumb border" alt="Old" referrerpolicy="no-referrer" />
                  <span v-else class="text-muted fst-italic small">none</span>
                </div>
                <div class="text-center">
                  <div class="text-success small mb-1 fw-semibold">+ new</div>
                  <img v-if="row.newUrl" :src="row.newUrl" class="diff-thumb border" alt="New" referrerpolicy="no-referrer" />
                  <span v-else class="text-muted fst-italic small">none</span>
                  <div v-if="row.newUrl && row.newUrl.startsWith('blob:')" class="text-muted fst-italic mt-1" style="font-size: 0.65rem;">(pending — will upload on save)</div>
                </div>
              </div>
            </template>
            <template v-else>
              <div class="text-danger mb-1"><span class="me-1">−</span>{{ row.oldVal }}</div>
              <div class="text-success"><span class="me-1">+</span>{{ row.newVal }}</div>
            </template>
          </div>
        </div>
      </div>
      <template #footer="{ cancel }">
        <BButton variant="secondary" @click="cancel()">Cancel</BButton>
        <BButton variant="primary" :disabled="isSaving" @click="confirmPublishFromModal">
          <BSpinner v-if="isSaving" small class="me-1" />
          Publish Live
        </BButton>
      </template>
    </BModal>

    <!-- DISCARD CONFIRMATION MODAL -->
    <BModal v-model="showDiscardModal" title="Delete Pending Draft?" @ok="handleDiscard" :ok-disabled="isDiscarding">
      <p>Are you sure you want to permanently delete your pending draft for <strong>{{ liveData?.profile?.businessName || formData.profile.businessName }}</strong>?</p>
      <p class="small text-muted">This action cannot be undone. The editor will be reset to the current live production data.</p>
      <div v-if="isAdmin">
        <label class="form-label small text-muted">Reason for discard (optional, saved with the archived copy)</label>
        <BFormTextarea v-model="discardReason" rows="2" class="small" placeholder="e.g. spam / duplicate / owner requested cancel" />
      </div>
      
      <template #footer="{ ok, cancel }">
        <BButton variant="secondary" @click="cancel()">Keep Draft</BButton>
        <BButton variant="danger" @click="ok()" :disabled="isDiscarding">
          <BSpinner v-if="isDiscarding" small class="me-1" />
          Delete Draft
        </BButton>
      </template>
    </BModal>

  </div>
</template>

<style scoped>
.cursor-pointer { cursor: pointer; }
.form-label { font-weight: 600; font-size: 0.9rem; color: #4b5563; }

.bg-diff-highlight {
  background-color: #f8fafc !important; /* Extremely subtle grey-blue highlight */
  border-color: #cbd5e1 !important;
}

.current-value-hint {
  display: inline-block;
  background-color: #f1f5f9;
  color: #64748b;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid #e2e8f0;
  transition: all 0.2s;
}

.current-value-hint:hover {
  background-color: #e2e8f0;
  color: #334155;
  border-color: #cbd5e1;
}

@keyframes pulse-soft {
  0% { transform: scale(1); }
  50% { transform: scale(1.02); }
  100% { transform: scale(1); }
}
.animate-pulse {
  animation: pulse-soft 2s infinite ease-in-out;
}

.publish-diff-scroll {
  max-height: min(60vh, 480px);
  overflow-y: auto;
}

.diff-thumb {
  width: 80px;
  height: 80px;
  object-fit: cover;
  border-radius: 4px;
  display: block;
}
</style>
