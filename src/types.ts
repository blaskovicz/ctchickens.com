// src/types.ts

export interface Review {
    type: 'positive' | 'negative';
    from: string;
    comment: string;
    date: string;
  }
  
  export interface Breeder {
    id: string;
    name: string;
    location: string;
    selling: string;
    tags?: string[];
    category: string;
    verified: boolean;
    founding_breeder?: number | null;
    member_since?: number | null;
    contact_link: string | null;
    info_link: string | null;
    updated: string;
    featured: boolean;
    reviews: Review[];
    logo?: string | null;
    images?: string[];
    ownerUid?: string | null;
    status?: 'published' | 'draft';
  }
  export interface FirestoreMember {
    profile: {
      businessName: string;
      memberType: string;
      town: string;
      contactEmail: string;
      website: string;
    };
    offerings: {
      description: string;
      searchTags: string[];
    };
    media: {
      logoUrl: string | null;
      galleryUrls: string[];
    };
    account: {
      ownerUid: string | null;
      status: 'published' | 'draft';
      isVerified: boolean;
      foundingMember: number | null;
      memberSince?: number | null; // year; written by the updateMembership function
      updatedAt: any; 
    };
  }
  
  export interface DirectoryData {
    directory_info: Breeder[];
  }

  export interface ResponseError {
    error: string;
  }

  export interface InquiryThread {
    id: string;
    participants: string[];
    type?: 'inquiry' | 'support' | 'peer';
    // Support tickets only; absent means open. Closed by an admin, reopened
    // automatically when the ticket owner sends another message.
    status?: 'open' | 'closed';
    // Support threads an admin announcement opened, until the member replies.
    startedByAdmin?: boolean;
    userUid: string;
    userName?: string;
    breederSlug: string;
    breederName: string;
    lastMessage: string;
    updatedAt: any; // ServerTimestamp
    unreadCount: Record<string, number>; // { [uid]: count }
    // Copied from the latest message by onInquiryMessageWritten, for the chat list.
    lastSenderUid?: string;
    lastMessageRead?: boolean;
    lastMessageAt?: any; // that message's createdAt
    // peer thread fields
    peerKey?: string;
    peerParticipantNames?: Record<string, string>;
    senderFarmSlug?: string | null;
    // notification tracking
    lastNotifiedAt?: Record<string, any>; // { [uid]: Timestamp }
  }

  export type ClassifiedCategory = 'iso' | 'for_sale' | 'rehoming' | 'hatching_eggs';
  export type ClassifiedStatus = 'active' | 'expired' | 'discarded';

  export const CATEGORY_LABELS: Record<ClassifiedCategory, string> = {
    iso: 'In Search Of',
    for_sale: 'For Sale',
    rehoming: 'Rehoming',
    hatching_eggs: 'Hatching Eggs',
  };

  export const CATEGORY_VARIANTS = {
    iso: 'info',
    for_sale: 'success',
    rehoming: 'warning',
    hatching_eggs: 'primary',
  } as const;

  export type UserTier = 'freemium' | 'premium';

  export const TIER_LIMITS: Record<UserTier, number> = {
    freemium: 2,
    premium: 10,
  };

  export interface Classified {
    id: string;
    owner_uid: string;
    display_name: string;
    location: string;
    title: string;
    description: string;
    price?: string;
    category: ClassifiedCategory;
    status: ClassifiedStatus;
    expires_at: any;
    renewal_count: number;
    max_renewals: number;
    created_at: any;
    expiry_warning_sent?: boolean;
    image_url?: string;
    cloned_from?: string;
    cloned_to?: string;
  }

  export interface DraftClassified {
    id: string;
    owner_uid: string;
    display_name: string;
    location: string;
    title: string;
    description: string;
    price?: string;
    category: ClassifiedCategory;
    status: 'pending';
    created_at: any;
    image_url?: string;
  }

  export interface InquiryMessage {
    id?: string;
    senderUid: string;
    text: string;
    createdAt: any; // ServerTimestamp
    read: boolean;
    // Safety & Moderation
    flaggedByUid?: string | null; 
    adminReviewStatus?: 'pending' | 'hidden' | 'approved';
  }
