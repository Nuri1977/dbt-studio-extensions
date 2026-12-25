# Contributing an extension

1. Fork the repository and add your extension under `extensions/<name>/`, with a `package.json` manifest (see Studio's [extension guide](https://github.com/rosettadb/dbt-studio/blob/dev/docs/extensions/GUIDE.md)) and a `README.md` that says what it adds and what the user must install.
2. Set its category in `package.json` and add an entry for it to `registry.json` with the same `category` and `tier: "community"`. Only the core team sets `official`. The category is `database` for a database connection in `extensions/` and `ingestion` for an Inlet source in `inlet/`.
   An Inlet source is the exception: it gets no hand-written entry. Put its table text in `inlet/<folder>/listing.json` (with `"registry": { "tier": "community" }`), and leave the Inlet entries of `registry.json` and the Inlet tables in `README.md`, `inlet/README.md` and `TESTING.md` alone. After merge, the Lists workflow builds them from each Inlet folder on `main`, so pull requests that add sources don't clash in those files. `npm run new:inlet-source` writes a starting `listing.json`.
3. Run `npm run pack -- <name>` to build its `.zip` into `dist/`, and `npm run validate`.
4. Open a pull request. The core team reviews the code, since an extension runs with Studio's full access, and merges it.

To release a new version, raise `version` in both `package.json` and `registry.json` (for an Inlet extension, only `package.json`), pack again, and say what changed in the extension's `CHANGELOG.md`.

## Rules for a listed extension

- One folder per extension; no files outside it apart from its `registry.json` entry and its `dist/` zip. An Inlet extension has no files outside it apart from its `dist/` zip.
- `publisher.name` is unique across the registry; for a database connection the connection `type` must be unique too.
- No bundled secrets, no network calls apart from what the extension is for, no telemetry.
- Native binaries are not bundled: tell the user what to install, as the Db2 extension does.
- Tests where the extension has logic of its own (`npm test` in its folder).
- Screenshots in an `evidence/` folder that show it working in the desktop app: `1-connection.png`, `2-sql-editor.png`, `3-notebook.png`, and `4-dbt-debug.png` when the database has a dbt adapter. Add a row for it to [EVIDENCE.md](EVIDENCE.md). `npm run pack` leaves this folder out of the zip.
