-- Keep data and authorization filters. To pause writes/presence/acknowledgments,
-- turn CHAT_PARTICIPANT_STATE off, retaining tables and the RLS policy. A
-- compatible older build may also require CHAT_PRIVACY_FILTERS=true. Never
-- roll back to code that ignores hidden messages or history.
-- A later approved retirement requires a retention and privacy decision.
SELECT 1;
