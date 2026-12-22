# Changelog

## 0.2.0

- The connector is now a config file (`connector.json`) run by the Inlet core's connector engine, instead of JavaScript. It needs Rosetta Inlet 0.2.0 or later. Streams, columns, sign-in and behaviour are unchanged: on the recorded API, it reads the same records in the same order, saves the same state and sends the same requests as 0.1.0.

## 0.1.0

- First version: Zendesk Support source for Rosetta Inlet. Tickets and users from the cursor-based incremental exports, organizations and ticket comments from the time-based exports (records repeated at a page boundary skipped), groups, ticket fields and satisfaction ratings with cursor paging; API token or OAuth sign-in. Tested on recorded responses, not on a real account yet.
