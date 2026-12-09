# طرح‌واره و روابط — ایستا

این فهرست ایستای تعریف‌های pgTable و ارجاع‌های Drizzle است؛ سرشماری دیتابیس فعال نیست. SQL و DDL زمان اجرا ممکن است تکراری یا pending باشند. جدول چرخه عمر/حذف در آزمون روی catalog واقعی تأیید شود.

| شناسه TS | نام SQL | ستون TS | شاهد |
|---|---|---|---|
| `otpChallenges` | `otp_challenges` | `id [PK], phone, code, codeHash, purpose, expiresAt, attempts, maxAttempts, consumedAt, lockedUntil, createdAt` | `src/db/otp-schema.ts:19` |
| `recoveryCodes` | `recovery_codes` | `id [PK], userId, codeHash, createdAt, usedAt, revokedAt` | `src/db/otp-schema.ts:50` |
| `totpSecrets` | `totp_secrets` | `userId [PK], secretEncrypted, enabledAt, lastVerifiedAt` | `src/db/otp-schema.ts:75` |
| `users` | `users` | `id [PK], phone, email, username, passwordHash, passwordUpdatedAt, failedLoginAttempts, lockedUntil, mustChangePassword, firstName, lastName, avatarUrl, role, isActive, isVerified, lastLoginAt, phoneVerifiedAt, emailVerifiedAt, otpCode, otpExpiresAt, refreshToken, acceptedTerms, termsVersion, termsAcceptedAt, deletedAt, suspendedAt, createdAt, updatedAt` | `src/db/schema.ts:270` |
| `clientProfiles` | `client_profiles` | `id [PK], userId, nationalCode, birthDate, provinceId, cityId, address, postalCode, totalRequests, totalSpent, createdAt, updatedAt` | `src/db/schema.ts:335` |
| `specialistProfiles` | `specialist_profiles` | `id [PK], userId, provinceId, cityId, bio, experienceYears, skills, verificationStatus, rating, totalReviews, completedJobs, cancelledJobs, responseTimeMinutes, isAvailable, maxTravelDistance, minProjectPrice, hourlyRate, workHours, workHistory, trustScore, verificationLevel, createdAt, updatedAt` | `src/db/schema.ts:366` |
| `specialistPrivateProfiles` | `specialist_private_profiles` | `specialistId [PK/FK], nationalCode, birthDate, address, commissionRate, trustFactors, verificationLevelUpdatedAt, profileCompletionScore, onboardingState, accountAgeDays, lastVerificationAt, trustLevel, trustScoreUpdatedAt, updatedAt` | `src/db/schema.ts:421` |
| `provinces` | `provinces` | `id [PK], name, slug, isActive, sortOrder, createdAt` | `src/db/schema.ts:446` |
| `cities` | `cities` | `id [PK], provinceId, name, slug, isActive, sortOrder, createdAt` | `src/db/schema.ts:459` |
| `categories` | `categories` | `id [PK], name, slug, description, icon, imageUrl, parentId, isActive, sortOrder, commissionRate, createdAt, updatedAt` | `src/db/schema.ts:479` |
| `services` | `services` | `id [PK], categoryId, name, slug, description, imageUrl, isActive, sortOrder, minPrice, maxPrice, attributes, createdAt, updatedAt` | `src/db/schema.ts:504` |
| `specialistServices` | `specialist_services` | `id [PK], specialistId, serviceId, price, isActive, createdAt` | `src/db/schema.ts:532` |
| `specialistServiceQualifications` | `specialist_service_qualifications` | `id [PK], specialistId, serviceId, status, path, evidenceSummary, reviewNote, reviewedBy, reviewedAt, expiresAt, createdAt, updatedAt` | `src/db/schema.ts:562` |
| `requests` | `requests` | `id [PK], clientId, userId, categoryId, serviceId, title, description, provinceId, cityId, address, budgetMin, budgetMax, preferredDate, status, selectedSpecialistId, selectedOfferId, attachments, isUrgent, offerCount, expiresAt, completionNote, completionEvidence, completedAt, createdAt, updatedAt` | `src/db/schema.ts:604` |
| `offers` | `offers` | `id [PK], requestId, specialistId, userId, price, estimatedDays, description, attachments, status, createdAt, updatedAt` | `src/db/schema.ts:659` |
| `conversations` | `conversations` | `id [PK], requestId, bookingId, customerId, specialistId, status, participantIds, lastMessageAt, lastMessagePreview, isActive, createdAt, updatedAt` | `src/db/schema.ts:697` |
| `messages` | `messages` | `id [PK], conversationId, senderId, content, messageType, attachmentUrl, attachmentType, isRead, readAt, createdAt` | `src/db/schema.ts:737` |
| `payments` | `payments` | `id [PK], requestId, userId, amount, commissionAmount, settlementAmount, status, gatewayRef, gatewayUrl, paidAt, currency, amountMinor, idempotencyKey, contractId, provider, feePolicyVersion, customerFeeAmount, specialistFeeAmount, platformFeeAmount, createdAt, updatedAt` | `src/db/schema.ts:771` |
| `transactions` | `transactions` | `id [PK], userId, requestId, offerId, paymentId, amount, commissionAmount, settlementAmount, type, method, status, gatewayRef, gatewayToken, paidAt, settledAt, refundedAt, description, metadata, createdAt, updatedAt` | `src/db/schema.ts:824` |
| `escrows` | `escrows` | `id [PK], transactionId, requestId, clientId, specialistId, amount, commissionRate, commissionAmount, settlementAmount, status, releaseRequestedAt, releasedAt, createdAt, updatedAt` | `src/db/schema.ts:867` |
| `wallets` | `wallets` | `id [PK], userId, availableBalance, lockedBalance, currency, updatedAt` | `src/db/schema.ts:919` |
| `refunds` | `refunds` | `id [PK], requestId, paymentId, customerId, amount, reason, description, status, reviewedBy, reviewNote, reviewedAt, completedAt, requestedBy, feeAdjustment, providerReference, currency, amountMinor, isPartial, createdAt, updatedAt` | `src/db/schema.ts:948` |
| `settlements` | `settlements` | `id [PK], specialistId, transactionId, amount, status, processedAt, bankInfo, createdAt, updatedAt, contractId, platformFeeAmount, currency, amountMinor, providerReference, approvedBy` | `src/db/schema.ts:998` |
| `feePolicies` | `fee_policies` | `id [PK], version, name, customerFeeType, customerFeeValue, specialistFeeType, specialistFeeValue, minFee, maxFee, categoryId, serviceId, currency, effectiveFrom, effectiveUntil, isActive, createdBy, createdAt` | `src/db/schema.ts:1033` |
| `paymentPolicies` | `payment_policies` | `id [PK], version, name, paymentMode, contactUnlockRule, milestoneEnabled, minPayment, refundPolicyVersion, disputeWindowHours, reviewWindowHours, settlementPolicy, feePolicyId, categoryId, serviceId, isDefault, isActive, currency, createdAt` | `src/db/schema.ts:1063` |
| `serviceContracts` | `service_contracts` | `id [PK], requestId, offerId, customerUserId, specialistId, totalAmount, amountMinor, currency, customerFee, specialistFee, platformFee, customerPayable, specialistNet, feePolicyId, feePolicyVersion, paymentMode, contactUnlockRule, refundPolicyVersion, disputePolicyVersion, paymentTerms, status, createdAt, updatedAt` | `src/db/schema.ts:1093` |
| `paymentPlans` | `payment_plans` | `id [PK], contractId, mode, createdAt` | `src/db/schema.ts:1135` |
| `paymentMilestones` | `payment_milestones` | `id [PK], contractId, planId, sequence, title, amount, amountMinor, currency, status, paymentId, dueAt, createdAt` | `src/db/schema.ts:1148` |
| `ledgerEntries` | `ledger_entries` | `id [PK], transactionId, contractId, requestId, paymentId, refundId, settlementId, actorId, entryType, amount, amountMinor, currency, direction, account, reference, providerReference, status, metadata, createdAt` | `src/db/schema.ts:1174` |
| `paymentAttempts` | `payment_attempts` | `id [PK], paymentId, idempotencyKey, provider, gatewayRef, status, amountMinor, currency, errorCode, createdAt` | `src/db/schema.ts:1208` |
| `financialAdjustments` | `financial_adjustments` | `id [PK], userId, requestedBy, approvedBy, status, amountMinor, currency, reason, ledgerEntryId, createdAt, postedAt` | `src/db/schema.ts:1230` |
| `reconciliationRecords` | `reconciliation_records` | `id [PK], provider, karixoRef, providerRef, amountMinor, currency, matchStatus, notes, createdAt` | `src/db/schema.ts:1256` |
| `riskEvents` | `risk_events` | `id [PK], userId, entityType, entityId, riskLevel, factors, action, createdAt` | `src/db/schema.ts:1275` |
| `financialAuditLogs` | `financial_audit_logs` | `id [PK], actorId, actorRole, action, entityType, entityId, beforeState, afterState, amountMinor, currency, reason, metadata, createdAt` | `src/db/schema.ts:1293` |
| `specialistPortfolio` | `specialist_portfolio` | `id [PK], specialistId, title, description, categoryId, imageUrl, projectDate, createdAt, updatedAt` | `src/db/schema.ts:1320` |
| `specialistBankCards` | `specialist_bank_cards` | `id [PK], specialistId, bankName, cardHolderName, maskedPan, panHash, iban, verificationStatus, isDefault, verifiedAt, createdAt, updatedAt` | `src/db/schema.ts:1352` |
| `favorites` | `favorites` | `id [PK], userId, specialistId, createdAt` | `src/db/schema.ts:1390` |
| `paymentMethods` | `payment_methods` | `id [PK], userId, bankName, cardHolderName, maskedPan, panHash, verificationStatus, isDefault, createdAt, updatedAt` | `src/db/schema.ts:1420` |
| `userBlocks` | `user_blocks` | `id [PK], blockerId, blockedId, conversationId, reason, createdAt` | `src/db/schema.ts:1456` |
| `reviews` | `reviews` | `id [PK], requestId, reviewerId, specialistId, rating, comment, bookingId, isVerified, verifiedAt, transactionId, serviceId, isReported, reportReason, createdAt, updatedAt` | `src/db/schema.ts:1487` |
| `verificationDocuments` | `verification_documents` | `id [PK], specialistId, documentType, fileUrl, status, reviewedBy, reviewNote, reviewedAt, submittedAt, expiresAt, rejectionReason, metadata, createdAt` | `src/db/schema.ts:1529` |
| `tickets` | `tickets` | `id [PK], userId, assignedTo, subject, description, status, priority, category, team, relatedRequestId, createdAt, updatedAt, assignedAt, firstResponseAt, resolvedAt, closedAt, lastMessageAt, lastCustomerMessageAt, lastStaffMessageAt, slaDueAt` | `src/db/schema.ts:1556` |
| `ticketMessages` | `ticket_messages` | `id [PK], ticketId, senderId, content, attachments, isInternal, authorRole, createdAt` | `src/db/schema.ts:1602` |
| `ticketEvents` | `ticket_events` | `id [PK], ticketId, actorId, actorRole, type, fromValue, toValue, note, visibility, createdAt` | `src/db/schema.ts:1638` |
| `disputes` | `disputes` | `id [PK], requestId, transactionId, filedById, filedByRole, reason, description, evidence, status, decision, decidedBy, decidedAt, resolution, faultType, trustImpactCustomer, trustImpactSpecialist, createdAt, updatedAt` | `src/db/schema.ts:1665` |
| `notifications` | `notifications` | `id [PK], userId, type, title, body, link, isRead, readAt, metadata, createdAt` | `src/db/schema.ts:1708` |
| `userActivityLogs` | `user_activity_logs` | `id [PK], userId, action, entityType, entityId, metadata, createdAt` | `src/db/schema.ts:1737` |
| `scheduledRuns` | `scheduled_runs` | `id [PK], jobName, trigger, startedAt, finishedAt, success, processedCount, errorMessage, metadata` | `src/db/schema.ts:1766` |
| `sessions` | `sessions` | `id [PK], userId, tokenHash, expiresAt, createdAt, lastUsedAt, revokedAt, ipAddress, userAgent` | `src/db/schema.ts:1792` |
| `systemSettings` | `system_settings` | `id [PK], key, value, description, category, updatedBy, createdAt, updatedAt` | `src/db/schema.ts:1820` |
| `featureFlags` | `feature_flags` | `id [PK], key, enabled, description, rolloutPercent, targetRoles, updatedBy, createdAt, updatedAt` | `src/db/schema.ts:1842` |
| `auditLogs` | `audit_logs` | `id [PK], userId, action, entityType, entityId, oldValue, newValue, ipAddress, userAgent, createdAt` | `src/db/schema.ts:1864` |
| `bookingSettings` | `booking_settings` | `id [PK], specialistId, isBookingEnabled, workingDays, startTime, endTime, slotDurationMinutes, breakDurationMinutes, bufferMinutes, dailyCapacity, minAdvanceHours, maxAdvanceDays, timezone, createdAt, updatedAt` | `src/db/schema.ts:1888` |
| `availabilityRules` | `availability_rules` | `id [PK], specialistId, dayOfWeek, startTime, endTime, isActive, createdAt` | `src/db/schema.ts:1914` |
| `availabilityExceptions` | `availability_exceptions` | `id [PK], specialistId, exceptionDate, isClosed, customStart, customEnd, reason, createdAt` | `src/db/schema.ts:1929` |
| `slotReservations` | `slot_reservations` | `id [PK], specialistId, bookingDate, startTime, reservedBy, expiresAt, status, createdAt` | `src/db/schema.ts:1954` |
| `serviceBookingConfigs` | `service_booking_configs` | `id [PK], specialistId, serviceId, bookingType, serviceCategory, bookingMode, isDepositRequired, depositPercentage, depositAmount, durationMinutes, priceOverride, isActive, deliveryModes, requiresVisit, requiresScheduling, acceptsUrgent, serviceAreaCityIds, serviceRadiusKm, allowsOutsideArea, customerPrerequisites, acceptsMilestoneWork, createdAt, updatedAt` | `src/db/schema.ts:1979` |
| `bookings` | `bookings` | `id [PK], specialistId, clientId, userId, serviceId, requestId, offerId, transactionId, bookingDate, startTime, endTime, status, bookingType, price, commissionAmount, settlementAmount, cancellationReason, clientNotes, specialistNotes, paymentId, escrowId, isPaid, confirmationDeadline, autoReleaseAt, customerConfirmedAt, checkInAt, checkInLocation, qrCode, serviceCategory, bookingMode, depositAmount, depositPaid, depositPaidAt, remainingAmount, isDepositRequired, riskLevel, riskScore, riskReasons, confirmedAt, completedAt, cancelledAt, createdAt, updatedAt` | `src/db/schema.ts:2018` |
| `bookingEvents` | `booking_events` | `id [PK], bookingId, actorId, actorRole, fromStatus, toStatus, action, description, metadata, createdAt` | `src/db/schema.ts:2093` |
| `cancellationPolicies` | `cancellation_policies` | `id [PK], specialistId, hoursBefore, feePercentage, description, isActive, createdAt` | `src/db/schema.ts:2112` |
| `specialistBookingStats` | `specialist_booking_stats` | `id [PK], specialistId, totalBookings, completedBookings, cancelledBySpecialist, cancelledByClient, noShowCount, delayedStartCount, avgResponseMinutes, avgRating, totalReviews, bookingReliabilityScore, trustLevel, customerCancellationScore, activeBookingsCount, lastBookingAt, disputeCount, lastNoShowAt, isBookingLimited, isBookingDisabled, limitedReason, updatedAt` | `src/db/schema.ts:2126` |
| `customerBookingStats` | `customer_booking_stats` | `id [PK], clientId, userId, totalBookings, completedBookings, cancelledByCustomer, noShowCount, fakeBookingsCount, totalSpent, avgRating, reliabilityScore, trustLevel, activeBookingsCount, isLimited, isBlocked, limitedReason, lastBookingAt, updatedAt` | `src/db/schema.ts:2157` |
| `chatSecurityLogs` | `chat_security_logs` | `id [PK], conversationId, bookingId, requestId, senderId, messageContent, detectedType, detectedValue, riskLevel, actionTaken, isBeforeContract, createdAt` | `src/db/schema.ts:2182` |
| `bookingRiskAssessments` | `booking_risk_assessments` | `id [PK], bookingId, specialistId, clientId, customerRiskScore, specialistRiskScore, overallRiskLevel, customerReasons, specialistReasons, actionTaken, createdAt` | `src/db/schema.ts:2202` |
| `specialistTrustBadges` | `specialist_trust_badges` | `id [PK], specialistId, badgeType, badgeLabel, badgeLabelFa, isEarned, earnedAt, metadata, createdAt` | `src/db/schema.ts:2219` |
| `verificationEvents` | `verification_events` | `id [PK], specialistId, actorId, actorRole, fromStatus, toStatus, fromLevel, toLevel, reason, metadata, createdAt` | `src/db/schema.ts:2241` |
| `reputationEvents` | `reputation_events` | `id [PK], specialistId, userId, eventType, title, titleFa, description, descriptionFa, relatedId, relatedType, isPublic, metadata, createdAt` | `src/db/schema.ts:2260` |
| `appeals` | `appeals` | `id [PK], userId, specialistId, clientId, relatedId, relatedType, reason, evidence, status, reviewedBy, resolution, resolutionReason, createdAt, reviewedAt, updatedAt` | `src/db/schema.ts:2281` |
| `reports` | `reports` | `id [PK], reporterId, entityType, entityId, reportedUserId, category, description, evidence, status, reviewedBy, reviewNote, reviewedAt, createdAt` | `src/db/schema.ts:2316` |
| `accountDeletions` | `account_deletions` | `id [PK], userId, reason, status, processedBy, processedAt, createdAt` | `src/db/schema.ts:2370` |
| `storedFiles` | `stored_files` | `id [PK], ownerUserId, bucket, objectKey, folder, contentType, byteSize, visibility, createdAt` | `src/db/schema.ts:2397` |
| `rateLimitBuckets` | `rate_limit_buckets` | `bucketKey [PK], windowStart, hitCount, updatedAt` | `src/db/schema.ts:2422` |
| `roles` | `roles` | `id [PK], key, name, description, isSystem, isActive, sourceRoleId, createdAt, updatedAt` | `src/db/schema.ts:2780` |
| `permissions` | `permissions` | `id [PK], key, name, module, description, createdAt` | `src/db/schema.ts:2796` |
| `rolePermissions` | `role_permissions` | `id [PK], roleId, permissionId, createdAt` | `src/db/schema.ts:2807` |
| `userRoles` | `user_roles` | `id [PK], userId, roleId, createdAt` | `src/db/schema.ts:2832` |
| `systemUsers` | `system_users` | `id [PK], userId, phone, email, firstName, lastName, passwordHash, roleId, isActive, mustResetPassword, lastLoginAt, lastLoginIp, forcedLogoutAt, status, suspendedAt, suspendedReason, deletedAt, createdBy, createdAt, updatedAt` | `src/db/schema.ts:2855` |
| `adminActivityLogs` | `admin_activity_logs` | `id [PK], systemUserId, userName, roleName, action, module, ipAddress, userAgent, entityType, entityId, browser, os, result, details, createdAt` | `src/db/schema.ts:2902` |
| `staffNotifications` | `staff_notifications` | `id [PK], targetRoleKey, targetUserId, category, severity, title, body, link, isRead, createdAt` | `src/db/schema.ts:2973` |
| `agentAuditLogs` | `agent_audit_logs` | `id [PK], actionType, userId, entityType, entityId, inputSummary, outputSummary, reasoning, confidenceScore, status, reviewedBy, reviewNote, metadata, createdAt, updatedAt` | `src/db/schema.ts:3008` |
| `authStepUps` | `auth_step_ups` | `id [PK], userId, method, assurance, expiresAt, ipAddress, userAgent, createdAt` | `src/db/stepup-schema.ts:13` |
| `webauthnCredentials` | `user_webauthn_credentials` | `id [PK], userId, publicKey, counter, transports, deviceType, backedUp, name, revokedAt, lastUsedAt, createdAt, updatedAt` | `src/db/webauthn-schema.ts:19` |
| `webauthnChallenges` | `webauthn_challenges` | `id [PK], challengeHash, userId, purpose, expiresAt, consumedAt, createdAt` | `src/db/webauthn-schema.ts:53` |

