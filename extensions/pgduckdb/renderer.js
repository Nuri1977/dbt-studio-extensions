// UI half of the pg_duckdb extension: the tile, form and icon of a
// pg_duckdb connection (PostgreSQL with DuckDB inside). A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.pgduckdb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'pgduckdb',
      displayName: 'pg_duckdb',
      aliases: ['pg-duckdb', 'pgduckdb'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // A plain mark made for this extension: initials on a rounded square.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjZjJiNzA1Ii8+PHJlY3QgeD0iMTgiIHk9Ijg2IiB3aWR0aD0iOTIiIGhlaWdodD0iMTAiIHJ4PSI1IiBmaWxsPSIjMWYyOTM3IiBmaWxsLW9wYWNpdHk9IjAuMjUiLz48dGV4dCB4PSI2NCIgeT0iNzQiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjQ0IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjMWYyOTM3IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5wZ0Q8L3RleHQ+PC9zdmc+Cg==';

    const SSL_OPTIONS = [
      { value: "disable", label: "disable (no TLS)" },
      { value: "require", label: "require (encrypted, certificate not checked)" },
      { value: "verify-ca", label: "verify-ca (certificate checked)" },
      { value: "verify-full", label: "verify-full (certificate and host name checked)" },
    ];

    const SERVER_FIELDS = [
      {"name": "host", "label": "Host", "required": true, "helperText": "The PostgreSQL server with pg_duckdb. Docker: localhost"},
      {"name": "port", "label": "Port", "helperText": "5432 by default"},
      {"name": "database", "label": "Database", "helperText": "postgres in the Docker image (or its POSTGRES_DB)"},
      {"name": "username", "label": "User", "required": true, "helperText": "postgres in the Docker image (or its POSTGRES_USER)"},
      {"name": "password", "label": "Password", "type": "password", "helperText": "The POSTGRES_PASSWORD of the Docker image"},
    ];

    const FORCE_HELP =
      'Sets duckdb.force_execution for the session, so queries on Postgres tables also run in DuckDB (fast for aggregates over large tables). Off: DuckDB runs only for DuckDB functions and DuckDB tables.';

    // Paths are on the database server (in Docker: inside the container).
    const EXAMPLES = [
      "SELECT * FROM read_csv('/data/demo/delays.csv');",
      "SELECT r['airline']::text AS airline, avg(r['dep_delay']::int) FROM read_parquet('/data/demo/delays.parquet') r GROUP BY 1;",
      'CREATE TEMP TABLE stats USING duckdb AS SELECT airline, count(*) FROM demo.flights GROUP BY 1;',
      "SELECT * FROM duckdb.query($$ SELECT [1, 2, 3] AS list, {'a': 1} AS struct $$);",
    ];

    const DUCKDB_NOTE =
      "Files are read by the server, not this computer. Without MotherDuck a DuckDB table must be TEMP (it lasts for this connection; the Data tree shows it under pg_temp). SET duckdb.force_execution = true does the same as the option above for one session.";

    const emptyConnection = (name) => ({
      ...{
            "type": "pgduckdb",
            "host": "localhost",
            "port": 5432,
            "database": "postgres",
            "schema": "public",
            "username": "postgres",
            "password": "",
            "sslmode": "disable",
            "forceExecution": false
      },
      name: name || '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.database, schema: conn.schema };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'pgduckdb',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 5432,
      database: String(form.database || '').trim() || 'postgres',
      schema: String(form.schema || '').trim() || 'public',
      username: String(form.username || '').trim(),
      sslmode: form.sslmode || 'disable',
      forceExecution: form.forceExecution === true,
    });

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const PgDuckdbForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === "pgduckdb" ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);
      const [checking, setChecking] = React.useState(false);

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: "The server did not answer." },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          return next;
        });
      };

      const toSave = () => normalize(form);

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half what the server has: pg_duckdb and DuckDB
      // versions, whether this user may run DuckDB, MotherDuck.
      const checkServer = async () => {
        if (!ipc) return;
        setChecking(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke("pgduckdb:check", toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not check the server: ${(answer && answer.error) || 'no answer'}` });
          } else {
            const ready = answer.info && answer.info.pgDuckdb && answer.info.loaded && answer.info.canRunDuckdb;
            setStatus({ severity: ready ? 'success' : 'warning', text: answer.text });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not check the server: ${(error && error.message) || error}` });
        } finally {
          setChecking(false);
        }
      };

      // Asks the main half for the schemas.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke("pgduckdb:list-schemas", toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list schemas: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form["schema"];
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = "public if empty. Unqualified names look here first, and dbt builds models here";

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: "pg_duckdb Connection",
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          ...SERVER_FIELDS.map(renderField),
          h(
            Mui.TextField,
            {
              key: "sslmode",
              select: true,
              label: "SSL mode",
              value: form["sslmode"] || "disable",
              onChange: set("sslmode"),
              size: 'small',
              helperText: "A local server: disable. A server over the internet: require or stricter",
            },
            ...SSL_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          h(
            Mui.Box,
            { key: "schema-row", sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: "schema",
                    select: true,
                    label: "Schema",
                    value: current || '',
                    onChange: set("schema"),
                    size: 'small',
                    required: false,
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: "schema",
                  label: "Schema",
                  value: current || '',
                  onChange: set("schema"),
                  size: 'small',
                  required: false,
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: "list-schemas",
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : "List schemas",
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'forceExecution',
            label: 'Run queries with DuckDB',
            control: h(Mui.Checkbox, { checked: form.forceExecution === true, onChange: toggle('forceExecution'), size: 'small' }),
          }),
          h(
            Mui.Typography,
            { key: 'force-help', variant: 'caption', color: 'text.secondary', sx: { mt: -1.5 } },
            FORCE_HELP,
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own (the driver is inside the extension). dbt uses the dbt-postgres adapter (Settings > dbt Core); the DuckDB option above does not reach dbt (use a pre-hook, see the extension's README).",
          ),
          h(
            Mui.Alert,
            { key: 'duckdb-note', severity: 'info' },
            h(Mui.Box, { component: 'div' }, 'Try in the SQL Editor:'),
            ...EXAMPLES.map((line) => h(Mui.Box, { key: line, component: 'code', sx: { display: 'block', fontSize: 12 } }, line)),
            h(Mui.Box, { component: 'div', sx: { mt: 0.5 } }, DUCKDB_NOTE),
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Box,
            { key: 'buttons', sx: { display: 'flex', gap: 1 } },
            h(
              Mui.Button,
              {
                key: 'test',
                type: 'button',
                variant: 'contained',
                onClick: () => test(toSave()),
                disabled: isTesting || !required,
              },
              isTesting ? 'Testing...' : 'Test Connection',
            ),
            h(
              Mui.Button,
              {
                key: 'check',
                type: 'button',
                variant: 'outlined',
                onClick: checkServer,
                disabled: !ipc || checking || !required,
              },
              checking ? 'Checking...' : 'Check pg_duckdb',
            ),
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: "#F2B705",
            Form: PgDuckdbForm,
            listDetails: (conn) =>
              `${conn.host}:${conn.port || 5432}/${conn.database || 'postgres'}${conn.forceExecution === true ? ' · DuckDB' : ''}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ["dbname", "schema"],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.database || 'postgres';
              if (field === 'schema') return conn.schema || 'public';
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, FORCE_HELP, EXAMPLES },
    };
  },
);
