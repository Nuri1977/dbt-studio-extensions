# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Box source for Rosetta Inlet, as a config file run by the core's connector engine with a hook that walks the folder tree. Reads users, groups, group memberships, folder collaborations, trashed items, webhooks, retention policies and metadata templates (full refresh), the files, folders and web links under a folder (incremental on `modified_at`) and enterprise events (`admin_logs`, incremental on `created_at`), through the Box API 2.0, signed in with the client credentials grant (as the enterprise's service account or a user) or a developer token, with an optional As-User for content. Metadata only, never file contents. Tested on recorded responses in the API's documented shape, not on a real enterprise yet.