## FK در Drizzle

| مبدأ | هدف | حذف | شاهد |
|---|---|---|---|
| `clientProfiles.userId` | `users.id` | `cascade` | `src/db/schema.ts:337` |
| `clientProfiles.provinceId` | `provinces.id` | `پیش‌فرض` | `src/db/schema.ts:343` |
| `clientProfiles.cityId` | `cities.id` | `پیش‌فرض` | `src/db/schema.ts:344` |
| `specialistProfiles.userId` | `users.id` | `cascade` | `src/db/schema.ts:368` |
| `specialistProfiles.provinceId` | `provinces.id` | `پیش‌فرض` | `src/db/schema.ts:374` |
| `specialistProfiles.cityId` | `cities.id` | `پیش‌فرض` | `src/db/schema.ts:375` |
| `cities.provinceId` | `provinces.id` | `cascade` | `src/db/schema.ts:461` |
| `services.categoryId` | `categories.id` | `cascade` | `src/db/schema.ts:506` |
| `specialistServices.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:536` |
| `specialistServices.serviceId` | `services.id` | `cascade` | `src/db/schema.ts:539` |
| `specialistServiceQualifications.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:566` |
| `specialistServiceQualifications.serviceId` | `services.id` | `cascade` | `src/db/schema.ts:569` |
| `specialistServiceQualifications.reviewedBy` | `users.id` | `set null` | `src/db/schema.ts:579` |
| `requests.clientId` | `clientProfiles.id` | `cascade` | `src/db/schema.ts:606` |
| `requests.userId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:609` |
| `requests.categoryId` | `categories.id` | `پیش‌فرض` | `src/db/schema.ts:612` |
| `requests.serviceId` | `services.id` | `پیش‌فرض` | `src/db/schema.ts:615` |
| `requests.provinceId` | `provinces.id` | `پیش‌فرض` | `src/db/schema.ts:618` |
| `requests.cityId` | `cities.id` | `پیش‌فرض` | `src/db/schema.ts:619` |
| `requests.selectedSpecialistId` | `specialistProfiles.id` | `پیش‌فرض` | `src/db/schema.ts:625` |
| `offers.requestId` | `requests.id` | `cascade` | `src/db/schema.ts:661` |
| `offers.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:664` |
| `offers.userId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:667` |
| `conversations.requestId` | `requests.id` | `set null` | `src/db/schema.ts:701` |
| `conversations.bookingId` | `bookings.id` | `set null` | `src/db/schema.ts:704` |
| `conversations.customerId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:710` |
| `conversations.specialistId` | `specialistProfiles.id` | `پیش‌فرض` | `src/db/schema.ts:711` |
| `messages.conversationId` | `conversations.id` | `cascade` | `src/db/schema.ts:741` |
| `messages.senderId` | `users.id` | `cascade` | `src/db/schema.ts:744` |
| `payments.requestId` | `requests.id` | `پیش‌فرض` | `src/db/schema.ts:775` |
| `payments.userId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:778` |
| `transactions.userId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:826` |
| `transactions.requestId` | `requests.id` | `پیش‌فرض` | `src/db/schema.ts:829` |
| `transactions.offerId` | `offers.id` | `پیش‌فرض` | `src/db/schema.ts:830` |
| `escrows.transactionId` | `transactions.id` | `cascade` | `src/db/schema.ts:871` |
| `escrows.requestId` | `requests.id` | `پیش‌فرض` | `src/db/schema.ts:875` |
| `escrows.clientId` | `clientProfiles.id` | `پیش‌فرض` | `src/db/schema.ts:878` |
| `escrows.specialistId` | `specialistProfiles.id` | `پیش‌فرض` | `src/db/schema.ts:881` |
| `wallets.userId` | `users.id` | `cascade` | `src/db/schema.ts:921` |
| `refunds.requestId` | `requests.id` | `cascade` | `src/db/schema.ts:952` |
| `refunds.paymentId` | `payments.id` | `set null` | `src/db/schema.ts:955` |
| `refunds.customerId` | `users.id` | `cascade` | `src/db/schema.ts:958` |
| `refunds.reviewedBy` | `users.id` | `set null` | `src/db/schema.ts:965` |
| `refunds.requestedBy` | `users.id` | `set null` | `src/db/schema.ts:971` |
| `settlements.specialistId` | `specialistProfiles.id` | `پیش‌فرض` | `src/db/schema.ts:1000` |
| `settlements.transactionId` | `transactions.id` | `پیش‌فرض` | `src/db/schema.ts:1003` |
| `settlements.approvedBy` | `users.id` | `set null` | `src/db/schema.ts:1021` |
| `feePolicies.categoryId` | `categories.id` | `set null` | `src/db/schema.ts:1045` |
| `feePolicies.serviceId` | `services.id` | `set null` | `src/db/schema.ts:1046` |
| `feePolicies.createdBy` | `users.id` | `set null` | `src/db/schema.ts:1051` |
| `paymentPolicies.feePolicyId` | `feePolicies.id` | `set null` | `src/db/schema.ts:1077` |
| `paymentPolicies.categoryId` | `categories.id` | `set null` | `src/db/schema.ts:1078` |
| `paymentPolicies.serviceId` | `services.id` | `set null` | `src/db/schema.ts:1079` |
| `serviceContracts.requestId` | `requests.id` | `cascade` | `src/db/schema.ts:1097` |
| `serviceContracts.offerId` | `offers.id` | `set null` | `src/db/schema.ts:1101` |
| `serviceContracts.customerUserId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1102` |
| `serviceContracts.specialistId` | `specialistProfiles.id` | `پیش‌فرض` | `src/db/schema.ts:1105` |
| `paymentPlans.contractId` | `serviceContracts.id` | `cascade` | `src/db/schema.ts:1139` |
| `paymentMilestones.contractId` | `serviceContracts.id` | `cascade` | `src/db/schema.ts:1152` |
| `paymentMilestones.planId` | `paymentPlans.id` | `cascade` | `src/db/schema.ts:1155` |
| `paymentMilestones.paymentId` | `payments.id` | `set null` | `src/db/schema.ts:1162` |
| `ledgerEntries.requestId` | `requests.id` | `set null` | `src/db/schema.ts:1180` |
| `ledgerEntries.actorId` | `users.id` | `set null` | `src/db/schema.ts:1184` |
| `paymentAttempts.paymentId` | `payments.id` | `cascade` | `src/db/schema.ts:1212` |
| `financialAdjustments.userId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1234` |
| `financialAdjustments.requestedBy` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1237` |
| `financialAdjustments.approvedBy` | `users.id` | `set null` | `src/db/schema.ts:1240` |
| `riskEvents.userId` | `users.id` | `set null` | `src/db/schema.ts:1279` |
| `financialAuditLogs.actorId` | `users.id` | `set null` | `src/db/schema.ts:1297` |
| `specialistPortfolio.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:1324` |
| `specialistPortfolio.categoryId` | `categories.id` | `پیش‌فرض` | `src/db/schema.ts:1329` |
| `specialistBankCards.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:1356` |
| `favorites.userId` | `users.id` | `cascade` | `src/db/schema.ts:1394` |
| `favorites.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:1397` |
| `paymentMethods.userId` | `users.id` | `cascade` | `src/db/schema.ts:1424` |
| `userBlocks.blockerId` | `users.id` | `cascade` | `src/db/schema.ts:1460` |
| `userBlocks.blockedId` | `users.id` | `cascade` | `src/db/schema.ts:1463` |
| `userBlocks.conversationId` | `conversations.id` | `cascade` | `src/db/schema.ts:1466` |
| `reviews.requestId` | `requests.id` | `cascade` | `src/db/schema.ts:1491` |
| `reviews.reviewerId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1494` |
| `reviews.specialistId` | `specialistProfiles.id` | `پیش‌فرض` | `src/db/schema.ts:1497` |
| `reviews.bookingId` | `bookings.id` | `set null` | `src/db/schema.ts:1502` |
| `reviews.transactionId` | `transactions.id` | `set null` | `src/db/schema.ts:1505` |
| `reviews.serviceId` | `services.id` | `set null` | `src/db/schema.ts:1506` |
| `verificationDocuments.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:1531` |
| `verificationDocuments.reviewedBy` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1537` |
| `tickets.userId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1558` |
| `tickets.assignedTo` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1561` |
| `tickets.relatedRequestId` | `requests.id` | `پیش‌فرض` | `src/db/schema.ts:1569` |
| `ticketMessages.ticketId` | `tickets.id` | `cascade` | `src/db/schema.ts:1604` |
| `ticketMessages.senderId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1607` |
| `ticketEvents.ticketId` | `tickets.id` | `cascade` | `src/db/schema.ts:1640` |
| `ticketEvents.actorId` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1644` |
| `disputes.requestId` | `requests.id` | `پیش‌فرض` | `src/db/schema.ts:1667` |
| `disputes.transactionId` | `transactions.id` | `پیش‌فرض` | `src/db/schema.ts:1670` |
| `disputes.filedById` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1671` |
| `disputes.decidedBy` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1680` |
| `notifications.userId` | `users.id` | `cascade` | `src/db/schema.ts:1712` |
| `userActivityLogs.userId` | `users.id` | `cascade` | `src/db/schema.ts:1741` |
| `sessions.userId` | `users.id` | `cascade` | `src/db/schema.ts:1796` |
| `systemSettings.updatedBy` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1827` |
| `featureFlags.updatedBy` | `users.id` | `پیش‌فرض` | `src/db/schema.ts:1849` |
| `auditLogs.userId` | `users.id` | `set null` | `src/db/schema.ts:1866` |
| `bookingSettings.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:1890` |
| `availabilityRules.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:1916` |
| `availabilityExceptions.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:1931` |
| `slotReservations.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:1958` |
| `slotReservations.reservedBy` | `users.id` | `cascade` | `src/db/schema.ts:1963` |
| `serviceBookingConfigs.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:1981` |
| `serviceBookingConfigs.serviceId` | `services.id` | `cascade` | `src/db/schema.ts:1984` |
| `bookings.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:2020` |
| `bookings.clientId` | `clientProfiles.id` | `cascade` | `src/db/schema.ts:2023` |
| `bookings.userId` | `users.id` | `cascade` | `src/db/schema.ts:2026` |
| `bookings.serviceId` | `services.id` | `پیش‌فرض` | `src/db/schema.ts:2029` |
| `bookings.requestId` | `requests.id` | `set null` | `src/db/schema.ts:2032` |
| `bookings.offerId` | `offers.id` | `set null` | `src/db/schema.ts:2033` |
| `bookings.transactionId` | `transactions.id` | `set null` | `src/db/schema.ts:2034` |
| `bookings.paymentId` | `payments.id` | `set null` | `src/db/schema.ts:2046` |
| `bookings.escrowId` | `escrows.id` | `set null` | `src/db/schema.ts:2047` |
| `bookingEvents.bookingId` | `bookings.id` | `cascade` | `src/db/schema.ts:2095` |
| `bookingEvents.actorId` | `users.id` | `set null` | `src/db/schema.ts:2098` |
| `cancellationPolicies.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:2114` |
| `specialistBookingStats.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:2128` |
| `customerBookingStats.clientId` | `clientProfiles.id` | `cascade` | `src/db/schema.ts:2159` |
| `customerBookingStats.userId` | `users.id` | `cascade` | `src/db/schema.ts:2160` |
| `chatSecurityLogs.conversationId` | `conversations.id` | `cascade` | `src/db/schema.ts:2184` |
| `chatSecurityLogs.bookingId` | `bookings.id` | `set null` | `src/db/schema.ts:2185` |
| `chatSecurityLogs.requestId` | `requests.id` | `set null` | `src/db/schema.ts:2186` |
| `chatSecurityLogs.senderId` | `users.id` | `cascade` | `src/db/schema.ts:2187` |
| `bookingRiskAssessments.bookingId` | `bookings.id` | `cascade` | `src/db/schema.ts:2204` |
| `bookingRiskAssessments.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:2205` |
| `bookingRiskAssessments.clientId` | `clientProfiles.id` | `cascade` | `src/db/schema.ts:2206` |
| `specialistTrustBadges.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:2221` |
| `verificationEvents.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:2243` |
| `verificationEvents.actorId` | `users.id` | `set null` | `src/db/schema.ts:2244` |
| `reputationEvents.specialistId` | `specialistProfiles.id` | `cascade` | `src/db/schema.ts:2262` |
| `reputationEvents.userId` | `users.id` | `set null` | `src/db/schema.ts:2263` |
| `appeals.userId` | `users.id` | `cascade` | `src/db/schema.ts:2283` |
| `appeals.specialistId` | `specialistProfiles.id` | `set null` | `src/db/schema.ts:2284` |
| `appeals.clientId` | `clientProfiles.id` | `set null` | `src/db/schema.ts:2285` |
| `appeals.reviewedBy` | `users.id` | `set null` | `src/db/schema.ts:2291` |
| `reports.reporterId` | `users.id` | `cascade` | `src/db/schema.ts:2320` |
| `reports.reportedUserId` | `users.id` | `set null` | `src/db/schema.ts:2328` |
| `reports.reviewedBy` | `users.id` | `set null` | `src/db/schema.ts:2336` |
| `accountDeletions.userId` | `users.id` | `cascade` | `src/db/schema.ts:2374` |
| `accountDeletions.processedBy` | `users.id` | `set null` | `src/db/schema.ts:2381` |
| `storedFiles.ownerUserId` | `users.id` | `cascade` | `src/db/schema.ts:2401` |
| `rolePermissions.roleId` | `roles.id` | `cascade` | `src/db/schema.ts:2811` |
| `rolePermissions.permissionId` | `permissions.id` | `cascade` | `src/db/schema.ts:2814` |
| `userRoles.userId` | `users.id` | `cascade` | `src/db/schema.ts:2836` |
| `userRoles.roleId` | `roles.id` | `cascade` | `src/db/schema.ts:2839` |
| `systemUsers.userId` | `users.id` | `set null` | `src/db/schema.ts:2868` |
| `systemUsers.roleId` | `roles.id` | `پیش‌فرض` | `src/db/schema.ts:2874` |
| `adminActivityLogs.systemUserId` | `users.id` | `set null` | `src/db/schema.ts:2906` |
| `staffNotifications.targetUserId` | `systemUsers.id` | `cascade` | `src/db/schema.ts:2976` |
| `agentAuditLogs.userId` | `users.id` | `set null` | `src/db/schema.ts:3013` |
| `agentAuditLogs.reviewedBy` | `users.id` | `set null` | `src/db/schema.ts:3021` |

## روابط ORM

| شناسه | جدول | شاهد |
|---|---|---|
| `usersRelations` | `users` | `src/db/schema.ts:2433` |
| `clientProfilesRelations` | `clientProfiles` | `src/db/schema.ts:2450` |
| `specialistProfilesRelations` | `specialistProfiles` | `src/db/schema.ts:2469` |
| `specialistPortfolioRelations` | `specialistPortfolio` | `src/db/schema.ts:2494` |
| `specialistBankCardsRelations` | `specialistBankCards` | `src/db/schema.ts:2508` |
| `userBlocksRelations` | `userBlocks` | `src/db/schema.ts:2518` |
| `provincesRelations` | `provinces` | `src/db/schema.ts:2533` |
| `citiesRelations` | `cities` | `src/db/schema.ts:2539` |
| `categoriesRelations` | `categories` | `src/db/schema.ts:2546` |
| `servicesRelations` | `services` | `src/db/schema.ts:2556` |
| `specialistServicesRelations` | `specialistServices` | `src/db/schema.ts:2565` |
| `requestsRelations` | `requests` | `src/db/schema.ts:2579` |
| `offersRelations` | `offers` | `src/db/schema.ts:2614` |
| `conversationsRelations` | `conversations` | `src/db/schema.ts:2629` |
| `messagesRelations` | `messages` | `src/db/schema.ts:2633` |
| `transactionsRelations` | `transactions` | `src/db/schema.ts:2644` |
| `escrowsRelations` | `escrows` | `src/db/schema.ts:2663` |
| `reviewsRelations` | `reviews` | `src/db/schema.ts:2682` |
| `disputesRelations` | `disputes` | `src/db/schema.ts:2697` |
| `notificationsRelations` | `notifications` | `src/db/schema.ts:2716` |
| `refundsRelations` | `refunds` | `src/db/schema.ts:2723` |
| `ticketsRelations` | `tickets` | `src/db/schema.ts:2742` |
| `ticketEventsRelations` | `ticketEvents` | `src/db/schema.ts:2755` |
| `ticketMessagesRelations` | `ticketMessages` | `src/db/schema.ts:2766` |
| `rolesRelations` | `roles` | `src/db/schema.ts:2932` |
| `permissionsRelations` | `permissions` | `src/db/schema.ts:2937` |
| `rolePermissionsRelations` | `rolePermissions` | `src/db/schema.ts:2941` |
| `systemUsersRelations` | `systemUsers` | `src/db/schema.ts:2952` |
| `adminActivityLogsRelations` | `adminActivityLogs` | `src/db/schema.ts:2960` |
| `staffNotificationsRelations` | `staffNotifications` | `src/db/schema.ts:2994` |
| `agentAuditLogsRelations` | `agentAuditLogs` | `src/db/schema.ts:3034` |

## اعلان‌ها و ارجاعات SQL migration

| نوع | جدول | شاهد |
|---|---|---|
| `table declaration` | `"admin_activity_logs"` | `drizzle/0000_init_schema.sql:11` |
| `table declaration` | `"audit_logs"` | `drizzle/0000_init_schema.sql:27` |
| `table declaration` | `"categories"` | `drizzle/0000_init_schema.sql:40` |
| `table declaration` | `"cities"` | `drizzle/0000_init_schema.sql:56` |
| `table declaration` | `"client_profiles"` | `drizzle/0000_init_schema.sql:66` |
| `table declaration` | `"conversations"` | `drizzle/0000_init_schema.sql:82` |
| `table declaration` | `"disputes"` | `drizzle/0000_init_schema.sql:93` |
| `table declaration` | `"escrows"` | `drizzle/0000_init_schema.sql:111` |
| `table declaration` | `"feature_flags"` | `drizzle/0000_init_schema.sql:129` |
| `table declaration` | `"messages"` | `drizzle/0000_init_schema.sql:142` |
| `table declaration` | `"notifications"` | `drizzle/0000_init_schema.sql:154` |
| `table declaration` | `"offers"` | `drizzle/0000_init_schema.sql:167` |
| `table declaration` | `"permissions"` | `drizzle/0000_init_schema.sql:181` |
| `table declaration` | `"provinces"` | `drizzle/0000_init_schema.sql:191` |
| `table declaration` | `"requests"` | `drizzle/0000_init_schema.sql:201` |
| `table declaration` | `"reviews"` | `drizzle/0000_init_schema.sql:226` |
| `table declaration` | `"role_permissions"` | `drizzle/0000_init_schema.sql:239` |
| `table declaration` | `"roles"` | `drizzle/0000_init_schema.sql:246` |
| `table declaration` | `"services"` | `drizzle/0000_init_schema.sql:259` |
| `table declaration` | `"settlements"` | `drizzle/0000_init_schema.sql:275` |
| `table declaration` | `"specialist_profiles"` | `drizzle/0000_init_schema.sql:287` |
| `table declaration` | `"specialist_services"` | `drizzle/0000_init_schema.sql:312` |
| `table declaration` | `"staff_notifications"` | `drizzle/0000_init_schema.sql:321` |
| `table declaration` | `"system_settings"` | `drizzle/0000_init_schema.sql:334` |
| `table declaration` | `"system_users"` | `drizzle/0000_init_schema.sql:346` |
| `table declaration` | `"ticket_messages"` | `drizzle/0000_init_schema.sql:369` |
| `table declaration` | `"tickets"` | `drizzle/0000_init_schema.sql:378` |
| `table declaration` | `"transactions"` | `drizzle/0000_init_schema.sql:392` |
| `table declaration` | `"users"` | `drizzle/0000_init_schema.sql:414` |
| `table declaration` | `"verification_documents"` | `drizzle/0000_init_schema.sql:436` |
| `reference` | `"public"."system_users"` | `drizzle/0000_init_schema.sql:448` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:449` |
| `reference` | `"public"."categories"` | `drizzle/0000_init_schema.sql:450` |
| `reference` | `"public"."provinces"` | `drizzle/0000_init_schema.sql:451` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:452` |
| `reference` | `"public"."provinces"` | `drizzle/0000_init_schema.sql:453` |
| `reference` | `"public"."cities"` | `drizzle/0000_init_schema.sql:454` |
| `reference` | `"public"."requests"` | `drizzle/0000_init_schema.sql:455` |
| `reference` | `"public"."requests"` | `drizzle/0000_init_schema.sql:456` |
| `reference` | `"public"."transactions"` | `drizzle/0000_init_schema.sql:457` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:458` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:459` |
| `reference` | `"public"."transactions"` | `drizzle/0000_init_schema.sql:460` |
| `reference` | `"public"."requests"` | `drizzle/0000_init_schema.sql:461` |
| `reference` | `"public"."client_profiles"` | `drizzle/0000_init_schema.sql:462` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0000_init_schema.sql:463` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:464` |
| `reference` | `"public"."conversations"` | `drizzle/0000_init_schema.sql:465` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:466` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:467` |
| `reference` | `"public"."requests"` | `drizzle/0000_init_schema.sql:468` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0000_init_schema.sql:469` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:470` |
| `reference` | `"public"."client_profiles"` | `drizzle/0000_init_schema.sql:471` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:472` |
| `reference` | `"public"."categories"` | `drizzle/0000_init_schema.sql:473` |
| `reference` | `"public"."services"` | `drizzle/0000_init_schema.sql:474` |
| `reference` | `"public"."provinces"` | `drizzle/0000_init_schema.sql:475` |
| `reference` | `"public"."cities"` | `drizzle/0000_init_schema.sql:476` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0000_init_schema.sql:477` |
| `reference` | `"public"."requests"` | `drizzle/0000_init_schema.sql:478` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:479` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0000_init_schema.sql:480` |
| `reference` | `"public"."roles"` | `drizzle/0000_init_schema.sql:481` |
| `reference` | `"public"."permissions"` | `drizzle/0000_init_schema.sql:482` |
| `reference` | `"public"."categories"` | `drizzle/0000_init_schema.sql:483` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0000_init_schema.sql:484` |
| `reference` | `"public"."transactions"` | `drizzle/0000_init_schema.sql:485` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:486` |
| `reference` | `"public"."provinces"` | `drizzle/0000_init_schema.sql:487` |
| `reference` | `"public"."cities"` | `drizzle/0000_init_schema.sql:488` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0000_init_schema.sql:489` |
| `reference` | `"public"."services"` | `drizzle/0000_init_schema.sql:490` |
| `reference` | `"public"."system_users"` | `drizzle/0000_init_schema.sql:491` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:492` |
| `reference` | `"public"."roles"` | `drizzle/0000_init_schema.sql:493` |
| `reference` | `"public"."tickets"` | `drizzle/0000_init_schema.sql:494` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:495` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:496` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:497` |
| `reference` | `"public"."requests"` | `drizzle/0000_init_schema.sql:498` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:499` |
| `reference` | `"public"."requests"` | `drizzle/0000_init_schema.sql:500` |
| `reference` | `"public"."offers"` | `drizzle/0000_init_schema.sql:501` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0000_init_schema.sql:502` |
| `reference` | `"public"."users"` | `drizzle/0000_init_schema.sql:503` |
| `table declaration` | `"payments"` | `drizzle/0001_financial_persistence.sql:1` |
| `table declaration` | `"wallets"` | `drizzle/0001_financial_persistence.sql:15` |
| `reference` | `"public"."requests"` | `drizzle/0001_financial_persistence.sql:25` |
| `reference` | `"public"."users"` | `drizzle/0001_financial_persistence.sql:26` |
| `reference` | `"public"."users"` | `drizzle/0001_financial_persistence.sql:27` |
| `table declaration` | `"user_activity_logs"` | `drizzle/0002_communication_persistence.sql:1` |
| `reference` | `"public"."users"` | `drizzle/0002_communication_persistence.sql:20` |
| `reference` | `"public"."users"` | `drizzle/0002_communication_persistence.sql:24` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0002_communication_persistence.sql:25` |
| `reference` | `"public"."conversations"` | `drizzle/0002_communication_persistence.sql:36` |
| `table declaration` | `"user_roles"` | `drizzle/0003_rbac_foundation.sql:1` |
| `reference` | `"public"."users"` | `drizzle/0003_rbac_foundation.sql:8` |
| `reference` | `"public"."roles"` | `drizzle/0003_rbac_foundation.sql:9` |
| `reference` | `"public"."users"` | `drizzle/0005_audit_actor_fk.sql:4` |
| `table declaration` | `"sessions"` | `drizzle/0006_auth_sessions.sql:1` |
| `reference` | `"public"."users"` | `drizzle/0006_auth_sessions.sql:13` |
| `table declaration` | `"specialist_bank_cards"` | `drizzle/0008_specialist_role_pro.sql:2` |
| `table declaration` | `"specialist_portfolio"` | `drizzle/0008_specialist_role_pro.sql:17` |
| `table declaration` | `"user_blocks"` | `drizzle/0008_specialist_role_pro.sql:29` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0008_specialist_role_pro.sql:43` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0008_specialist_role_pro.sql:44` |
| `reference` | `"public"."categories"` | `drizzle/0008_specialist_role_pro.sql:45` |
| `reference` | `"public"."users"` | `drizzle/0008_specialist_role_pro.sql:46` |
| `reference` | `"public"."users"` | `drizzle/0008_specialist_role_pro.sql:47` |
| `reference` | `"public"."conversations"` | `drizzle/0008_specialist_role_pro.sql:48` |
| `table declaration` | `"refunds"` | `drizzle/0009_refunds_and_profile.sql:2` |
| `reference` | `"public"."requests"` | `drizzle/0009_refunds_and_profile.sql:19` |
| `reference` | `"public"."payments"` | `drizzle/0009_refunds_and_profile.sql:20` |
| `reference` | `"public"."users"` | `drizzle/0009_refunds_and_profile.sql:21` |
| `reference` | `"public"."users"` | `drizzle/0009_refunds_and_profile.sql:22` |
| `table declaration` | `"payment_methods"` | `drizzle/0010_payment_methods.sql:1` |
| `reference` | `"public"."users"` | `drizzle/0010_payment_methods.sql:14` |
| `table declaration` | `"favorites"` | `drizzle/0011_favorites.sql:1` |
| `reference` | `"public"."users"` | `drizzle/0011_favorites.sql:8` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0011_favorites.sql:9` |
| `table declaration` | `"booking_settings"` | `drizzle/0014_booking_system.sql:11` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0014_booking_system.sql:28` |
| `table declaration` | `"availability_rules"` | `drizzle/0014_booking_system.sql:32` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0014_booking_system.sql:41` |
| `table declaration` | `"availability_exceptions"` | `drizzle/0014_booking_system.sql:46` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0014_booking_system.sql:56` |
| `table declaration` | `"service_booking_configs"` | `drizzle/0014_booking_system.sql:61` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0014_booking_system.sql:72` |
| `reference` | `"public"."services"` | `drizzle/0014_booking_system.sql:73` |
| `table declaration` | `"bookings"` | `drizzle/0014_booking_system.sql:78` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0014_booking_system.sql:107` |
| `reference` | `"public"."client_profiles"` | `drizzle/0014_booking_system.sql:108` |
| `reference` | `"public"."users"` | `drizzle/0014_booking_system.sql:109` |
| `reference` | `"public"."services"` | `drizzle/0014_booking_system.sql:110` |
| `reference` | `"public"."requests"` | `drizzle/0014_booking_system.sql:111` |
| `reference` | `"public"."offers"` | `drizzle/0014_booking_system.sql:112` |
| `reference` | `"public"."transactions"` | `drizzle/0014_booking_system.sql:113` |
| `reference` | `"public"."payments"` | `drizzle/0014_booking_system.sql:114` |
| `reference` | `"public"."escrows"` | `drizzle/0014_booking_system.sql:115` |
| `table declaration` | `"booking_events"` | `drizzle/0014_booking_system.sql:124` |
| `reference` | `"public"."bookings"` | `drizzle/0014_booking_system.sql:136` |
| `reference` | `"public"."users"` | `drizzle/0014_booking_system.sql:137` |
| `table declaration` | `"cancellation_policies"` | `drizzle/0014_booking_system.sql:142` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0014_booking_system.sql:151` |
| `table declaration` | `"specialist_booking_stats"` | `drizzle/0014_booking_system.sql:154` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0014_booking_system.sql:168` |
| `reference` | `"public"."bookings"` | `drizzle/0015_booking_hardening.sql:40` |
| `table declaration` | `"customer_booking_stats"` | `drizzle/0017_booking_trust_marketplace_safety.sql:6` |
| `reference` | `"public"."client_profiles"` | `drizzle/0017_booking_trust_marketplace_safety.sql:28` |
| `reference` | `"public"."users"` | `drizzle/0017_booking_trust_marketplace_safety.sql:29` |
| `table declaration` | `"chat_security_logs"` | `drizzle/0017_booking_trust_marketplace_safety.sql:56` |
| `reference` | `"public"."conversations"` | `drizzle/0017_booking_trust_marketplace_safety.sql:70` |
| `reference` | `"public"."users"` | `drizzle/0017_booking_trust_marketplace_safety.sql:71` |
| `table declaration` | `"booking_risk_assessments"` | `drizzle/0017_booking_trust_marketplace_safety.sql:77` |
| `reference` | `"public"."bookings"` | `drizzle/0017_booking_trust_marketplace_safety.sql:90` |
| `table declaration` | `"specialist_trust_badges"` | `drizzle/0017_booking_trust_marketplace_safety.sql:94` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0017_booking_trust_marketplace_safety.sql:106` |
| `table declaration` | `"verification_events"` | `drizzle/0018_trust_verification_reputation.sql:24` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0018_trust_verification_reputation.sql:37` |
| `reference` | `"public"."users"` | `drizzle/0018_trust_verification_reputation.sql:38` |
| `table declaration` | `"reputation_events"` | `drizzle/0018_trust_verification_reputation.sql:61` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0018_trust_verification_reputation.sql:76` |
| `reference` | `"public"."bookings"` | `drizzle/0018_trust_verification_reputation.sql:87` |
| `reference` | `"public"."transactions"` | `drizzle/0018_trust_verification_reputation.sql:88` |
| `table declaration` | `"appeals"` | `drizzle/0018_trust_verification_reputation.sql:106` |
| `reference` | `"public"."users"` | `drizzle/0018_trust_verification_reputation.sql:123` |
| `reference` | `"public"."users"` | `drizzle/0018_trust_verification_reputation.sql:124` |
| `reference` | `"users"` | `drizzle/0020_financial_architecture.sql:67` |
| `table declaration` | `"fee_policies"` | `drizzle/0020_financial_architecture.sql:81` |
| `reference` | `"categories"` | `drizzle/0020_financial_architecture.sql:101` |
| `reference` | `"services"` | `drizzle/0020_financial_architecture.sql:105` |
| `reference` | `"users"` | `drizzle/0020_financial_architecture.sql:109` |
| `table declaration` | `"payment_policies"` | `drizzle/0020_financial_architecture.sql:121` |
| `reference` | `"fee_policies"` | `drizzle/0020_financial_architecture.sql:142` |
| `reference` | `"categories"` | `drizzle/0020_financial_architecture.sql:146` |
| `reference` | `"services"` | `drizzle/0020_financial_architecture.sql:150` |
| `table declaration` | `"service_contracts"` | `drizzle/0020_financial_architecture.sql:161` |
| `reference` | `"requests"` | `drizzle/0020_financial_architecture.sql:187` |
| `reference` | `"offers"` | `drizzle/0020_financial_architecture.sql:191` |
| `reference` | `"users"` | `drizzle/0020_financial_architecture.sql:195` |
| `reference` | `"specialist_profiles"` | `drizzle/0020_financial_architecture.sql:199` |
| `table declaration` | `"payment_plans"` | `drizzle/0020_financial_architecture.sql:207` |
| `reference` | `"service_contracts"` | `drizzle/0020_financial_architecture.sql:214` |
| `table declaration` | `"payment_milestones"` | `drizzle/0020_financial_architecture.sql:219` |
| `reference` | `"service_contracts"` | `drizzle/0020_financial_architecture.sql:234` |
| `reference` | `"payment_plans"` | `drizzle/0020_financial_architecture.sql:238` |
| `reference` | `"payments"` | `drizzle/0020_financial_architecture.sql:242` |
| `table declaration` | `"ledger_entries"` | `drizzle/0020_financial_architecture.sql:249` |
| `reference` | `"requests"` | `drizzle/0020_financial_architecture.sql:271` |
| `reference` | `"users"` | `drizzle/0020_financial_architecture.sql:275` |
| `table declaration` | `"payment_attempts"` | `drizzle/0020_financial_architecture.sql:286` |
| `reference` | `"payments"` | `drizzle/0020_financial_architecture.sql:299` |
| `table declaration` | `"financial_adjustments"` | `drizzle/0020_financial_architecture.sql:305` |
| `reference` | `"users"` | `drizzle/0020_financial_architecture.sql:319` |
| `reference` | `"users"` | `drizzle/0020_financial_architecture.sql:323` |
| `reference` | `"users"` | `drizzle/0020_financial_architecture.sql:327` |
| `table declaration` | `"reconciliation_records"` | `drizzle/0020_financial_architecture.sql:334` |
| `table declaration` | `"risk_events"` | `drizzle/0020_financial_architecture.sql:348` |
| `reference` | `"users"` | `drizzle/0020_financial_architecture.sql:359` |
| `table declaration` | `"financial_audit_logs"` | `drizzle/0020_financial_architecture.sql:365` |
| `reference` | `"users"` | `drizzle/0020_financial_architecture.sql:381` |
| `table declaration` | `otp_challenges` | `drizzle/0022_otp_challenges_integrity_constraints.sql:10` |
| `table declaration` | `reports` | `drizzle/0023_reports_account_deletion.sql:17` |
| `reference` | `users` | `drizzle/0023_reports_account_deletion.sql:19` |
| `reference` | `users` | `drizzle/0023_reports_account_deletion.sql:22` |
| `reference` | `users` | `drizzle/0023_reports_account_deletion.sql:27` |
| `table declaration` | `account_deletions` | `drizzle/0023_reports_account_deletion.sql:50` |
| `reference` | `users` | `drizzle/0023_reports_account_deletion.sql:52` |
| `reference` | `users` | `drizzle/0023_reports_account_deletion.sql:55` |
| `table declaration` | `stored_files` | `drizzle/0024_production_hardening.sql:46` |
| `reference` | `users` | `drizzle/0024_production_hardening.sql:48` |
| `table declaration` | `rate_limit_buckets` | `drizzle/0024_production_hardening.sql:63` |
| `table declaration` | `"slot_reservations"` | `drizzle/0026_booking_timezone_reservations.sql:18` |
| `reference` | `"specialist_profiles"` | `drizzle/0026_booking_timezone_reservations.sql:20` |
| `reference` | `"users"` | `drizzle/0026_booking_timezone_reservations.sql:23` |
| `table declaration` | `"recovery_codes"` | `drizzle/0027_auth_recovery_totp.sql:17` |
| `reference` | `"users"` | `drizzle/0027_auth_recovery_totp.sql:19` |
| `table declaration` | `"totp_secrets"` | `drizzle/0027_auth_recovery_totp.sql:29` |
| `reference` | `"users"` | `drizzle/0027_auth_recovery_totp.sql:30` |
| `table declaration` | `"scheduled_runs"` | `drizzle/0028_scheduled_runs.sql:7` |
| `table declaration` | `"specialist_service_qualifications"` | `drizzle/0031_service_qualifications.sql:29` |
| `reference` | `"public"."specialist_profiles"` | `drizzle/0031_service_qualifications.sql:45` |
| `reference` | `"public"."services"` | `drizzle/0031_service_qualifications.sql:48` |
| `reference` | `"public"."users"` | `drizzle/0031_service_qualifications.sql:51` |
| `table declaration` | `"user_webauthn_credentials"` | `drizzle/0034_webauthn_auth.sql:6` |
| `table declaration` | `"webauthn_challenges"` | `drizzle/0034_webauthn_auth.sql:25` |
| `table declaration` | `"auth_step_ups"` | `drizzle/0035_auth_step_ups.sql:5` |
| `reference` | `"public"."users"` | `drizzle/0036_staff_username_password.sql:52` |
| `table declaration` | `"ticket_events"` | `drizzle/0038_ticket_events.sql:14` |
| `reference` | `"tickets"` | `drizzle/0038_ticket_events.sql:16` |
| `reference` | `"users"` | `drizzle/0038_ticket_events.sql:18` |
| `reference` | `"users"` | `drizzle/0040_financial_payout_approval.sql:11` |
| `reference` | `here` | `drizzle/pending/0050_kiv_foundation.sql:6` |
| `table declaration` | `kiv_cases` | `drizzle/pending/0050_kiv_foundation.sql:12` |
| `table declaration` | `kiv_rate_limit_buckets` | `drizzle/pending/0050_kiv_foundation.sql:35` |
| `table declaration` | `kiv_consents` | `drizzle/pending/0050_kiv_foundation.sql:43` |
| `reference` | `kiv_cases` | `drizzle/pending/0050_kiv_foundation.sql:45` |
| `table declaration` | `kiv_artifacts` | `drizzle/pending/0050_kiv_foundation.sql:73` |
| `reference` | `kiv_cases` | `drizzle/pending/0050_kiv_foundation.sql:75` |
| `table declaration` | `kiv_challenges` | `drizzle/pending/0050_kiv_foundation.sql:93` |
| `reference` | `kiv_cases` | `drizzle/pending/0050_kiv_foundation.sql:95` |
| `table declaration` | `kiv_engine_runs` | `drizzle/pending/0050_kiv_foundation.sql:109` |
| `reference` | `kiv_cases` | `drizzle/pending/0050_kiv_foundation.sql:111` |
| `table declaration` | `kiv_outbox` | `drizzle/pending/0050_kiv_foundation.sql:131` |
| `reference` | `kiv_cases` | `drizzle/pending/0050_kiv_foundation.sql:133` |
| `reference` | `kiv_artifacts` | `drizzle/pending/0050_kiv_foundation.sql:134` |
| `table declaration` | `kiv_decisions` | `drizzle/pending/0050_kiv_foundation.sql:152` |
| `reference` | `kiv_cases` | `drizzle/pending/0050_kiv_foundation.sql:154` |
| `reference` | `kiv_engine_runs` | `drizzle/pending/0050_kiv_foundation.sql:160` |
| `table declaration` | `kiv_case_events` | `drizzle/pending/0050_kiv_foundation.sql:167` |
| `reference` | `kiv_cases` | `drizzle/pending/0050_kiv_foundation.sql:169` |
| `table declaration` | `kiv_access_events` | `drizzle/pending/0050_kiv_foundation.sql:183` |
| `reference` | `kiv_cases` | `drizzle/pending/0050_kiv_foundation.sql:185` |
| `reference` | `kiv_artifacts` | `drizzle/pending/0050_kiv_foundation.sql:186` |
| `table declaration` | `"agent_audit_logs"` | `drizzle/pending/0043_platform_schema_health.sql:10` |

