import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import type {
  roles,
  users,
  userOAuthAccounts,
  userMfaBackupCodes,
  userSettings,
  authAccessTokens,
  authEmailTokens,
  authRecoveryOtps,
  accessRequests,
  readings,
  readingExplanations,
  promptLogs,
  moderatedCategories,
  categoryDailyUsage,
  auditLogs,
  errorLogs,
  billingSubscriptions,
  billingPayments,
  billingWebhookEvents,
  friendships,
  friendInviteLinks,
  userBlocks,
  friendStreaks,
  friendStreakDays,
} from './schema';

/** Modelos inferidos de lectura (`Select`) e inserción (`Insert`) a partir del esquema Drizzle. */
export type Role = InferSelectModel<typeof roles>;
export type NewRole = InferInsertModel<typeof roles>;

export type User = InferSelectModel<typeof users>;
export type NewUser = InferInsertModel<typeof users>;

export type UserOAuthAccount = InferSelectModel<typeof userOAuthAccounts>;
export type NewUserOAuthAccount = InferInsertModel<typeof userOAuthAccounts>;
export type { OAuthProvider } from './schema';

export type UserMfaBackupCode = InferSelectModel<typeof userMfaBackupCodes>;
export type NewUserMfaBackupCode = InferInsertModel<typeof userMfaBackupCodes>;

export type UserSettings = InferSelectModel<typeof userSettings>;
export type NewUserSettings = InferInsertModel<typeof userSettings>;

export type AccessToken = InferSelectModel<typeof authAccessTokens>;
export type NewAccessToken = InferInsertModel<typeof authAccessTokens>;

export type AuthEmailToken = InferSelectModel<typeof authEmailTokens>;
export type NewAuthEmailToken = InferInsertModel<typeof authEmailTokens>;

export type AuthRecoveryOtp = InferSelectModel<typeof authRecoveryOtps>;
export type NewAuthRecoveryOtp = InferInsertModel<typeof authRecoveryOtps>;
export type { RecoveryOtpPurpose, RecoveryOtpChannel } from './schema';

export type AccessRequest = InferSelectModel<typeof accessRequests>;
export type NewAccessRequest = InferInsertModel<typeof accessRequests>;
export type { AccessRequestType, AccessRequestStatus } from './schema';

export type Reading = InferSelectModel<typeof readings>;
export type NewReading = InferInsertModel<typeof readings>;
export type { ReadingOriginType } from './schema';

export type Friendship = InferSelectModel<typeof friendships>;
export type NewFriendship = InferInsertModel<typeof friendships>;
export type FriendInviteLink = InferSelectModel<typeof friendInviteLinks>;
export type NewFriendInviteLink = InferInsertModel<typeof friendInviteLinks>;
export type UserBlock = InferSelectModel<typeof userBlocks>;
export type NewUserBlock = InferInsertModel<typeof userBlocks>;
export type FriendStreak = InferSelectModel<typeof friendStreaks>;
export type NewFriendStreak = InferInsertModel<typeof friendStreaks>;
export type FriendStreakDay = InferSelectModel<typeof friendStreakDays>;
export type NewFriendStreakDay = InferInsertModel<typeof friendStreakDays>;
export type {
  FriendshipStatus,
  FriendshipOrigin,
  FriendStreakStatus,
  FriendStreakDifficulty,
  FriendStreakSize,
  FriendStreakDayStatus,
} from './schema';

export type ReadingExplanation = InferSelectModel<typeof readingExplanations>;
export type NewReadingExplanation = InferInsertModel<typeof readingExplanations>;
export type {
  ExplanationEntryType,
  WordBreakdownItem,
  AlternativeExpressionItem,
  UsageContextItem,
} from './schema';

export type PromptLog = InferSelectModel<typeof promptLogs>;
export type NewPromptLog = InferInsertModel<typeof promptLogs>;

export type ModeratedCategory = InferSelectModel<typeof moderatedCategories>;
export type NewModeratedCategory = InferInsertModel<typeof moderatedCategories>;
export type { CategoryPromptProfile } from './schema';

export type CategoryDailyUsage = InferSelectModel<typeof categoryDailyUsage>;
export type NewCategoryDailyUsage = InferInsertModel<typeof categoryDailyUsage>;

export type AuditLog = InferSelectModel<typeof auditLogs>;
export type NewAuditLog = InferInsertModel<typeof auditLogs>;
export type { AuditLogAction } from './schema';

export type ErrorLog = InferSelectModel<typeof errorLogs>;
export type NewErrorLog = InferInsertModel<typeof errorLogs>;
export type { ErrorLogSeverity } from './schema';

export type BillingSubscription = InferSelectModel<typeof billingSubscriptions>;
export type NewBillingSubscription = InferInsertModel<typeof billingSubscriptions>;
export type { BillingSubscriptionStatus } from './schema';

export type BillingPayment = InferSelectModel<typeof billingPayments>;
export type NewBillingPayment = InferInsertModel<typeof billingPayments>;
export type { BillingPaymentKind } from './schema';

export type BillingWebhookEvent = InferSelectModel<typeof billingWebhookEvents>;
export type NewBillingWebhookEvent = InferInsertModel<typeof billingWebhookEvents>;
