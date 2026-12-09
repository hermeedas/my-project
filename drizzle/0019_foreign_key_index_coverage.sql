-- ─── FOREIGN-KEY INDEX COVERAGE ─────────────────────────────────────────
-- Every foreign key below had no index on its referencing column. Postgres
-- does NOT create one automatically for a FK (only for PRIMARY KEY / UNIQUE),
-- so each of these forced a sequential scan on joins, on lookups by parent,
-- and on every parent DELETE/UPDATE while it checked the constraint.
--
-- Measured on a synthetic dataset matching the production shape
-- (200k requests / 600k offers / 20k users):
--   offers by request_id:  36.96 ms -> 0.05 ms  (711x)
--   requests by client_id: 10.19 ms -> 0.06 ms  (162x)
--
-- CONCURRENTLY is deliberately NOT used: drizzle wraps each migration in a
-- transaction, and CREATE INDEX CONCURRENTLY cannot run inside one. These
-- tables are small at deploy time; if a table has grown large by the time
-- this ships, build that one index manually with CONCURRENTLY first -- the
-- IF NOT EXISTS below will then skip it.

CREATE INDEX IF NOT EXISTS "idx_admin_activity_logs_system_user_id" ON "admin_activity_logs" USING btree ("system_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_appeals_reviewed_by" ON "appeals" USING btree ("reviewed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_audit_logs_user_id" ON "audit_logs" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_booking_events_actor_id" ON "booking_events" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_bookings_escrow_id" ON "bookings" USING btree ("escrow_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_bookings_offer_id" ON "bookings" USING btree ("offer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_bookings_payment_id" ON "bookings" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_bookings_request_id" ON "bookings" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_bookings_transaction_id" ON "bookings" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cancellation_policies_specialist_id" ON "cancellation_policies" USING btree ("specialist_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_categories_parent_id" ON "categories" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cities_province_id" ON "cities" USING btree ("province_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_client_profiles_city_id" ON "client_profiles" USING btree ("city_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_client_profiles_province_id" ON "client_profiles" USING btree ("province_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_disputes_decided_by" ON "disputes" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_disputes_filed_by_id" ON "disputes" USING btree ("filed_by_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_disputes_request_id" ON "disputes" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_disputes_transaction_id" ON "disputes" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_escrows_client_id" ON "escrows" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_favorites_specialist_id" ON "favorites" USING btree ("specialist_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_feature_flags_updated_by" ON "feature_flags" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_offers_user_id" ON "offers" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_refunds_payment_id" ON "refunds" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_refunds_reviewed_by" ON "refunds" USING btree ("reviewed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_requests_category_id" ON "requests" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_requests_city_id" ON "requests" USING btree ("city_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_requests_client_id" ON "requests" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_requests_province_id" ON "requests" USING btree ("province_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_requests_selected_specialist_id" ON "requests" USING btree ("selected_specialist_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_requests_service_id" ON "requests" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reviews_reviewer_id" ON "reviews" USING btree ("reviewer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reviews_specialist_id" ON "reviews" USING btree ("specialist_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_reviews_transaction_id" ON "reviews" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_role_permissions_permission_id" ON "role_permissions" USING btree ("permission_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_service_booking_configs_service_id" ON "service_booking_configs" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_services_category_id" ON "services" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_settlements_specialist_id" ON "settlements" USING btree ("specialist_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_settlements_transaction_id" ON "settlements" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_specialist_portfolio_category_id" ON "specialist_portfolio" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_specialist_profiles_city_id" ON "specialist_profiles" USING btree ("city_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_specialist_profiles_province_id" ON "specialist_profiles" USING btree ("province_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_specialist_services_service_id" ON "specialist_services" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_staff_notifications_target_user_id" ON "staff_notifications" USING btree ("target_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_system_settings_updated_by" ON "system_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_system_users_role_id" ON "system_users" USING btree ("role_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ticket_messages_sender_id" ON "ticket_messages" USING btree ("sender_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_ticket_messages_ticket_id" ON "ticket_messages" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tickets_assigned_to" ON "tickets" USING btree ("assigned_to");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tickets_related_request_id" ON "tickets" USING btree ("related_request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_tickets_user_id" ON "tickets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_transactions_offer_id" ON "transactions" USING btree ("offer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_transactions_request_id" ON "transactions" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_transactions_user_id" ON "transactions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_user_blocks_conversation_id" ON "user_blocks" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_verification_documents_reviewed_by" ON "verification_documents" USING btree ("reviewed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_verification_documents_specialist_id" ON "verification_documents" USING btree ("specialist_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_verification_events_actor_id" ON "verification_events" USING btree ("actor_id");