## اعلان‌ها و ارجاعات در DDL کد

| نوع | جدول | شاهد |
|---|---|---|
| `table declaration` | `"users"` | `src/db/ensure-auth-schema.ts:45` |
| `table declaration` | `"sessions"` | `src/db/ensure-auth-schema.ts:78` |
| `reference` | `"public"."users"` | `src/db/ensure-auth-schema.ts:96` |
| `table declaration` | `"otp_challenges"` | `src/db/ensure-auth-schema.ts:170` |
| `table declaration` | `"stored_files"` | `src/db/ensure-auth-schema.ts:212` |
| `table declaration` | `"rate_limit_buckets"` | `src/db/ensure-auth-schema.ts:230` |
| `table declaration` | `"agent_audit_logs"` | `src/db/ensure-auth-schema.ts:242` |
| `table declaration` | `"auth_step_ups"` | `src/db/ensure-auth-schema.ts:268` |
| `table declaration` | `"user_webauthn_credentials"` | `src/db/ensure-auth-schema.ts:286` |
| `table declaration` | `"webauthn_challenges"` | `src/db/ensure-auth-schema.ts:305` |
| `reference` | `it.` | `src/db/ensure-auth-schema.ts:321` |
| `table declaration` | `"ticket_events"` | `src/db/ensure-ticket-schema.ts:64` |
| `reference` | `"tickets"` | `src/db/ensure-ticket-schema.ts:66` |
| `reference` | `"users"` | `src/db/ensure-ticket-schema.ts:67` |
| `reference` | `an` | `src/db/specialist-seed-data.ts:438` |
| `reference` | `unknown` | `src/db/specialist-seed-data.ts:445` |
