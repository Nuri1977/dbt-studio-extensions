# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Copper source for Rosetta Inlet, as a config file run by the core's connector engine. Reads people and companies (incremental on `date_modified`, read newest first), leads, opportunities, projects and tasks (incremental on `date_modified`), activities (incremental on `activity_date`), and users, pipelines, pipeline stages, custom field definitions, customer sources and loss reasons (full refresh) through Developer API v1, signed in with an API key and its owner's email. Tested on recorded responses in the API's documented shape, not on a real account yet.
