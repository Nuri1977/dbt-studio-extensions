# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Todoist source for Rosetta Inlet, as a config file run by the core's connector engine. Reads the user, projects, archived projects, collaborators of shared projects, sections, active tasks, labels and project comments (full refresh), completed tasks (incremental on `completed_at`, in 30-day windows) and, if chosen, task comments (full refresh) and the activity log (incremental on `event_date`) of a Todoist account through Todoist's unified API v1, signed in with a personal API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
